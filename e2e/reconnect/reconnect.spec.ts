import { expect, type Page } from '@playwright/test';
import { test, type Runtime } from '../runtime-fixture.js';
import { createNetworkInput } from '../../tests/helpers/http-server-helpers.js';
import { batch, historyIrcServer, replay } from '../../tests/helpers/history-irc-server.js';
import { createHandshakeServer } from '../../tests/helpers/runtime-test-handshake-servers.js';

const startChat = async (app: Runtime, page: Page, server: Awaited<ReturnType<typeof historyIrcServer>>) => {
  const { id } = app.storage.networks.upsert(createNetworkInput({
    name: 'Alpha', host: '127.0.0.1', port: server.port, workspaceOpen: true,
  }));
  app.storage.conversations.upsertChannel({ id: 'help', networkId: id, name: '#help', topic: 'Testing', users: [] });
  app.runtime.sessions.connect(id);
  const state = () => app.runtime.gateway.snapshot().networkStates[id]!;
  await expect.poll(() => state().phase).toBe('connected');
  await page.goto('/');
  await expect(page).toHaveTitle('Pulsete');
  await expect(page).toHaveURL('/');
  await page.getByRole('button', { name: /^Open #help/ }).click();
  const heading = page.getByRole('heading', { name: '#help', exact: true }).first();
  await expect(heading).toBeVisible();
  const timer = page.getByRole('timer');
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  const retry = page.getByRole('button', { name: 'Retry now', exact: true });
  return { id, state, heading, timer, stop, retry };
};

test('a dropped connection counts down, rejoins the chat and catches up exactly once', async ({ app, page }) => {
  const server = await historyIrcServer((request, send, session) => {
    if (request.startsWith('CHATHISTORY TARGETS ')) {
      send('@draft/chathistory-end :irc.example BATCH +targets draft/chathistory-targets', ':irc.example BATCH -targets');
    } else if (request.includes('LATEST #help')) {
      const prior = replay(95, 'previous', 'alex', '#help', 'Before the outage');
      const missed = replay(135, 'missed', 'jane', '#help', 'Back in a minute');
      send(...batch('#help', ...(session === 1 ? [prior] : [prior, missed])));
    }
  });
  try {
    const { state, heading, timer, stop, retry } = await startChat(app, page, server);
    await expect(page.getByText('Before the outage', { exact: true })).toBeVisible();
    server.drop();
    await expect(timer).toHaveText(/Retrying in [1-3]s/);
    await expect(stop).toBeVisible();
    await expect(retry).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reconnect', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Stop reconnecting Alpha/ })).toBeVisible();
    await expect(page.getByPlaceholder('Waiting to reconnect…')).toBeVisible();
    const first = await timer.textContent();
    await expect(timer).not.toHaveText(first!);
    await expect(timer).toHaveCount(0);
    await expect.poll(() => state().phase).toBe('connected');
    await expect(heading).toBeVisible();
    await expect(page.getByText('Back in a minute', { exact: true })).toBeVisible();
    await expect(page.getByText('Before the outage', { exact: true })).toHaveCount(1);
    expect(server.received.filter(line => line === 'JOIN #help')).toHaveLength(2);
    expect(server.visits).toBe(2);
    expect(state().reconnectAt).toBeUndefined();
  } finally { await server.close(); }
});

test('retry now keeps the open chat, online wakes a retry, and Stop keeps it offline', async ({ app, page }) => {
  const server = await historyIrcServer(() => {}, { support: false });
  try {
    const { state, heading, timer, stop, retry } = await startChat(app, page, server);
    server.drop();
    await retry.click();
    await expect.poll(() => server.visits, { timeout: 2000 }).toBe(2);
    await expect.poll(() => state().phase).toBe('connected');
    await expect(timer).toHaveCount(0);
    await expect(heading).toBeVisible();

    server.drop();
    await expect(retry).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => server.visits, { timeout: 2000 }).toBe(3);
    await expect.poll(() => state().phase).toBe('connected');
    await expect(timer).toHaveCount(0);

    server.drop();
    await stop.click();
    await expect(timer).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    const reconnect = page.getByRole('button', { name: 'Reconnect', exact: true }).first();
    await expect(reconnect).toBeVisible();
    await expect(page.getByRole('button', { name: /^Stop reconnecting Alpha/ })).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    app.runtime.sessions.networkAvailable();
    await expect(heading).toBeVisible();
    expect(state().phase).toBe('offline');
    expect(state().reconnectAt).toBeUndefined();
    expect(server.visits).toBe(3);
    await reconnect.click();
    await expect.poll(() => state().phase).toBe('connected');
    expect(server.visits).toBe(4);
  } finally { await server.close(); }
});

test('Stop cancels a connection that is still waiting for the server to log in', async ({ app, page }) => {
  const server = await createHandshakeServer([]);
  try {
    const { id } = app.storage.networks.upsert(createNetworkInput({
      name: 'Alpha', host: '127.0.0.1', port: server.port, workspaceOpen: true,
    }));
    app.runtime.sessions.connect(id);
    await expect.poll(() => server.hasConnections()).toBe(true);
    await page.goto('/');
    await expect(page).toHaveTitle('Pulsete');
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(() => server.hasConnections()).toBe(false);
    await expect(page.getByRole('button', { name: 'Reconnect', exact: true })).toBeVisible();
    await expect(page.getByRole('timer')).toHaveCount(0);
    expect(app.runtime.gateway.snapshot().networkStates[id]?.reconnectAt).toBeUndefined();
  } finally {
    server.closeConnections();
    await new Promise<void>(resolve => server.server.close(() => resolve()));
  }
});
