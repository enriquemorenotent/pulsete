import { expect, test, type Page, type Route, type WebSocketRoute } from '@playwright/test';
import { emptySnapshot, makeBuffer, makeMessage, makeNetwork } from '../../tests/helpers/app-state-test-helpers.js';
import type { ServerMessage } from '../../shared/protocol-messages.js';

const alice = makeBuffer({ id: 'alice', kind: 'query', target: 'Alice' });
const line = (id: string, body: string, ts: number) =>
  makeMessage({ id, body, ts, bufferId: alice.id, target: alice.target });
const pin = { ...line('pin', 'Old pinned entry', 1), pinnedAt: 123 };
const recent = line('recent', 'Most recent entry', 500);
const incoming = line('incoming', 'New incoming message', 600);
const windowAtPin = { messages: [pin], hasNewer: true, hasOlder: false, targetMessageId: pin.id };

async function holdRequest(page: Page, path: string) {
  let release!: (route: Route) => void;
  const pending = new Promise<Route>(resolve => { release = resolve; });
  await page.route(path, route => release(route), { times: 1 });
  return { pending };
}

async function openChat(page: Page, count = 1) {
  const network = makeNetwork({ name: 'Alpha', workspaceOpen: true });
  const sync = { epoch: 'lifecycle', revision: 0 };
  const snapshot = {
    ...emptySnapshot(), sync,
    networks: [network],
    buffers: [makeBuffer({ id: 'server' }), alice],
    networkStates: { [network.id]: { phase: 'connected', nick: network.nick, serverName: network.name } },
  };
  let socket!: WebSocketRoute;
  const reads: unknown[] = [];
  const messages = Array.from({ length: count - 1 }, (_, i) => line('m' + i, 'Previous message ' + i, 2 + i));
  messages.push(recent);
  const publish = (event: ServerMessage) => {
    const message = { ...event, sync: { epoch: sync.epoch, revision: ++sync.revision } };
    socket.send(JSON.stringify(message));
    return message;
  };
  await page.routeWebSocket('**/ws', ws => {
    socket = ws;
    ws.send(JSON.stringify({ type: 'state.ready', snapshot }));
  });
  await page.route('**/api/client-auth', route => route.fulfill({ status: 200 }));
  await page.route('**/api/buffers/*/history?*', route => route.fulfill({
    json: { messages: route.request().url().includes('/alice/') ? messages : [], hasMore: false },
  }));
  await page.route('**/api/buffers/*/pins', route => route.fulfill({ json: { messages: [pin] } }));
  await page.route('**/api/buffers/alice/history/around/pin', route => route.fulfill({ json: windowAtPin }));
  await page.route('**/api/buffers/alice/read', route => {
    reads.push(route.request().postDataJSON());
    const buffer = { ...alice, lastReadMessageId: incoming.id, lastReadTs: incoming.ts };
    const change = publish({ type: 'buffer.upsert', buffer });
    return route.fulfill({ json: { buffer, messages: [change] } });
  });
  await page.route('**/api/preferences', route => route.fulfill({ json: { messages: [] } }));
  await page.route('**/api/assistant/status', route => route.fulfill({ json: { connected: false } }));
  await page.route('**/api/assistant/index-progress', route => route.fulfill({ json: { stage: 'idle' } }));
  await page.goto('/');
  await page.getByRole('button', { name: /^Open Alice/ }).click();
  await expect(page.getByText(recent.body, { exact: true })).toBeInViewport();
  const unread = page.getByRole('button', { name: /^Open Alice.*unread/ });
  return {
    publish,
    snapshot,
    reads,
    unread,
    pinButton: page.getByRole('button', { name: /Open pinned message from/i }),
    latest: page.getByRole('button', { name: 'Return to latest' }),
    incomingRow: page.getByText(incoming.body, { exact: true }),
    receive() {
      messages.push(incoming);
      const buffer = { ...alice, unread: 1, firstUnreadMessageId: incoming.id };
      publish({ type: 'message.append', message: incoming, arrival: { buffer } });
      publish({ type: 'buffer.upsert', buffer });
    },
    clear() {
      const messageIds = [...messages, pin].map(message => message.id);
      messages.length = 0;
      return [
        publish({ type: 'message.remove', cleared: true, bufferId: alice.id,
          networkId: network.id, target: alice.target, messageIds }),
        publish({ type: 'buffer.upsert', buffer: alice }),
      ];
    },
  };
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  expect(await page.pageErrors()).toEqual([]);
  expect((await page.consoleMessages()).filter(message => message.type() === 'error')).toEqual([]);
});

test('a late pin and a late delete response cannot resurrect history or hide the next PM', async ({ page }) => {
  const chat = await openChat(page);
  const around = await holdRequest(page, '**/api/buffers/alice/history/around/pin');
  await chat.pinButton.click();
  const oldWindow = await around.pending;
  const deletion = await holdRequest(page, '**/api/buffers/alice/history');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByText('Delete history', { exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete history' }).click();
  const confirmation = await deletion.pending;
  const messages = chat.clear();
  await expect(chat.pinButton).toHaveCount(0);
  await expect(page.getByText(recent.body, { exact: true })).toHaveCount(0);
  chat.receive();
  await expect(chat.incomingRow).toBeInViewport();
  await oldWindow.fulfill({ json: windowAtPin });
  await confirmation.fulfill({ json: { messages, buffer: alice } });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(chat.incomingRow).toBeInViewport();
  await expect(chat.latest).toHaveCount(0);
  await expect(page.getByText(pin.body, { exact: true })).toHaveCount(0);
  await expect.poll(() => chat.reads.length).toBe(1);
});

test('a PM stays unread at an old pin and survives a delayed return to latest', async ({ page }) => {
  const chat = await openChat(page);
  await chat.pinButton.click();
  await expect(chat.latest).toBeVisible();
  const history = await holdRequest(page, '**/api/buffers/alice/history?*');
  await chat.latest.click();
  const pending = await history.pending;
  chat.receive();
  await expect(chat.unread).toBeVisible();
  await expect(chat.incomingRow).toHaveCount(0);
  expect(chat.reads).toEqual([]);
  await pending.fulfill({ json: { messages: [recent], hasMore: false } });
  await expect(chat.incomingRow).toBeInViewport();
  await expect(chat.unread).toHaveCount(0);
  expect(chat.reads).toEqual([{ expected: { unread: 1, firstUnreadMessageId: incoming.id } }]);
});

test('scrolling up leaves a new PM unread until its row enters the viewport', async ({ page }) => {
  const chat = await openChat(page, 180);
  const transcript = page.locator('.chat-transcript-scrollbar[data-virtuoso-scroller]');
  await transcript.hover();
  await page.mouse.wheel(0, -1500);
  await expect(page.getByText(recent.body, { exact: true })).not.toBeInViewport();
  chat.receive();
  await expect(chat.unread).toBeVisible();
  await expect(chat.incomingRow).not.toBeInViewport();
  expect(chat.reads).toEqual([]);
  await page.mouse.wheel(0, 5000);
  await expect(chat.incomingRow).toBeInViewport();
  await expect(chat.unread).toHaveCount(0);
  expect(chat.reads).toHaveLength(1);
});

test('a nickname merge keeps the editor focused and saves pending text to the surviving chat', async ({ page }) => {
  const saved: Array<[string, string]> = [];
  await page.route('**/api/buffers/*/draft', route => {
    const request = route.request();
    saved.push([new URL(request.url()).pathname, request.postDataJSON().body]);
    return route.fulfill({ json: { messages: [] } });
  });
  const chat = await openChat(page);
  const editor = page.getByRole('textbox', { name: 'Message', exact: true });
  const surviving = { ...alice, id: 'surviving' };
  await editor.fill('unfinished text');
  chat.publish({ type: 'buffer.upsert', buffer: surviving });
  chat.publish({ type: 'buffer.remove', networkId: alice.networkId,
    bufferId: alice.id, replacementBufferId: surviving.id });
  await expect.poll(() => saved).toEqual([['/api/buffers/surviving/draft', 'unfinished text']]);
  await expect(editor).toHaveValue('unfinished text');
  await expect(editor).toBeFocused();
});

test('a recovered draft survives reload and can be edited and sent independently', async ({ page }) => {
  const chat = await openChat(page);
  const editor = page.getByRole('textbox', { name: 'Message', exact: true });
  const surviving = { ...alice, id: 'surviving' };
  const primary = { bufferId: surviving.id, networkId: alice.networkId, updatedAt: 1, body: 'main reply' };
  const writes: Array<{ recoveryId?: string; body: string }> = [];
  await page.route('**/api/buffers/surviving/draft', async route => {
    const data = route.request().postDataJSON();
    writes.push(data);
    const draft = { ...primary, updatedAt: writes.length + 1,
      recovered: data.body ? [{ id: data.recoveryId, body: data.body }] : [] };
    chat.snapshot.drafts = [draft];
    const change = chat.publish({ type: 'draft.upsert', draft });
    await route.fulfill({ json: { draft, messages: [change] } });
  });
  await editor.fill('  reply in progress  ');
  chat.publish({ type: 'buffer.upsert', buffer: surviving });
  chat.publish({ type: 'draft.upsert', draft: primary });
  chat.publish({ type: 'buffer.remove', networkId: alice.networkId,
    bufferId: alice.id, replacementBufferId: surviving.id });
  chat.snapshot.buffers = [makeBuffer({ id: 'server' }), surviving];
  await expect(editor).toHaveValue(primary.body);
  await expect.poll(() => writes.length).toBe(1);
  const recoveryId = writes[0]?.recoveryId;
  expect(recoveryId).toBeTruthy();
  expect(writes[0]?.body).toBe('  reply in progress  ');
  await page.reload();
  await page.getByRole('button', { name: /^Open Alice/ }).click();
  await expect(editor).toHaveValue(primary.body);
  const recover = page.getByRole('button', { name: /View recovered draft/ });
  await recover.click();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('  reply in progress  ');
  await editor.fill('edited reply');
  await editor.press('ArrowDown');
  await expect(editor).toHaveValue(primary.body);
  await expect.poll(() => writes[1]).toEqual({ recoveryId, body: 'edited reply' });
  await editor.press('ArrowUp');
  await expect(editor).toHaveValue('edited reply');
  await editor.press('Enter');
  await expect.poll(() => writes[2]).toEqual({ recoveryId, body: '' });
  await expect(editor).toHaveValue(primary.body);
  await expect(recover).toHaveCount(0);
});

test('sending an oversized UTF-8 draft leaves the original text editable', async ({ page }) => {
  await page.route('**/api/buffers/*/draft', route => route.fulfill({ json: { messages: [] } }));
  await openChat(page);
  const editor = page.getByRole('textbox', { name: 'Message', exact: true });
  const text = '字'.repeat(22_000);
  const saved = page.waitForResponse('**/api/buffers/alice/draft');
  await editor.fill(text);
  await editor.press('Enter');
  await expect(page.getByText(/Message too long to send/)).toBeVisible();
  const response = await saved;
  expect(response.request().postDataJSON().body).toBe(text);
  expect(await response.finished()).toBeNull();
  await expect(editor).toHaveValue(text);
});

test('desktop quit waits for both the draft and the active notes editor', async ({ page }) => {
  await page.addInitScript(() => {
    window.pulseteEdits = {
      onFlush(flush) {
        const request = () => void flush().then(saved => {
          document.body.dataset.saved = String(saved);
        });
        window.addEventListener('test-quit', request);
        return () => window.removeEventListener('test-quit', request);
      },
    };
  });
  await openChat(page);
  const draft = await holdRequest(page, '**/api/buffers/alice/draft');
  const notes = await holdRequest(page, '**/api/buffers/alice/notes');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('draft before quit');
  await page.getByRole('textbox', { name: 'Notes', exact: true }).click();
  await page.keyboard.insertText('note before quit');
  await page.evaluate(() => window.dispatchEvent(new Event('test-quit')));
  const [draftWrite, notesWrite] = await Promise.all([draft.pending, notes.pending]);
  expect(draftWrite.request().postDataJSON().body).toBe('draft before quit');
  expect(notesWrite.request().postDataJSON().notes).toBe('note before quit');
  await draftWrite.fulfill({ json: { messages: [] } });
  await expect(page.locator('body')).not.toHaveAttribute('data-saved');
  await notesWrite.fulfill({ json: { buffer: { ...alice, notes: 'note before quit' }, messages: [] } });
  await expect(page.locator('body')).toHaveAttribute('data-saved', 'true');
});
