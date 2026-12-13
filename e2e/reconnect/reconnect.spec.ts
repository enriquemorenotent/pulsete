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

test('pending lines share one delayed spinner and keep the transcript in place', async ({ app, page }) => {
  const server = await historyIrcServer(() => {}, { support: false, capabilities: ['echo-message'] });
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const transcript = page.locator('[data-virtuoso-scroller=true]');
  const pending = transcript.locator('[data-message-delivery="sending"]');
  const spinner = transcript.getByRole('status', { name: /^Sending/ });
  const echo = (body: string) => ':tester!u@host PRIVMSG #help :' + body;
  const send = async (text: string) => {
    await composer.fill(text);
    await composer.press('Enter');
    await expect(pending.getByText(text, { exact: true })).toBeVisible();
  };
  try {
    await page.clock.install({ time: new Date(Date.now() - 60_000) });
    await startChat(app, page, server);
    await expect(transcript.getByText('JOIN', { exact: true })).toBeVisible();
    const height = await transcript.evaluate(node => node.clientHeight);
    // Keep the browser clock behind the local server while advancing frames.
    await page.clock.pauseAt(new Date(Date.now() - 2_000));
    await send('Quick reply');
    await page.clock.runFor(100);
    await expect(spinner).toHaveCount(0);
    server.send(echo('Quick reply'));
    await expect(pending).toHaveCount(0);
    await page.clock.runFor(350);
    await expect(spinner).toHaveCount(0);
    await expect(transcript.getByText('Quick reply', { exact: true })).toHaveCount(1);

    const lines = ['One', 'Two', 'Three', 'Four', 'Five'];
    for (const line of lines) await send(line);
    await page.clock.runFor(280);
    await expect(spinner).toHaveCount(0);
    await page.clock.runFor(40);
    await expect(spinner).toHaveAccessibleName('Sending 5 messages');
    await expect(pending.last().getByRole('status')).toBeInViewport();
    await expect(pending.first()).toBeInViewport();
    await expect(pending.getByRole('button', { name: 'Pin message' })).toHaveCount(0);
    expect(await transcript.evaluate(node => node.clientHeight)).toBe(height);
    await expect(page.getByRole('region', { name: 'Outgoing messages' })).toHaveCount(0);
    server.send(...lines.map(echo));
    await expect(pending).toHaveCount(0);
    await expect(spinner).toHaveCount(0);
    for (const line of lines) await expect(transcript.getByText(line, { exact: true })).toHaveCount(1);
  } finally { await server.close(); }
});

test('sending survives a drop and a reload, then retries once without clearing a newer draft', async ({ app, page }) => {
  const server = await historyIrcServer(() => {}, { support: false, capabilities: ['echo-message'] });
  const sent = () => server.received.filter(line => line.startsWith('PRIVMSG '));
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const panel = page.getByRole('region', { name: 'Outgoing messages' });
  const retryMessage = panel.getByRole('button', { name: 'Retry', exact: true });
  const sending = page.getByRole('status', { name: 'Sending', exact: true });
  try {
    const { retry } = await startChat(app, page, server);
    await composer.fill('Are we still meeting?');
    await expect.poll(() => app.storage.drafts.get('help')?.body).toBe('Are we still meeting?');
    await composer.press('Enter');
    await expect(sending).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(retryMessage).toHaveCount(0);
    await expect.poll(sent).toEqual(['PRIVMSG #help :Are we still meeting?']);
    await composer.fill('Newer draft');
    server.drop();
    await expect(panel.getByText('Send unconfirmed')).toBeVisible();
    await expect(sending).toHaveCount(0);
    const channel = page.getByRole('button', { name: /^Open #help/ });
    await expect(channel).toHaveAccessibleDescription('Send unconfirmed');
    await expect(retryMessage).toBeDisabled();
    await retry.click();
    await expect(retryMessage).toBeEnabled();
    await expect.poll(() => app.storage.drafts.get('help')?.body).toBe('Newer draft');
    await page.reload();
    await expect(channel).toHaveAccessibleDescription('Send unconfirmed');
    await channel.click();
    await expect(panel.getByText('Are we still meeting?', { exact: true })).toBeVisible();
    await expect(composer).toHaveValue('Newer draft');
    expect(sent()).toHaveLength(1);
    await retryMessage.click();
    await expect(sending).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect.poll(sent).toHaveLength(2);
    expect(sent()[1]).toBe(sent()[0]);
    server.send(':tester!u@host PRIVMSG #help :Are we still meeting?');
    await expect(sending).toHaveCount(0);
    await expect(channel).not.toHaveAccessibleDescription('Send unconfirmed');
    await expect(page.getByText('Are we still meeting?', { exact: true })).toHaveCount(1);
    await expect(composer).toHaveValue('Newer draft');
    expect(sent()).toHaveLength(2);
  } finally { await server.close(); }
});

test('edit is available offline and saves a separate draft until the user sends it', async ({ app, page }) => {
  const server = await historyIrcServer(() => {}, { support: false, capabilities: ['echo-message'] });
  const sent = () => server.received.filter(line => line.startsWith('PRIVMSG '));
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const panel = page.getByRole('region', { name: 'Outgoing messages' });
  try {
    const { stop } = await startChat(app, page, server);
    await composer.fill('/me waves');
    await composer.press('Enter');
    await expect.poll(sent).toHaveLength(1);
    await composer.fill('Another idea');
    server.drop();
    await stop.click();
    await panel.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect(composer).toHaveValue('/me waves');
    await expect(composer).toBeFocused();
    await composer.fill('/me waves again');
    await composer.press('Enter');
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
    await expect.poll(() => app.storage.drafts.get('help')?.recovered?.[0]?.body).toBe('/me waves again');
    await page.getByRole('button', { name: /Back to main draft/ }).click();
    await expect(composer).toHaveValue('Another idea');
    await page.getByRole('button', { name: 'Reconnect', exact: true }).first().click();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: /View recovered draft/ }).click();
    await expect(composer).toHaveValue('/me waves again');
    expect(sent()).toHaveLength(1);
    await composer.press('Enter');
    await expect.poll(sent).toHaveLength(2);
    expect(sent()[1]).toBe('PRIVMSG #help :\u0001ACTION waves again\u0001');
    server.send(':tester!u@host PRIVMSG #help :\u0001ACTION waves again\u0001');
    await expect(page.locator('[data-message-delivery="sending"]')).toHaveCount(0);
    await expect(panel).toHaveCount(0);
    await expect(composer).toHaveValue('Another idea');
    await expect.poll(() => app.storage.drafts.get('help')?.recovered).toBeUndefined();
  } finally { await server.close(); }
});
