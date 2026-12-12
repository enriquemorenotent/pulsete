import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { AppPaths } from './app-paths.js';
import { openSqliteDatabase } from './storage-sqlite.js';

export type PreparedStorageReplacement = {
  activate: () => void;
  commit: () => void;
  dispose: () => void;
  rollback: () => void;
};

export const prepareStorageReplacement = (input: {
  sourcePaths: AppPaths;
  targetPaths: AppPaths;
}): PreparedStorageReplacement => {
  const id = randomUUID();
  const targetDirectory = dirname(input.targetPaths.databasePath);
  mkdirSync(targetDirectory, { recursive: true });
  const stage = mkdtempSync(join(targetDirectory, '.pulsete-restore-'));
  const stageDatabasePath = join(stage, 'db.sqlite');
  const stageSecretPath = join(stage, 'pulsete.secret');
  const removeStagedFiles = () => rmSync(stage, { recursive: true, force: true });
  try {
    createStandaloneDatabase(input.sourcePaths.databasePath, stageDatabasePath);
    copyPrivateFileIfPresent(input.sourcePaths.networkSecretPath, stageSecretPath);
  } catch (error) {
    removeStagedFiles();
    throw error;
  }

  const backupDirectory = join(
    input.targetPaths.backupDirectory,
    `pre-restore-${formatBackupTimestamp(new Date())}-${id}`,
  );
  const backupDatabasePath = join(backupDirectory, basename(input.targetPaths.databasePath));
  const backupSecretPath = join(backupDirectory, basename(input.targetPaths.networkSecretPath));

  let activationStarted = false;
  let committed = false;
  const restoreOriginalFiles = () => {
    removeStorageFiles(input.targetPaths);
    moveIfPresent(backupDatabasePath, input.targetPaths.databasePath);
    moveIfPresent(`${backupDatabasePath}-wal`, `${input.targetPaths.databasePath}-wal`);
    moveIfPresent(`${backupDatabasePath}-shm`, `${input.targetPaths.databasePath}-shm`);
    moveIfPresent(backupSecretPath, input.targetPaths.networkSecretPath);
    rmSync(backupDirectory, { force: true, recursive: true });
  };

  return {
    activate: () => {
      mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
      try {
        copyPrivateFileIfPresent(input.targetPaths.databasePath, backupDatabasePath);
        copyPrivateFileIfPresent(`${input.targetPaths.databasePath}-wal`, `${backupDatabasePath}-wal`);
        copyPrivateFileIfPresent(`${input.targetPaths.databasePath}-shm`, `${backupDatabasePath}-shm`);
        copyPrivateFileIfPresent(input.targetPaths.networkSecretPath, backupSecretPath);
        activationStarted = true;
        removeStorageSidecarsAndSecret(input.targetPaths);
        moveIfPresent(stageSecretPath, input.targetPaths.networkSecretPath);
        renameSync(stageDatabasePath, input.targetPaths.databasePath);
      } catch (error) {
        if (activationStarted) {
          restoreOriginalFiles();
        } else {
          rmSync(backupDirectory, { force: true, recursive: true });
        }
        activationStarted = false;
        throw error;
      }
    },
    commit: () => {
      committed = true;
      activationStarted = false;
      removeStagedFiles();
    },
    dispose: () => {
      if (!activationStarted) {
        removeStagedFiles();
        if (!committed) {
          rmSync(backupDirectory, { force: true, recursive: true });
        }
      }
    },
    rollback: () => {
      if (!activationStarted) {
        return;
      }
      restoreOriginalFiles();
      activationStarted = false;
      removeStagedFiles();
    },
  };
};

const createStandaloneDatabase = (sourcePath: string, destinationPath: string) => {
  const db = openSqliteDatabase(sourcePath);
  try {
    db.exec(`VACUUM INTO ${sqlStringLiteral(destinationPath)}`);
  } finally {
    db.close();
  }
  chmodSync(destinationPath, 0o600);
};

const removeStorageFiles = (paths: AppPaths) => {
  rmSync(paths.databasePath, { force: true });
  removeStorageSidecarsAndSecret(paths);
};

const removeStorageSidecarsAndSecret = (paths: AppPaths) => {
  rmSync(`${paths.databasePath}-wal`, { force: true });
  rmSync(`${paths.databasePath}-shm`, { force: true });
  rmSync(paths.networkSecretPath, { force: true });
};

const moveIfPresent = (source: string, destination: string) => {
  if (existsSync(source)) {
    renameSync(source, destination);
  }
};

const copyPrivateFileIfPresent = (source: string, destination: string) => {
  if (existsSync(source)) {
    copyFileSync(source, destination);
    chmodSync(destination, 0o600);
  }
};

const formatBackupTimestamp = (date: Date) =>
  date.toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');

const sqlStringLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`;
