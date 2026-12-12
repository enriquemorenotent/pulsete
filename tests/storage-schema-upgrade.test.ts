import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import test from 'node:test';
import { backupPassword } from './helpers/backup-fixtures.js';
import {
  applyStorageMigrations,
  currentStorageSchemaVersion,
  getStorageSchemaVersion,
} from '../server/storage-migrations.js';
import {
  storageBootstrapSchemaSql,
  storageBootstrapSchemaVersion,
} from '../server/storage-bootstrap-schema.js';
import { openSqliteDatabase, type SqliteDb } from '../server/storage-sqlite.js';
import { makeStorageFile, Storage } from './helpers/storage-test-helpers.js';

const schema = (db: SqliteDb) => db.prepare(`
  SELECT type, name, sql FROM sqlite_master
  WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name
`).all();

test('a future database is rejected before changing its journal, schema, files or data', () => {
  const file = makeStorageFile();
  const version = currentStorageSchemaVersion + 1;
  const db = openSqliteDatabase(file);
  try {
    db.exec(`
      CREATE TABLE newer_format (body TEXT);
      INSERT INTO newer_format VALUES ('leave alone');
      PRAGMA user_version = ${version};
    `);
    const before = schema(db);
    for (const existedBeforeOpen of [true, false]) {
      assert.throws(() => applyStorageMigrations(db, { existedBeforeOpen }), /Update Pulsete/);
      assert.deepEqual(schema(db), before);
      assert.equal(getStorageSchemaVersion(db), version);
    }
  } finally { db.close(); }
  const before = readFileSync(file);
  assert.throws(() => new Storage(file), new RegExp(`schema version ${version}`));
  assert.deepEqual(readdirSync(dirname(file)), ['db.sqlite']);
  assert.deepEqual(readFileSync(file), before);
});

test('export refuses to mislabel a database upgraded while open', async () => {
  const file = makeStorageFile();
  const storage = new Storage(file);
  const newer = openSqliteDatabase(file);
  try {
    newer.exec(`PRAGMA user_version = ${currentStorageSchemaVersion + 1}`);
    await assert.rejects(storage.exportBackup({}, backupPassword), /Update Pulsete/);
  } finally {
    newer.close();
    storage.close();
  }
});

test('fresh setup and upgrades from the fixed baseline produce the same complete schema', () => {
  const fresh = openSqliteDatabase(':memory:');
  const existing = openSqliteDatabase(':memory:');
  try {
    applyStorageMigrations(fresh, { existedBeforeOpen: false });
    existing.exec(storageBootstrapSchemaSql);
    existing.exec(`PRAGMA user_version = ${storageBootstrapSchemaVersion}`);
    applyStorageMigrations(existing, { existedBeforeOpen: true });

    assert.deepEqual(schema(fresh), schema(existing));
    assert.equal(getStorageSchemaVersion(fresh), currentStorageSchemaVersion);
    assert.equal(getStorageSchemaVersion(existing), currentStorageSchemaVersion);
    fresh.prepare('SELECT nordVpnLocation FROM networks').all();
    fresh.prepare('SELECT pinnedAt FROM messages').all();
    fresh.prepare('SELECT secret FROM nordvpn_credentials').all();
    fresh.prepare('SELECT * FROM account_images').all();
    fresh.prepare('SELECT * FROM watchlist_activity').all();
  } finally {
    fresh.close();
    existing.close();
  }
});

test('version 34 databases gain missing VPN storage through the migration itself', () => {
  const db = openSqliteDatabase(':memory:');
  try {
    applyStorageMigrations(db, { existedBeforeOpen: false });
    db.exec("INSERT INTO nordvpn_credentials (id, secret) VALUES (1, 'saved-secret')");
    db.exec('PRAGMA user_version = 34');
    applyStorageMigrations(db, { existedBeforeOpen: true });
    assert.deepEqual(db.prepare('SELECT secret FROM nordvpn_credentials').get(), { secret: 'saved-secret' });

    db.exec('DROP TABLE nordvpn_credentials; PRAGMA user_version = 34');
    const executed: string[] = [];
    applyStorageMigrations({
      ...db,
      exec(sql) { executed.push(sql); db.exec(sql); },
    }, { existedBeforeOpen: true });
    const versionWrite = executed.indexOf(`PRAGMA user_version = ${currentStorageSchemaVersion}`);
    assert.ok(executed.slice(0, versionWrite).some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS nordvpn_credentials')));
    assert.deepEqual(db.prepare('SELECT * FROM nordvpn_credentials').all(), []);
  } finally {
    db.close();
  }
});

test('interrupted fresh setup rolls back and can be retried', () => {
  const db = openSqliteDatabase(':memory:');
  try {
    assert.throws(() => applyStorageMigrations({
      ...db,
      exec(sql) {
        if (sql.startsWith('PRAGMA user_version')) throw new Error('Interrupted setup');
        db.exec(sql);
      },
    }, { existedBeforeOpen: false }), /Interrupted setup/);
    assert.deepEqual(schema(db), []);
    assert.equal(getStorageSchemaVersion(db), 0);
    applyStorageMigrations(db, { existedBeforeOpen: false });
    assert.equal(getStorageSchemaVersion(db), currentStorageSchemaVersion);
  } finally {
    db.close();
  }
});

test('version 40 repairs missing message delivery before indexing live messages', () => {
  const db = openSqliteDatabase(':memory:');
  try {
    applyStorageMigrations(db, { existedBeforeOpen: false });
    db.exec('DROP INDEX idx_messages_live_conversation_arrival; ALTER TABLE messages DROP COLUMN delivery; PRAGMA user_version = 40');
    applyStorageMigrations(db, { existedBeforeOpen: true });
    assert.equal(getStorageSchemaVersion(db), currentStorageSchemaVersion);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_messages_live_conversation_arrival'").get());
    assert.deepEqual(db.prepare("SELECT dflt_value FROM pragma_table_info('messages') WHERE name = 'delivery'").get(), { dflt_value: "'live'" });
  } finally {
    db.close();
  }
});
