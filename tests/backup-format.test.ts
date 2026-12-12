import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import test, { type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { backupArchive, extractBackupArchive } from '../server/storage-backup-format.js';
import { legacyBinaryBackup } from './helpers/backup-fixtures.js';

const scratch = (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), 'pulsete-format-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('binary backup format streams long metadata and arbitrary database bytes across chunk boundaries', async t => {
  const dir = scratch(t);
  const metadata = { format: 'pulsete.backup.v2', secret: 'example', browserPreferences: { a: '🗂'.repeat(21000) } };
  const database = Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.from([0, 255, 128, 1, 10, 13]), Buffer.alloc(100_000, 55)]);
  const source = join(dir, 'source');
  const target = join(dir, 'target');
  writeFileSync(source, database);
  const contents = gzipSync(await buffer(backupArchive(metadata, source)));
  assert.deepEqual(contents, legacyBinaryBackup(metadata, database));
  assert.deepEqual(await extractBackupArchive([contents], target), metadata);
  assert.deepEqual(readFileSync(target), database);
});

test('legacy JSON backups remain readable', async t => {
  const target = join(scratch(t), 'legacy');
  const database = Buffer.from('SQLite format 3\0legacy bytes');
  const metadata = { format: 'pulsete.backup.v1', database: database.toString('base64') };
  assert.deepEqual(await extractBackupArchive([gzipSync(Buffer.from(JSON.stringify(metadata)))], target), metadata);
  assert.deepEqual(readFileSync(target), database);
});

test('binary archives reject truncated, oversized and mismatched headers', async t => {
  const dir = scratch(t);
  let index = 0;
  const rejects = (data: Buffer) => assert.rejects(extractBackupArchive([data], join(dir, String(index++))));
  const magic = Buffer.from('pulsete.backup.v2\n');
  const length = Buffer.alloc(4);
  for (const size of [0, 10, 1024 * 1024 + 1, 0xffffffff]) {
    length.writeUInt32BE(size);
    await rejects(gzipSync(Buffer.concat([magic, length])));
  }
  await rejects(gzipSync(magic));
  await rejects(legacyBinaryBackup({ format: 'pulsete.backup.v1' }, Buffer.from('database')));
  await rejects(legacyBinaryBackup({ format: 'pulsete.backup.v2' }, Buffer.alloc(0)));
  await rejects(legacyBinaryBackup({ format: 'pulsete.backup.v2' }, Buffer.alloc(50000)));
  const valid = legacyBinaryBackup({ format: 'pulsete.backup.v2' }, Buffer.from('SQLite format 3\0data'));
  await rejects(valid.subarray(0, -1));
  await rejects(gzipSync(Buffer.from('{"format":"unknown","database":"AA=="}')));
});
