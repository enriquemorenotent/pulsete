import {
  backupFileLimitBytes, backupFileLimitLabel, backupPasswordError, encryptedBackupMagic,
  maxBackupPasswordLength, protectedUploadType,
} from '../../shared/backup.js';
import { requestJson, requestResponse } from './api-request.js';
import {
  parseDownloadFileName,
  triggerFileDownload,
} from './browser-download.js';
import {
  readPulseteBrowserPreferences,
  restoreLegacyBrowserPreferences,
  type BrowserPreferences,
} from './legacy-browser-storage-import.js';

export { readPulseteBrowserPreferences, type BrowserPreferences };
export const restorePulseteBrowserPreferences = restoreLegacyBrowserPreferences;

export const inspectBackupFile = async (file: Blob) => {
  if (!file.size) throw new Error('This file is empty. Choose a Pulsete backup.');
  if (file.size > backupFileLimitBytes) throw new Error(`This backup exceeds the ${backupFileLimitLabel} restore limit.`);
  const prefix = new Uint8Array(await file.slice(0, encryptedBackupMagic.length).arrayBuffer());
  if (new TextDecoder().decode(prefix) === encryptedBackupMagic) return 'encrypted';
  if (prefix[0] === 0x1f && prefix[1] === 0x8b) return 'legacy';
  throw new Error('Unrecognized file. Choose a Pulsete backup.');
};

export const downloadFullBackup = async (password: string) => {
  const problem = backupPasswordError(password);
  if (problem) throw new Error(problem);
  const response = await requestResponse('/api/backups/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const blob = await response.blob();
  if (await inspectBackupFile(blob) !== 'encrypted') {
    throw new Error('Pulsete could not verify encryption. No backup was downloaded.');
  }
  const fileName = parseDownloadFileName(response.headers.get('Content-Disposition'))
    ?? 'pulsete-backup.pulsete-backup';
  triggerFileDownload(blob, fileName);
};

export const protectedBackupUpload = (file: Blob, password: string) => {
  if (!password) throw new Error('Enter the backup password.');
  if (password.length > maxBackupPasswordLength) throw new Error('That password is too long.');
  const encoded = new TextEncoder().encode(password);
  const length = new Uint8Array(2);
  new DataView(length.buffer).setUint16(0, encoded.byteLength);
  const upload = new Blob([length, encoded, file], { type: protectedUploadType });
  encoded.fill(0);
  return upload;
};

export const importFullBackup = async (file: Blob, password?: string) => {
  const body = await requestJson<unknown>('/api/backups/import', {
    method: 'POST',
    body: password === undefined ? file : protectedBackupUpload(file, password),
  });
  const browserPreferences = readBrowserPreferencesResponse(body);
  restoreLegacyBrowserPreferences(browserPreferences);
  window.location.reload();
};

const readBrowserPreferencesResponse = (body: unknown): BrowserPreferences => {
  const value = (body as { browserPreferences?: unknown } | null)?.browserPreferences;
  if (!value || typeof value !== 'object') {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] =>
      entry[0].startsWith('pulsete.') && typeof entry[1] === 'string'
    )
  );
};
