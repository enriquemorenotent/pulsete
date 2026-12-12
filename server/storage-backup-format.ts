import { constants } from 'node:buffer';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const magic = Buffer.from('pulsete.backup.v2\n');
const sqliteHeader = Buffer.from('SQLite format 3\0');
const prefixLength = magic.length + 4;
const maxMetadataBytes = 1024 * 1024;

// Keep large SQLite snapshots out of JavaScript strings and off the heap.
export async function* backupArchive(metadata: object, databasePath: string): AsyncGenerator<Buffer> {
  const header = Buffer.from(JSON.stringify(metadata), 'utf8');
  if (header.length > maxMetadataBytes) throw new Error('Backup metadata is too large');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(header.length);
  yield Buffer.concat([magic, length, header]);
  yield* createReadStream(databasePath);
}

// The destination belongs to the caller's private, disposable restore directory.
export const extractBackupArchive = async (compressed: Iterable<Buffer>, databasePath: string): Promise<unknown> => {
  let metadata: unknown;
  const output = createWriteStream(databasePath, { flags: 'wx', mode: 0o600 });
  await pipeline(compressed, createGunzip(), async function* (source) {
    const reader = source[Symbol.asyncIterator]();
    const prefix = await readAtLeast(reader, prefixLength);
    if (!prefix.subarray(0, magic.length).equals(magic)) {
      const legacy = await readLegacyBackup(reader, prefix);
      metadata = legacy.metadata;
      yield legacy.database;
      return;
    }

    const length = prefix.readUInt32BE(magic.length);
    if (!length || length > maxMetadataBytes) throw new Error('Invalid backup header length');
    const start = prefixLength + length;
    const header = await readAtLeast(reader, start + sqliteHeader.length, prefix);
    const parsed = JSON.parse(header.toString('utf8', prefixLength, start));
    if (parsed?.format !== 'pulsete.backup.v2') throw new Error('Invalid backup format');
    metadata = parsed;
    yield checkedDatabase(header.subarray(start));
    for (let part = await reader.next(); !part.done; part = await reader.next()) yield part.value;
  }, output);
  return metadata;
};

const readAtLeast = async (reader: AsyncIterator<Buffer>, count: number, prefix: Buffer = Buffer.alloc(0)) => {
  if (prefix.length >= count) return prefix;
  const parts = [prefix];
  let size = prefix.length;
  while (size < count) {
    const part = await reader.next();
    if (part.done) throw new Error('Truncated backup');
    size += part.value.length;
    parts.push(part.value);
  }
  return Buffer.concat(parts, size);
};

// Only V1 kept the database as base64 in a single JSON document.
const readLegacyBackup = async (reader: AsyncIterator<Buffer>, prefix: Buffer) => {
  if (!prefix.toString('utf8').trimStart().startsWith('{')) throw new Error('Invalid backup format');
  const chunks = [prefix];
  let bytes = prefix.length;
  for (let part = await reader.next(); !part.done; part = await reader.next()) {
    bytes += part.value.length;
    if (bytes > constants.MAX_STRING_LENGTH) throw new Error('Legacy backup is too large');
    chunks.push(part.value);
  }
  const metadata = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
  if (metadata?.format !== 'pulsete.backup.v1' || typeof metadata.database !== 'string') {
    throw new Error('Invalid legacy backup');
  }
  return { metadata, database: checkedDatabase(Buffer.from(metadata.database, 'base64')) };
};

const checkedDatabase = (bytes: Buffer) => {
  if (!bytes.subarray(0, sqliteHeader.length).equals(sqliteHeader)) throw new Error('Invalid backup database');
  return bytes;
};
