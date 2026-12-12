import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupArchive, extractBackupArchive } from './storage-backup-format.js';
import { unlockBackup, writeEncryptedBackup } from './backup-encryption.js';
import { badRequest } from './app-error.js';
import { isValidNetworkSecretContent } from './network-secret.js';
import type { AppPaths } from './app-paths.js';
import {
  prepareStorageReplacement,
  type PreparedStorageReplacement,
} from './storage-backup-replacement.js';
import { currentStorageSchemaVersion, getStorageSchemaVersion, readSupportedStorageVersion } from './storage-migrations.js';
import { hasEncryptedNetworkPasswords } from './storage-networks.js';
import { inboxSchemaVersion } from './storage-inbox-migration.js';
import { historyPositionVersion } from './storage-history-recovery.js';
import { sessionSchemaVersion } from './storage-session-repository.js';
import { outgoingSchemaVersion } from './storage-outgoing-messages.js';
import { openSqliteDatabase, type SqliteDb } from './storage-sqlite.js';
import { recoveredDraftsSchemaVersion, userStateStorageSchemaVersion } from './storage-user-state-schema.js';

const backupFormat = 'pulsete.backup.v2';

export type BrowserPreferences = Record<string, string>;

export type StorageBackupDownload = {
  content: Buffer;
  fileName: string;
};

export type PreparedStorageRestore = {
  browserPreferences: BrowserPreferences;
  dispose: () => void;
  paths: AppPaths;
  stageReplacement: () => PreparedStorageReplacement;
  validateDatabase: () => void;
};

type BackupEnvelope = {
  browserPreferences: BrowserPreferences;
  createdAt: string;
  format: 'pulsete.backup.v1' | typeof backupFormat;
  secret: string | null;
  storageSchemaVersion: number;
};

export const createStorageBackup = async (input: {
  password: string;
  browserPreferences: BrowserPreferences;
  db: SqliteDb;
  paths: AppPaths;
}): Promise<StorageBackupDownload> => {
  const storageSchemaVersion = readSupportedStorageVersion(input.db);
  const createdAt = new Date();
  const tempDir = mkdtempSync(join(tmpdir(), 'pulsete-backup-'));
  const backupDatabasePath = join(tempDir, `${randomUUID()}.sqlite`);
  try {
    input.db.exec(`VACUUM INTO ${sqlStringLiteral(backupDatabasePath)}`);
    const envelope: BackupEnvelope = {
      browserPreferences: normalizeBrowserPreferences(input.browserPreferences),
      createdAt: createdAt.toISOString(),
      format: backupFormat,
      secret: readNetworkSecret(input.paths.networkSecretPath),
      storageSchemaVersion,
    };
    const encryptedPath = join(tempDir, 'encrypted');
    await writeEncryptedBackup(backupArchive(envelope, backupDatabasePath), input.password, encryptedPath);
    return {
      content: await readFile(encryptedPath),
      fileName: `pulsete-backup-${formatBackupTimestamp(createdAt)}.pulsete-backup`,
    };
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
};

export const prepareStorageBackupRestore = async (input: {
  password?: string;
  backupContent: Buffer;
  paths: AppPaths;
}): Promise<PreparedStorageRestore> => {
  const compressed = await unlockBackup(input.backupContent, input.password);
  const tempDir = mkdtempSync(join(tmpdir(), 'pulsete-restore-'));
  const validationPath = join(tempDir, 'restore.sqlite');
  const candidatePaths: AppPaths = {
    backupDirectory: join(tempDir, 'backups'),
    dataDirectory: tempDir,
    databasePath: validationPath,
    networkSecretPath: join(tempDir, 'pulsete.secret'),
  };
  try {
    const backup = await parseStorageBackup(compressed, validationPath);
    if (backup.secret !== null) {
      writeFileSync(candidatePaths.networkSecretPath, `${backup.secret}\n`, { mode: 0o600 });
    }
    validateBackupDatabase(validationPath, backup.storageSchemaVersion, backup.secret !== null);
    return {
      browserPreferences: backup.browserPreferences,
      dispose: () => rmSync(tempDir, { force: true, recursive: true }),
      paths: candidatePaths,
      stageReplacement: () => prepareStorageReplacement({
        sourcePaths: candidatePaths,
        targetPaths: input.paths,
      }),
      validateDatabase: () => validateBackupDatabase(
        validationPath,
        currentStorageSchemaVersion,
        existsSync(candidatePaths.networkSecretPath),
      ),
    };
  } catch (error) {
    rmSync(tempDir, { force: true, recursive: true });
    throw error;
  }
};

const parseStorageBackup = async (content: Iterable<Buffer>, databasePath: string) => {
  let metadata: unknown;
  try {
    metadata = await extractBackupArchive(content, databasePath);
  } catch {
    throw badRequest('Invalid backup file');
  }
  const envelope = readBackupEnvelope(metadata);
  if (envelope.storageSchemaVersion > currentStorageSchemaVersion) {
    throw badRequest('Backup was created by a newer Pulsete version');
  }
  return {
    browserPreferences: normalizeBrowserPreferences(envelope.browserPreferences),
    secret: normalizeSecret(envelope.secret),
    storageSchemaVersion: envelope.storageSchemaVersion,
  };
};

const readBackupEnvelope = (value: unknown): BackupEnvelope => {
  if (!value || typeof value !== 'object') {
    throw badRequest('Invalid backup file');
  }
  const envelope = value as Partial<BackupEnvelope>;
  if (
    ![backupFormat, 'pulsete.backup.v1'].includes(envelope.format ?? '')
    || typeof envelope.createdAt !== 'string'
    || typeof envelope.storageSchemaVersion !== 'number'
    || !Number.isInteger(envelope.storageSchemaVersion)
    || !envelope.browserPreferences
    || typeof envelope.browserPreferences !== 'object'
    || !(typeof envelope.secret === 'string' || envelope.secret === null)
  ) {
    throw badRequest('Invalid backup file');
  }
  return envelope as BackupEnvelope;
};

const validateBackupDatabase = (databasePath: string, declaredVersion: number, hasSecret: boolean) => {
  let db: SqliteDb | null = null;
  try {
    db = openSqliteDatabase(databasePath);
    const integrity = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    const foreignKeyErrors = db.prepare('PRAGMA foreign_key_check').all();
    const version = getStorageSchemaVersion(db);
    if (
      integrity?.integrity_check !== 'ok'
      || foreignKeyErrors.length > 0
      || version !== declaredVersion
      || version > currentStorageSchemaVersion
      || !hasRequiredTables(db, version)
      || (hasEncryptedNetworkPasswords(db) && !hasSecret)
    ) {
      throw badRequest('Invalid backup database');
    }
  } catch {
    throw badRequest('Invalid backup database');
  } finally {
    db?.close();
  }
};

const hasRequiredTables = (db: SqliteDb, version: number) =>
  [
    'networks',
    'buffers',
    'messages',
    ...(version >= userStateStorageSchemaVersion ? [
      'workspace_preferences',
      'buffer_drafts',
      'user_avatar_overrides',
    ] : []),
    ...(version >= recoveredDraftsSchemaVersion ? ['recovered_drafts'] : []),
    ...(version >= inboxSchemaVersion ? ['unread_messages', 'inbox_unread'] : []),
    ...(version >= historyPositionVersion ? ['history_positions'] : []),
    ...(version >= sessionSchemaVersion ? ['session_networks', 'session_selection'] : []),
    ...(version >= outgoingSchemaVersion ? ['outgoing_messages'] : []),
  ].every((table) =>
    Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))
  );

const normalizeBrowserPreferences = (value: BrowserPreferences) =>
  Object.fromEntries(
    Object.entries(value)
      .filter(([key, entryValue]) =>
        key.startsWith('pulsete.') && typeof entryValue === 'string'
      )
      .sort(([left], [right]) => left.localeCompare(right))
  );

const readNetworkSecret = (secretPath: string) => {
  if (!existsSync(secretPath)) {
    return null;
  }
  const secret = readFileSync(secretPath, 'utf8').trim();
  return normalizeSecret(secret);
};

const normalizeSecret = (value: string | null) => {
  if (value === null) {
    return null;
  }
  const secret = value.trim();
  if (!isValidNetworkSecretContent(secret)) {
    throw badRequest('Invalid backup secret');
  }
  return secret;
};

const formatBackupTimestamp = (date: Date) =>
  date.toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');

const sqlStringLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`;
