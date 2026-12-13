import { expect, type Page } from '@playwright/test';
import { test, type Runtime } from '../runtime-fixture.js';
import { createNetworkInput } from '../../tests/helpers/http-server-helpers.js';
import type { BufferState } from '../../shared/protocol-chat.js';

type Alert = { title: string; body: string; tag: string };
declare global {
  interface Window {
    desktopAlerts: {
      active: () => Alert[];
      deliveries: () => number;
      click: (tag: string) => void;
      background: () => void;
    };
    soundAttempts: number;
  }
}

// Keep OS notifications inside the test. The app still handles real arrivals,
// fetches history and sends read receipts through the runtime fixture.
async function openInBackground(page: Page) {
  await page.addInitScript(() => {
    let focused = true;
    let deliveries = 0;
    const active = new Set<TestNotification>();
    class TestNotification {
      static permission = 'granted';
      onclick: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(readonly title: string, readonly options: NotificationOptions) {
        deliveries++;
        active.add(this);
      }
      close() {
        active.delete(this);
        this.onclose?.();
      }
    }
    Object.defineProperty(window, 'Notification', { value: TestNotification });
    window.soundAttempts = 0;
    Object.defineProperty(window, 'AudioContext', { value: class {
      state = 'suspended';
      async resume() { window.soundAttempts++; }
      async close() {}
    } });
    Object.defineProperty(document, 'hasFocus', { value: () => focused });
    window.focus = () => {
      focused = true;
      window.dispatchEvent(new Event('focus'));
    };
    window.desktopAlerts = {
      active: () => [...active].map(({ title, options }) => ({ title, body: options.body!, tag: options.tag! })),
      deliveries: () => deliveries,
      click: tag => [...active].find(alert => alert.options.tag === tag)!.onclick!(),
      background: () => {
        focused = false;
        window.dispatchEvent(new Event('blur'));
      },
    };
  });
  await page.goto('/');
  await expect(page).toHaveTitle('Pulsete');
  await expect(page.getByRole('button', { name: 'Inbox', exact: true })).toBeVisible();
  await page.evaluate(() => window.desktopAlerts.background());
}

const activeAlerts = (page: Page) => page.evaluate(() => window.desktopAlerts.active());
const clickAlert = (page: Page, tag: string) => page.evaluate(key => window.desktopAlerts.click(key), tag);
const messageWindow = (id: string) => (url: URL) =>
  url.pathname === '/api/logs/window' && url.searchParams.get('messageId') === id;

async function holdJump(page: Page, id: string) {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const started = page.waitForRequest(req => messageWindow(id)(new URL(req.url())), { timeout: 5000 });
  await page.route(messageWindow(id), async route => {
    await held;
    await route.fallback();
  });
  return { started, release };
}

function setup({ storage, runtime }: Runtime, soundEnabled = false) {
  const alpha = storage.networks.upsert(createNetworkInput({ name: 'Alpha', workspaceOpen: true }));
  const beta = storage.networks.upsert(createNetworkInput({ name: 'Beta', host: 'beta.test', workspaceOpen: true }));
  const chat = storage.conversations;
  const alice = chat.upsertQuery(alpha.id, 'Alice');
  const other = chat.upsertQuery(beta.id, 'Alice');
  const room = chat.upsertBuffer({ networkId: alpha.id, kind: 'channel', target: '#desktop' });
  storage.preferences.update({ contactNotifications: {
    enabled: soundEnabled, systemEnabled: true, sound: 'chirp',
    channels: [{ networkId: alpha.id, channel: room.target }],
    contacts: [alpha, beta].map(network => ({ networkId: network.id, nick: 'Alice' })),
  } });
  let time = Date.now() - 600000;
  const add = (buffer: BufferState, id: string, body: string, notify = false) => {
    const message = chat.appendMessage({
      id, nick: 'Alice', target: buffer.target, networkId: buffer.networkId, ts: ++time, kind: 'line', body, self: false,
    });
    if (notify) {
      const current = chat.getBuffer(buffer.id)!;
      runtime.gateway.publish([
        { type: 'message.append', message, arrival: { buffer: current } },
        { type: 'buffer.upsert', buffer: current },
      ]);
    }
  };
  return { chat, alice, other, room, add };
}

test('rapid messages group within each conversation and keep the latest click target', async ({ app, page }) => {
  const { alice, other, room, add } = setup(app);
  await openInBackground(page);
  add(alice, 'first', 'First on Alpha', true);
  add(other, 'beta', 'Hello on Beta', true);
  add(room, 'channel', 'Hello in the channel', true);
  add(alice, 'second', 'Second on Alpha', true);
  add(alice, 'third', 'Third on Alpha', true);
  const tag = 'pulsete-dm:' + alice.id;
  await expect.poll(() => activeAlerts(page)).toEqual(expect.arrayContaining([
    { tag, title: 'Alice · 3 messages', body: 'Third on Alpha' },
    { tag: 'pulsete-dm:' + other.id, title: 'Alice', body: 'Hello on Beta' },
    { tag: 'pulsete-channel:' + room.id, title: '#desktop', body: 'Alice: Hello in the channel' },
  ]));
  expect(await activeAlerts(page)).toHaveLength(3);
  expect(await page.evaluate(() => window.desktopAlerts.deliveries())).toBe(3);
  expect(await page.evaluate(() => window.soundAttempts)).toBe(0);
  const request = page.waitForRequest(req => messageWindow('third')(new URL(req.url())), { timeout: 5000 });
  await clickAlert(page, tag);
  expect(new URL((await request).url()).searchParams.get('bufferId')).toBe(alice.id);
  const target = page.locator('[data-message-id="third"]');
  await expect(target).toBeVisible();
  await expect(target).toContainText('Third on Alpha');
  await expect(target).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Inbox', exact: true })).toHaveAccessibleDescription('1 unread');
  expect(await activeAlerts(page)).toHaveLength(2);
  expect(await page.evaluate(() => document.hasFocus())).toBe(true);
});

test('one sound attempt still allows alerts for two conversations', async ({ app, page }) => {
  const { alice, room, add } = setup(app, true);
  await openInBackground(page);
  add(room, 'first', 'Channel update', true);
  add(alice, 'second', 'Private update', true);
  await expect.poll(() => activeAlerts(page)).toHaveLength(2);
  expect(await page.evaluate(() => window.soundAttempts)).toBe(1);
});

test('a notification in a busy channel opens the exact message and keeps earlier messages unread', async ({ app, page }) => {
  const { room, chat, add } = setup(app);
  for (let i = 1; i < 230; i++) add(room, 'line-' + i, 'Discussion ' + i);
  await openInBackground(page);
  add(room, 'target', 'tester: please check this', true);
  await expect.poll(() => activeAlerts(page)).toHaveLength(1);
  for (let i = 231; i <= 300; i++) add(room, 'line-' + i, 'Discussion ' + i);
  await clickAlert(page, 'pulsete-channel:' + room.id);
  const target = page.locator('[data-message-id="target"]');
  await expect(target).toBeVisible();
  await expect(target).toBeInViewport();
  await expect(page.locator('[data-message-id="line-300"]')).not.toBeInViewport();
  expect(chat.getBuffer(room.id)?.firstUnreadMessageId).toBe('line-1');
  expect(await activeAlerts(page)).toEqual([]);
});

test('focusing a chat during a slow jump does not mark earlier messages read', async ({ app, page }) => {
  const { alice, other, chat, add } = setup(app);
  chat.removeBuffer(other.id);
  for (let i = 1; i < 90; i++) add(alice, 'dm-' + i, 'Private message ' + i);
  await openInBackground(page);
  await page.getByRole('button', { name: /^Open Alice/ }).click();
  await expect(page.locator('[data-message-id="dm-1"]')).toBeInViewport();
  await page.locator('.chat-transcript-scrollbar[data-virtuoso-scroller]').hover();
  await page.mouse.wheel(0, 5000);
  await expect(page.locator('[data-message-id="dm-89"]')).toBeInViewport();
  add(alice, 'dm-90', 'Newest message', true);
  const target = page.locator('[data-message-id="dm-90"]');
  await expect(target).toBeInViewport();
  await expect.poll(() => activeAlerts(page)).toHaveLength(1);
  const reads: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/read')) reads.push(new URL(request.url()).pathname);
  });
  const jump = await holdJump(page, 'dm-90');
  try {
    await clickAlert(page, 'pulsete-dm:' + alice.id);
    await jump.started;
    expect(await page.evaluate(() => document.hasFocus())).toBe(true);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(reads).toEqual([]);
    expect(chat.getBuffer(alice.id)?.unread).toBe(90);
  } finally { jump.release(); }
  await expect(page.getByRole('button', { name: 'Inbox', exact: true })).toHaveAccessibleDescription('89 unread');
  await expect(target).toBeInViewport();
  expect(chat.getBuffer(alice.id)?.firstUnreadMessageId).toBe('dm-1');
  expect(reads).toEqual([`/api/buffers/${alice.id}/messages/dm-90/read`]);
});

test('a later alert for a closed conversation opens history and cancels a slow jump', async ({ app, page }) => {
  const { alice, other, chat, add } = setup(app);
  await openInBackground(page);
  add(other, 'slow', 'First chat', true);
  add(alice, 'closed', 'Closed chat', true);
  await expect.poll(() => activeAlerts(page)).toHaveLength(2);
  await expect(page.getByRole('button', { name: /^Open Alice/ })).toBeVisible();
  chat.removeBuffer(alice.id);
  app.runtime.gateway.publish([{ type: 'buffer.remove', networkId: alice.networkId, bufferId: alice.id }]);
  await expect(page.getByRole('button', { name: /^Open Alice/ })).toHaveCount(0);
  const jump = await holdJump(page, 'slow');
  const history = page.getByRole('dialog', { name: 'Chat history' });
  try {
    await clickAlert(page, 'pulsete-dm:' + other.id);
    await jump.started;
    await clickAlert(page, 'pulsete-dm:' + alice.id);
    await expect(history.locator('[data-message-id="closed"]')).toBeVisible();
    await expect(history.locator('[data-message-id="closed"]')).toBeInViewport();
  } finally { jump.release(); }
  await page.keyboard.press('Escape');
  await expect(history).toHaveCount(0);
  await expect(page.locator('[data-message-id="slow"]')).toHaveCount(0);
  expect(chat.getBufferByTarget(alice.networkId, alice.target)).toBeNull();
  expect(chat.getBuffer(other.id)?.unread).toBe(1);
});

test('switching chats while a notification loads leaves the new chat in control', async ({ app, page }) => {
  const { alice, room, chat, add } = setup(app);
  add(alice, 'chosen', 'Private message');
  await openInBackground(page);
  add(room, 'slow', 'Channel update', true);
  await expect.poll(() => activeAlerts(page)).toHaveLength(1);
  const jump = await holdJump(page, 'slow');
  try {
    await clickAlert(page, 'pulsete-channel:' + room.id);
    await jump.started;
    await page.getByRole('button', { name: /^Open Alice/ }).click();
    await expect(page.locator('[data-message-id="chosen"]')).toBeInViewport();
    await expect.poll(() => chat.getBuffer(alice.id)?.unread).toBe(0);
  } finally { jump.release(); }
  await expect(page.locator('[data-message-id="chosen"]')).toBeInViewport();
  await expect(page.getByText('Could not open this message.')).toHaveCount(0);
  expect(chat.getBuffer(room.id)?.unread).toBe(1);
});
