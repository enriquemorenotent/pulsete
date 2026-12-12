import { createCipheriv, createDecipheriv, randomBytes, scrypt, type DecipherGCM } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import {
  backupFileLimitBytes, backupFileLimitLabel, backupPasswordError, encryptedBackupMagic, maxBackupPasswordLength,
} from '../shared/backup.js';
import { badRequest, payloadTooLarge } from './app-error.js';

// V3 authenticates the full header (magic, salt, nonce) and the compressed V2 archive.
// Parameters are part of the version, never supplied by an untrusted file.
const magic = Buffer.from(encryptedBackupMagic);
const saltLength = 16;
const nonceLength = 12;
const tagLength = 16;
const headerLength = magic.length + saltLength + nonceLength;
const algorithm = 'aes-256-gcm';

const deriveKey = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) => {
  scrypt(password, salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
    (error, key) => error ? reject(error) : resolve(key));
});

export const checkBackupSize = (size: number) => {
  if (size > backupFileLimitBytes) {
    throw payloadTooLarge(`This backup exceeds the ${backupFileLimitLabel} restore limit.`);
  }
};

export const writeEncryptedBackup = async (archive: AsyncIterable<Buffer>, password: string, path: string) => {
  const problem = backupPasswordError(password);
  if (problem) throw badRequest(problem);
  const salt = randomBytes(saltLength);
  const nonce = randomBytes(nonceLength);
  const header = Buffer.concat([magic, salt, nonce]);
  const key = await deriveKey(password, salt);
  try {
    const cipher = createCipheriv(algorithm, key, nonce, { authTagLength: tagLength });
    cipher.setAAD(header);
    await pipeline(archive, createGzip(), cipher, async function* (source) {
      let size = header.length + tagLength;
      yield header;
      for await (const chunk of source) {
        size += chunk.length;
        checkBackupSize(size);
        yield chunk;
      }
      yield cipher.getAuthTag();
    }, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
  } finally {
    key.fill(0);
  }
};

export const unlockBackup = async (file: Buffer, password?: string): Promise<Iterable<Buffer>> => {
  checkBackupSize(file.length);
  if (!file.subarray(0, magic.length).equals(magic)) {
    if (password === undefined && file[0] === 0x1f && file[1] === 0x8b) return [file];
    throw badRequest('Invalid backup file');
  }
  if (file.length <= headerLength + tagLength) throw badRequest('Incomplete backup file');
  if (!password || password.length > maxBackupPasswordLength) throw badRequest('Enter the backup password.');
  const header = file.subarray(0, headerLength);
  const salt = header.subarray(magic.length, magic.length + saltLength);
  const nonce = header.subarray(-nonceLength);
  const key = await deriveKey(password, salt);
  const open = () => {
    const decipher = createDecipheriv(algorithm, key, nonce, { authTagLength: tagLength });
    decipher.setAAD(header);
    decipher.setAuthTag(file.subarray(-tagLength));
    return decryptChunks(decipher, file.subarray(headerLength, -tagLength));
  };
  try {
    // Authenticate the entire in-memory file before exposing any plaintext. Replay those
    // same bytes for decompression instead of keeping a second 512 MiB buffer.
    for (const chunk of open()) chunk.fill(0);
    return open();
  } catch {
    throw badRequest('Incorrect password or damaged backup. Your current data is unchanged.');
  } finally {
    key.fill(0);
  }
};

function* decryptChunks(decipher: DecipherGCM, data: Buffer) {
  const chunkSize = 256 * 1024;
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    yield decipher.update(data.subarray(offset, offset + chunkSize));
  }
  decipher.final();
}
