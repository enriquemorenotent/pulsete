import { z } from 'zod';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  backupFileLimitBytes, backupPasswordError, maxPasswordBytes, protectedUploadType,
} from '../shared/backup.js';
import { badRequest } from './app-error.js';
import { readBytes, readJson, writeJson } from './http-utils.js';
import type { BackupRouteArgs } from './http-types.js';

const exportInputSchema = z.object({
  password: z.string(),
  browserPreferences: z.record(z.string(), z.string()).optional(),
});

export const handleBackupRoutes = async ({ req, res, pathname, context }: BackupRouteArgs) => {
  if (req.method === 'POST' && pathname === '/api/backups/export') {
    res.setHeader('Cache-Control', 'no-store');
    const result = exportInputSchema.safeParse(await readJson(req, 1024 * 1024));
    if (!result.success) throw badRequest('A backup password is required.');
    const { browserPreferences, password } = result.data;
    const problem = backupPasswordError(password);
    if (problem) throw badRequest(problem);
    const backup = await context.backups.export(browserPreferences ?? {}, password);
    writeBackupDownload(res, backup.fileName, backup.content);
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/backups/import') {
    res.setHeader('Cache-Control', 'no-store');
    const { file, password } = await readUpload(req);
    const result = await context.backups.import(file, password);
    writeJson(res, 200, result);
    return true;
  }
  return false;
};

const readUpload = async (req: IncomingMessage) => {
  if (req.headers['content-type'] !== protectedUploadType) {
    return { file: await readBytes(req, backupFileLimitBytes) };
  }
  const bytes = await readBytes(req, backupFileLimitBytes + 2 + maxPasswordBytes);
  const length = bytes.length >= 2 ? bytes.readUInt16BE() : 0;
  if (!length || length > maxPasswordBytes || bytes.length <= length + 2) {
    throw badRequest('Invalid backup upload');
  }
  const encoded = bytes.subarray(2, 2 + length);
  try {
    const password = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(encoded);
    return { file: bytes.subarray(2 + length), password };
  } catch {
    throw badRequest('Invalid backup password');
  } finally {
    encoded.fill(0);
  }
};

const writeBackupDownload = (res: ServerResponse, fileName: string, content: Buffer) => {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${escapeContentDisposition(fileName)}"`);
  res.setHeader('Content-Length', String(content.byteLength));
  res.end(content);
};

const escapeContentDisposition = (value: string) => value.replace(/["\\]/g, '');
