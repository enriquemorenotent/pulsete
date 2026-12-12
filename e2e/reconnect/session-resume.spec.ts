import { expect } from '@playwright/test';
import { createNetworkInput } from '../../tests/helpers/runtime-test-common.js';
import { test } from '../runtime-fixture.js';

test('resume remembers a private chat across windows without connecting its offline network', async ({ app, page }) => {
  const { storage, runtime } = app;
  storage.networks.upsert(createNetworkInput({ name: 'Alpha', workspaceOpen: true, favorite: true }));
  const { id } = storage.networks.upsert(createNetworkInput({ name: 'Beta', workspaceOpen: true }));
  const chat = storage.conversations.upsertQuery(id, 'Bob');
  storage.conversations.upsertChannel({ id: 'help', networkId: id, name: '#help', topic: '', users: [] });
  const selected = () => storage.session.selectedBufferId();
  const heading = page.getByRole('heading', { name: 'Bob', exact: true }).first();
  const preferences = page.getByRole('dialog', { name: 'Preferences' });
  const toggle = preferences.getByRole('checkbox', { name: 'Resume where I left off' });
  const changeResume = async (enabled: boolean) => {
    await page.getByRole('button', { name: 'Preferences', exact: true }).click();
    await expect(preferences.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');
    await expect(toggle).toHaveAccessibleDescription(/Networks you disconnected stay offline/);
    await expect(toggle).toBeChecked({ checked: !enabled });
    await toggle.click();
    await expect(toggle).toBeChecked({ checked: enabled });
    await preferences.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(preferences).toHaveCount(0);
  };

  await page.goto('/');
  await page.getByRole('button', { name: /^Open Beta/ }).first().click();
  await page.getByRole('button', { name: /^Open Bob/ }).click();
  await expect(heading).toBeVisible();
  expect(selected()).toBeUndefined();
  await changeResume(true);
  await expect.poll(selected).toBe(chat.id);
  await page.getByRole('button', { name: /^Open #help/ }).click();
  await expect.poll(selected).toBe('help');
  await page.goBack();
  await expect.poll(selected).toBe(chat.id);

  // A new document must restore from the workspace, without a browser history entry.
  await page.goto('about:blank');
  await page.goto('/');
  await expect(heading).toBeVisible();
  await expect(page.getByRole('button', { name: /^Open Beta/ }).first()).toHaveAttribute('aria-description', 'Offline');
  expect(runtime.connections.size).toBe(0);
  await changeResume(false);
  await expect.poll(selected).toBeUndefined();
  await page.goto('about:blank');
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^Open Alpha/ }).first()).toBeVisible();
  await expect(heading).toHaveCount(0);
  expect(runtime.connections.size).toBe(0);
});
