import assert from 'node:assert/strict';
import { createDecipheriv, scryptSync } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { checkBackupSize, writeEncryptedBackup } from '../server/backup-encryption.js';
import { openSqliteDatabase } from '../server/storage-sqlite.js';
import { RuntimeHost } from '../server/runtime-host.js';
import { backupFileLimitBytes, backupPasswordError, encryptedBackupMagic } from '../shared/backup.js';
import { backupPassword, legacyBinaryBackup, legacySnapshot } from './helpers/backup-fixtures.js';
import { createNetworkInput } from './helpers/http-server-helpers.js';

const fixture = (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), 'pulsete-protection-'));
  const host = new RuntimeHost(join(dir, 'db.sqlite'));
  const storage = host.currentStorage();
  const network = storage.networks.upsert(createNetworkInput({ authMethod: 'server-pass', password: 'stored-secret' }));
  const secretPath = join(dir, 'pulsete.secret');
  const secret = readFileSync(secretPath);
  t.after(() => {
    host.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, host, storage, network, secretPath, secret };
};

test('V3 uses a fresh salt and nonce, authenticates its header and encrypts the whole archive', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pulsete-encryption-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const plain = Buffer.from('Private conversation with Alice');
  async function* archive() { yield plain; }
  await writeEncryptedBackup(archive(), backupPassword, join(dir, 'first'));
  await writeEncryptedBackup(archive(), backupPassword, join(dir, 'second'));
  const first = readFileSync(join(dir, 'first'));
  const second = readFileSync(join(dir, 'second'));
  const offset = Buffer.byteLength(encryptedBackupMagic);
  assert.equal(first.subarray(0, offset).toString(), encryptedBackupMagic);
  assert.notDeepEqual(first.subarray(offset, offset + 16), second.subarray(offset, offset + 16));
  assert.notDeepEqual(first.subarray(offset + 16, offset + 28), second.subarray(offset + 16, offset + 28));
  assert.equal(first.includes(plain), false);
  // Pin the V3 parameters independently of the reader so future edits cannot silently break old exports.
  const key = scryptSync(backupPassword, first.subarray(offset, offset + 16), 32,
    { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
  const reader = createDecipheriv('aes-256-gcm', key, first.subarray(offset + 16, offset + 28));
  reader.setAAD(first.subarray(0, offset + 28));
  reader.setAuthTag(first.subarray(-16));
  const result = Buffer.concat([reader.update(first.subarray(offset + 28, -16)), reader.final()]);
  assert.deepEqual(gunzipSync(result), plain);
});

test('missing, wrong and altered passwords or files never replace a profile or create a safety copy', async t => {
  const { dir, host, storage, network, secretPath, secret } = fixture(t);
  const { content } = await host.http.backups.export({}, backupPassword);
  const after = storage.networks.upsert(createNetworkInput({ name: 'Keep me' }));
  const restore = host.http.backups.import;
  await assert.rejects(restore(content), /password/);
  await assert.rejects(restore(content, backupPassword.trim()), /Incorrect password/);
  await assert.rejects(restore(content.subarray(0, 40), backupPassword), /Incomplete/);
  for (const index of [0, encryptedBackupMagic.length, 40, 100, content.length - 1]) {
    const changed = Buffer.from(content);
    changed[index] ^= 0x80;
    await assert.rejects(restore(changed, backupPassword), /Invalid backup|damaged backup/);
  }
  await assert.rejects(restore(content.subarray(0, -1), backupPassword), /damaged backup/);
  assert.equal(storage, host.currentStorage());
  assert.equal(storage.networks.getRuntime(network.id)?.password, 'stored-secret');
  assert.equal(storage.networks.getRuntime(after.id)?.name, 'Keep me');
  assert.deepEqual(readFileSync(secretPath), secret);
  assert.ok(!readdirSync(dir).includes('backups'));
  await restore(content, backupPassword);
  assert.equal(host.currentStorage().networks.list().length, 1);
  assert.equal(host.currentStorage().networks.getRuntime(network.id)?.password, 'stored-secret');
});

test('verification rejects an export with a mismatched saved-password key without affecting the live profile', async t => {
  const { host, storage, network, secretPath, secret } = fixture(t);
  writeFileSync(secretPath, Buffer.alloc(32, 9).toString('base64'));
  await assert.rejects(host.http.backups.export({}, backupPassword), /Invalid backup database/);
  assert.equal(host.currentStorage(), storage);
  assert.equal(storage.networks.getRuntime(network.id)?.password, 'stored-secret');
  writeFileSync(secretPath, secret);
  const pending = host.http.backups.export({}, backupPassword);
  await assert.rejects(host.http.backups.import(Buffer.from('test')), /operation is in progress/);
  assert.ok((await pending).content.length > 0);
});

test('verification checks saved proxy credentials even after all networks were removed', async t => {
  const { host, storage, network, secretPath } = fixture(t);
  const proxy = storage.networks.upsert(createNetworkInput({
    nordVpnLocation: 'amsterdam', nordVpnUsername: 'user', nordVpnPassword: 'proxy-secret',
  }));
  storage.networks.delete(network.id);
  storage.networks.delete(proxy.id);
  assert.equal(storage.networks.list().length, 0);
  writeFileSync(secretPath, Buffer.alloc(32, 3).toString('base64'));
  await assert.rejects(host.http.backups.export({}, backupPassword), /Invalid backup database/);
});

test('closing the runtime during an asynchronous restore does not reactivate it or overwrite data', async t => {
  const { host, storage, dir } = fixture(t);
  const { content } = await host.http.backups.export({}, backupPassword);
  storage.networks.upsert(createNetworkInput({ name: 'Preserved' }));
  const restore = host.http.backups.import(content, backupPassword);
  host.close();
  await assert.rejects(restore, /Pulsete is closing/);
  const db = openSqliteDatabase(storage.databasePath);
  try {
    assert.ok(db.prepare("SELECT id FROM networks WHERE name = 'Preserved'").get());
  } finally { db.close(); }
  assert.ok(!readdirSync(dir).includes('backups'));
});

test('ordinary V2 files restore without a password and never pass through an encrypted upload', async t => {
  const { dir, host, storage, network } = fixture(t);
  const snapshot = join(dir, 'old.sqlite');
  const metadata = legacySnapshot(storage.databasePath, snapshot);
  const legacy = legacyBinaryBackup(metadata, readFileSync(snapshot));
  await assert.rejects(host.http.backups.import(legacy, backupPassword), /Invalid backup file/);
  await host.http.backups.import(legacy);
  assert.equal(host.currentStorage().networks.getRuntime(network.id)?.password, 'stored-secret');
});

test('backup passwords are single-line, nonblank and measured in code points', () => {
  for (const value of ['', 'a'.repeat(1025), 'x'.repeat(11), ' '.repeat(24), '   short  pass  ',
    '🐱'.repeat(6), '0123456789ab\n', 'invalid string\uD800']) {
    assert.ok(backupPasswordError(value));
  }
  assert.equal(backupPasswordError('🐱'.repeat(12)), undefined);
  assert.equal(backupPasswordError('a'.repeat(1024)), undefined);
});

test('the encrypted file including its header and tag must fit the upload limit', () => {
  assert.equal(backupFileLimitBytes, 512 * 1024 * 1024);
  assert.doesNotThrow(() => checkBackupSize(backupFileLimitBytes));
  assert.throws(() => checkBackupSize(backupFileLimitBytes + 1), { status: 413, message: /512 MiB/ });
});
