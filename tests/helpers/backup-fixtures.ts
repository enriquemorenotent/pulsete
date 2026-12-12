import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { currentStorageSchemaVersion } from '../../server/storage-migrations.js';
import { openSqliteDatabase } from '../../server/storage-sqlite.js';

export const backupPassword = 'Exact 🦊 backup password ';

// Independently reproduce the old on-disk format so compatibility tests do not
// depend on how the current exporter constructs encrypted files.
export const legacySnapshot = (databasePath: string, snapshotPath: string) => {
  const db = openSqliteDatabase(databasePath);
  try {
    db.prepare('VACUUM INTO ?').run(snapshotPath);
  } finally {
    db.close();
  }
  return {
    browserPreferences: {},
    createdAt: new Date().toISOString(),
    format: 'pulsete.backup.v2',
    secret: readFileSync(join(dirname(databasePath), 'pulsete.secret'), 'utf8').trim(),
    storageSchemaVersion: currentStorageSchemaVersion,
  };
};

export const legacyBinaryBackup = (metadata: object, database: Buffer) => {
  const json = Buffer.from(JSON.stringify(metadata));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(json.length);
  return gzipSync(Buffer.concat([Buffer.from('pulsete.backup.v2\n'), size, json, database]));
};
