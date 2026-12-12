import { expect, type Page } from '@playwright/test';
import { test, type Runtime } from '../runtime-fixture.js';
import { createNetworkInput } from '../../tests/helpers/http-server-helpers.js';
import { historyIrcServer } from '../../tests/helpers/history-irc-server.js';

async function openInbox(page: Page) {
  await page.goto('/');
  await expect(page).toHaveTitle('Pulsete');
  const toolbar = page.getByRole('button', { name: 'Inbox', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Inbox', exact: true });
  await toolbar.click();
  await expect(dialog).toBeVisible();
  return { toolbar, dialog };
}

function seedConversation(app: Runtime, count = 90, first = 'Private message 1') {
  const network = app.storage.networks.upsert(createNetworkInput({ workspaceOpen: true }));
  const chat = app.storage.conversations;
  const query = chat.upsertQuery(network.id, 'Morgan');
  const start = Date.now() - 100_000;
  for (let i = 1; i <= count; i++) {
    chat.appendMessage({
      id: 'dm-' + i, networkId: network.id, target: 'Morgan', nick: 'Morgan',
      kind: 'line', body: i === 1 ? first : 'Private message ' + i, self: false, ts: start + i * 1000,
    });
  }
  return { query, chat };
}

test('a live formatted mention opens at the exact message without clearing the channel', async ({ app, page }) => {
  const irc = await historyIrcServer(() => {}, { support: false });
  try {
    const network = app.storage.networks.upsert(createNetworkInput({
      host: '127.0.0.1', port: irc.port, workspaceOpen: true, autoJoin: ['#desktop'],
    }));
    const chat = app.storage.conversations;
    const room = chat.upsertChannel({ id: 'room', networkId: network.id, name: '#desktop', topic: 'Desktop', users: [] });
    const { toolbar, dialog } = await openInbox(page);
    app.runtime.sessions.connect(network.id);
    await expect.poll(() => irc.received.includes('JOIN #desktop')).toBe(true);
    const line = (i: number) => {
      if (i === 230) return '\u000304tes\u0002ter\u000f: please check the release notes';
      if (i === 285) return 'tester\u0002bot\u0002: check the build';
      return 'Channel discussion ' + i;
    };
    irc.send(...Array.from({ length: 300 }, (_, index) => {
      const i = index + 1;
      return `@msgid=line-${i} :Morgan!user@host.example PRIVMSG #desktop :${line(i)}`;
    }));
    const id = (i: number) => `ircv3:${network.id}:line-${i}`;
    await expect.poll(() => chat.getMessageById(id(300))?.body).toBe(line(300));
    await dialog.getByRole('tab', { name: 'Mentions' }).click();
    await expect(dialog.getByRole('listitem')).toHaveCount(1);
    const reads: string[] = [];
    page.on('request', request => {
      if (request.url().endsWith('/read')) reads.push(request.url());
    });
    await dialog.getByText('tester: please check the release notes').click();
    await expect(dialog).toHaveCount(0);
    const target = page.locator(`[data-message-id="${id(230)}"]`);
    await expect(target).toBeInViewport();
    await expect(page.locator(`[data-message-id="${id(300)}"]`)).not.toBeInViewport();
    await target.hover();
    await target.getByRole('button', { name: 'Pin message' }).click();
    await expect(target).toHaveAttribute('data-message-pinned', 'true');
    await expect(target).toBeInViewport();
    await expect(toolbar).toHaveAccessibleDescription('1 unread');
    expect(chat.getBuffer(room.id)?.unread).toBe(300);
    expect(reads).toEqual([]);
    app.runtime.sessions.disconnect(network.id);
  } finally { await irc.close(); }
});

test('jumping to the newest private message reads it once without acknowledging earlier offscreen messages', async ({ app, page }) => {
  const { query, chat } = seedConversation(app);
  const { toolbar, dialog } = await openInbox(page);
  const target = page.locator('[data-message-id="dm-90"]');
  const reads: { path: string; visible: boolean }[] = [];
  await page.route('**/api/buffers/**/read', async route => {
    reads.push({ path: new URL(route.request().url()).pathname, visible: await target.isVisible() });
    await route.fallback();
  });
  await dialog.getByText('Private message 90', { exact: true }).click();
  await expect(target).toBeInViewport();
  await expect(toolbar).toHaveAccessibleDescription('89 unread');
  await toolbar.click();
  await expect(dialog.getByRole('listitem').first()).toContainText('Private message 89');
  expect(chat.getBuffer(query.id)?.firstUnreadMessageId).toBe('dm-1');
  expect(reads).toEqual([{ path: `/api/buffers/${query.id}/messages/dm-90/read`, visible: true }]);

  await page.keyboard.press('Escape');
  await target.hover();
  await page.mouse.wheel(0, 600);
  await expect(toolbar).toHaveAccessibleDescription('0 unread');
  expect(chat.getBuffer(query.id)?.unread).toBe(0);
});

test('a jump preserves an earlier unread message when just its end is visible', async ({ app, page }) => {
  const { query, chat } = seedConversation(app, 10, 'Check the start of this message. '.repeat(180));
  const { toolbar, dialog } = await openInbox(page);
  await dialog.getByText('Private message 10', { exact: true }).click();
  await expect(page.locator('[data-message-id="dm-10"]')).toBeInViewport();
  const first = page.locator('[data-message-id="dm-1"]');
  await expect(first).toBeInViewport();
  await expect(first).not.toBeInViewport({ ratio: 1 });
  await expect(toolbar).toHaveAccessibleDescription('9 unread');
  expect(chat.getBuffer(query.id)?.firstUnreadMessageId).toBe('dm-1');
});

test('a saved jump overrides the usual end of a read conversation on first open', async ({ app, page }) => {
  const { query, chat } = seedConversation(app);
  chat.markBufferRead(query.id, { lastReadMessageId: 'dm-90', lastReadTs: Date.now() });
  chat.setMessagePinned('dm-25', true);
  const { dialog } = await openInbox(page);
  await expect(dialog.getByText('No unread messages')).toBeVisible();
  await dialog.getByRole('tab', { name: 'Saved' }).click();
  await dialog.getByText('Private message 25', { exact: true }).click();
  const target = page.locator('[data-message-id="dm-25"]');
  await expect(target).toBeInViewport();
  await target.getByRole('button', { name: 'Unpin message' }).click();
  await expect(target.getByRole('button', { name: 'Pin message' })).toBeVisible();
  await expect(target).toBeInViewport();
});
