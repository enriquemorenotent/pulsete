import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import {
  emptySnapshot,
  makeBuffer,
  makeNetwork,
  makePendingChannel,
} from '../../tests/helpers/app-state-test-helpers.js';

const back = process.platform === 'darwin' ? 'Meta+BracketLeft' : 'Alt+ArrowLeft';
const forward = process.platform === 'darwin' ? 'Meta+BracketRight' : 'Alt+ArrowRight';

async function openWorkspace(page: Page) {
  const alpha = makeNetwork({ name: 'Alpha', workspaceOpen: true });
  const beta = makeNetwork({ id: 'beta', name: 'Beta', workspaceOpen: true });
  const networks = [alpha, beta];
  const snapshot = {
    ...emptySnapshot(),
    networks,
    networkStates: Object.fromEntries(networks.map(({ id, nick, name }) =>
      [id, { phase: 'connected', nick, serverName: name }])),
    buffers: [
      ...networks.map(({ id }) => makeBuffer({ id: 'server-' + id, networkId: id })),
      makeBuffer({ id: 'alice', kind: 'query', target: 'Alice', networkId: alpha.id }),
      makeBuffer({ id: 'bob', kind: 'query', target: 'Bob', networkId: alpha.id }),
    ],
    pendingChannels: [makePendingChannel({ networkId: alpha.id, channel: '#help' })],
    sync: { epoch: 'navigation', revision: 0 },
  };
  let socket!: WebSocketRoute;
  await page.routeWebSocket('**/ws', ws => {
    socket = ws;
    ws.send(JSON.stringify({ type: 'state.ready', snapshot }));
  });
  await page.route('**/api/client-auth', route => route.fulfill({ status: 200 }));
  await page.route('**/api/buffers/*/history?*', route => route.fulfill({ json: { messages: [], hasMore: false } }));
  await page.route('**/api/buffers/*/pins', route => route.fulfill({ json: { messages: [] } }));
  await page.route('**/api/preferences', route => route.fulfill({ json: { messages: [] } }));
  await page.route('**/api/assistant/status', route => route.fulfill({ json: { connected: true } }));
  await page.route('**/api/assistant/index-progress', route => route.fulfill({ json: { stage: 'idle' } }));
  await page.goto('/');
  await expect(page).toHaveTitle('Pulsete');
  const chat = page.locator('section').filter({
    has: page.getByRole('textbox', { name: /^(Message|Server command)$/ }),
  });
  const showing = (name: string) => expect(chat.getByRole('heading', { name, exact: true })).toBeVisible();
  await showing('Alpha');
  return {
    showing,
    finishJoin() {
      const buffer = makeBuffer({ id: 'help', networkId: alpha.id, kind: 'channel', target: '#help' });
      socket.send(JSON.stringify({ type: 'buffer.upsert', buffer, sync: { epoch: 'navigation', revision: 1 } }));
      socket.send(JSON.stringify({
        type: 'channel.snapshot',
        channel: { id: buffer.id, networkId: buffer.networkId, name: buffer.target, topic: '', users: [] },
        sync: { epoch: 'navigation', revision: 2 },
      }));
    },
  };
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  expect(await page.pageErrors()).toEqual([]);
  expect((await page.consoleMessages()).filter(message => message.type() === 'error')).toEqual([]);
});

test('switching servers preserves the last chat and starts a new path after Back', async ({ page }) => {
  const { showing } = await openWorkspace(page);
  const beta = page.getByRole('button', { name: 'Open Beta', pressed: false, exact: true });
  await page.getByRole('button', { name: /^Open Alice\b/ }).click();
  await page.getByRole('button', { name: /^Open Bob\b/ }).click();
  await beta.click();
  await showing('Beta');
  await page.goBack();
  await showing('Bob');
  await page.keyboard.press(back);
  await showing('Alice');
  await beta.click();
  await showing('Beta');
  await page.goForward();
  await showing('Beta');
  await page.keyboard.press(back);
  await showing('Alice');
});

test('the Forward shortcut follows browser history across a reload', async ({ page }) => {
  const { showing } = await openWorkspace(page);
  await page.getByRole('button', { name: /^Open Alice\b/ }).click();
  await page.getByRole('button', { name: /^Open Bob\b/ }).click();
  await page.keyboard.press(back);
  await showing('Alice');
  await page.reload();
  await showing('Alice');
  await page.keyboard.press(forward);
  await showing('Bob');
});

test('Back returns to a channel that finished joining while a DM was open', async ({ page }) => {
  const { showing, finishJoin } = await openWorkspace(page);
  await page.getByRole('button', { name: 'Open pending #help' }).click();
  await showing('#help');
  await page.getByRole('button', { name: /^Open Alice\b/ }).click();
  await showing('Alice');
  finishJoin();
  await expect(page.getByRole('button', { name: 'Open #help', exact: true })).toBeVisible();
  await page.keyboard.press(back);
  await showing('#help');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled();
  await page.goForward();
  await showing('Alice');
});
