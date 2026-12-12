import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpHandler } from '../../server/http-router.js';
import { RuntimeHost } from '../../server/runtime-host.js';
import { encryptedBackupMagic } from '../../shared/backup.js';
import { backupPassword, legacyBinaryBackup, legacySnapshot } from '../../tests/helpers/backup-fixtures.js';
import { listen } from '../../tests/helpers/http-request-helpers.js';
import { createNetworkInput } from '../../tests/helpers/http-server-helpers.js';

const openBackup = async (page: Page) => {
  await page.getByRole('button', { name: 'Preferences', exact: true }).click();
  await page.getByRole('tab', { name: 'Backup' }).click();
  await expect(page.getByRole('heading', { name: 'Backup & Restore' })).toBeVisible();
};

test('encrypt, download, retry a wrong password and restore a desktop profile', async ({ page }, info) => {
  const dir = mkdtempSync(join(tmpdir(), 'pulsete-browser-backup-'));
  const host = new RuntimeHost(join(dir, 'test.sqlite'));
  const server = createServer(createHttpHandler(host.http));
  const port = await listen(server);
  const storage = host.currentStorage();
  storage.preferences.markLegacyBrowserImported();
  const { id } = storage.networks.upsert(createNetworkInput({
    workspaceOpen: true, name: 'Saved network', authMethod: 'server-pass', password: 'stored password',
  }));
  const query = storage.conversations.upsertQuery(id, 'Alice');
  storage.drafts.save(query.id, 'Save this draft');
  // Use real backup routes and a new snapshot on each reload, without connecting to IRC.
  await page.routeWebSocket('**/ws', ws => ws.send(JSON.stringify({ type: 'state.ready', snapshot: host.ws.snapshot() })));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/client-auth') return route.fulfill({ status: 204 });
    if (url.pathname === '/api/assistant/status') return route.fulfill({ json: { connected: false } });
    url.port = String(port);
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const password = page.getByLabel('Backup password', { exact: true });
  const confirm = page.getByLabel('Confirm password');
  const choose = async (buffer: Buffer) => {
    const chooser = page.waitForEvent('filechooser');
    await button('Choose Backup').click();
    await (await chooser).setFiles({ buffer, name: 'my.pulsete-backup', mimeType: 'application/octet-stream' });
  };
  const upload = page.getByRole('dialog', { name: 'Replace your current data?' });
  const errors: string[] = [];
  page.on('console', message => {
    if (message.type() === 'error' && !(message.location().url.endsWith('/api/backups/import')
      && message.text().includes('400'))) errors.push(message.text());
  });
  try {
    await page.goto('/');
    await expect(page).toHaveTitle('Pulsete');
    await openBackup(page);
    await button('Export Backup').click();
    await expect(password).toBeFocused();
    await page.screenshot({ path: info.outputPath('encrypt.png') });
    await password.fill('too short');
    await button('Encrypt and export').click();
    await expect(page.getByRole('alert')).toContainText('at least 12');
    await password.fill(backupPassword);
    await confirm.fill('mismatched password');
    await button('Encrypt and export').click();
    await expect(page.getByRole('alert')).toContainText('do not match');
    await button('Cancel').click();
    await button('Export Backup').click();
    await expect(password).toHaveValue('');
    await password.fill(backupPassword);
    await confirm.fill(backupPassword);
    const download = page.waitForEvent('download');
    await button('Encrypt and export').click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.pulsete-backup$/);
    const content = readFileSync(await file.path());
    expect(content.toString('utf8', 0, encryptedBackupMagic.length)).toBe(encryptedBackupMagic);
    await expect(page.getByText('Backup encrypted and verified. Download started.')).toBeVisible();
    await page.screenshot({ path: info.outputPath('verified.png') });

    storage.networks.upsert(createNetworkInput({ name: 'Keep until restore' }));
    await choose(Buffer.from('unrecognized'));
    await expect(page.getByRole('alert')).toContainText('Unrecognized file');
    await expect(upload).toHaveCount(0);
    await choose(content);
    await expect(upload).toBeVisible();
    await expect(password).toBeFocused();
    await expect(upload).toContainText('Encrypted backup');
    await password.fill('a different password');
    await password.press('Enter');
    await expect(button('Replace and import')).toBeVisible();
    await button('Replace and import').click();
    await expect(upload.getByRole('alert')).toContainText('Incorrect password');
    await expect(password).toHaveValue('');
    await page.screenshot({ path: info.outputPath('retry.png') });
    expect(host.currentStorage().networks.list()).toHaveLength(2);
    await password.fill(backupPassword);
    const reload = page.waitForEvent('load');
    await button('Replace and import').click();
    await reload;
    await expect(button('Preferences')).toBeVisible();
    expect(host.currentStorage().networks.list()).toHaveLength(1);
    expect(host.currentStorage().networks.getRuntime(id)?.password).toBe('stored password');
    expect(host.currentStorage().drafts.get(query.id)?.body).toBe('Save this draft');

    await openBackup(page);
    const old = join(dir, 'legacy.sqlite');
    const metadata = legacySnapshot(host.currentStorage().databasePath, old);
    await choose(legacyBinaryBackup(metadata, readFileSync(old)));
    await expect(upload).toContainText('Older unencrypted backup');
    await expect(password).toHaveCount(0);
    await expect(button('Cancel')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(upload).toHaveCount(0);
    await expect(button('Choose Backup')).toBeVisible();
    await expect(page.locator('vite-error-overlay')).toHaveCount(0);
    expect(await page.pageErrors()).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    host.close();
    rmSync(dir, { force: true, recursive: true });
  }
});
