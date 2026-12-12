import { expect, type Page } from '@playwright/test';
import { test, type Runtime } from '../runtime-fixture.js';
import { createNetworkInput } from '../../tests/helpers/http-server-helpers.js';
import { batch, historyIrcServer, replay, stamp } from '../../tests/helpers/history-irc-server.js';

test('a reconnect restores a private message and reports an incomplete channel history', async ({ app, page }) => {
  const server = await historyIrcServer((request, send) => {
    if (request.startsWith('CHATHISTORY TARGETS ')) {
      send('@draft/chathistory-end :irc.example BATCH +targets draft/chathistory-targets',
        '@batch=targets :irc.example CHATHISTORY TARGETS jane ' + stamp(73), ':irc.example BATCH -targets');
    }
    if (request.includes('LATEST jane')) send(...batch('jane', replay(73, 'private', 'jane', 'tester', 'Hello from yesterday')));
    // Hold the channel reply until the browser has seen the progress message.
  });
  try {
    const network = app.storage.networks.upsert(createNetworkInput({ name: 'Alpha', host: '127.0.0.1', port: server.port, workspaceOpen: true }));
    const networkId = network.id;
    const chat = app.storage.conversations;
    chat.upsertChannel({ id: 'help', networkId, name: '#help', topic: 'Testing', users: [] });
    chat.appendMessage({ id: 'before', networkId, target: '#help', nick: 'tester',
      kind: 'line', self: true, ts: Date.parse(stamp(5)), body: 'Earlier message' });
    chat.checkpointHistory(networkId, { through: Date.parse(stamp(10)), nick: 'tester' });
    app.storage.preferences.update({ inboxKeywords: ['deadline'] });
    const { dialog, row, toolbar, tab } = await open(page);
    app.runtime.sessions.connect(networkId);
    const status = dialog.getByRole('status', { name: 'Offline history' });
    await expect(status).toContainText('Checking for missed messages on Alpha');
    await expect.poll(() => server.received.includes('CHATHISTORY LATEST #help * 3')).toBe(true);
    server.send(...batch('#help', replay(55, 'partial', 'ben', '#help', 'The deadline is next week.')));
    await expect(status).toContainText('may be missing on Alpha');
    await expect(row('Hello from yesterday')).toHaveCount(1);
    await expect(row('The deadline').locator('mark')).toHaveText('deadline');
    await expect(dialog).toContainText('2 unread');
    await tab('Saved').click();
    await expect(status).toHaveCount(0);
    await tab('Private').click();
    await row('Hello from yesterday').getByRole('button').first().click();
    await expect(page.locator('[data-message-id="ircv3:' + networkId + ':private"]')).toBeInViewport();
    await expect(toolbar).toContainText('1');
    app.runtime.sessions.disconnect(networkId);
  } finally { await server.close(); }
});

function seed({ storage }: Runtime) {
  const alpha = storage.networks.upsert(createNetworkInput({ name: 'Alpha', workspaceOpen: true }));
  const beta = storage.networks.upsert(createNetworkInput({ name: 'Beta', host: 'beta.test', workspaceOpen: true }));
  const chat = storage.conversations;
  const alice = chat.upsertQuery(alpha.id, 'alice');
  const other = chat.upsertQuery(beta.id, 'alice');
  const room = chat.upsertChannel({ id: 'help', networkId: beta.id, name: '#help', users: [], topic: 'Testing' });
  let ts = Date.now() - 600000;
  function add(id: string, networkId: string, target: string, body: string) {
    return chat.appendMessage({ id, networkId, target, nick: 'alice', kind: 'line', self: false, body, ts: ++ts });
  }
  add('first', alpha.id, 'alice', 'Hello on Alpha');
  add('second', beta.id, 'alice', 'Hello on Beta');
  add('mention', beta.id, room.name, 'tester_: can you review this?');
  add('match', beta.id, room.name, 'Time for the next release.');
  return { chat, alpha, beta, alice, other, room, add };
}

async function open(page: Page) {
  await page.goto('/');
  await expect(page).toHaveTitle('Pulsete');
  const toolbar = page.getByRole('button', { name: 'Inbox', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Inbox', exact: true });
  const tab = (name: string) => dialog.getByRole('tab', { name, exact: true });
  const rows = dialog.getByRole('listitem');
  const row = (text: string) => rows.filter({ hasText: text });
  await toolbar.click();
  await expect(dialog).toBeVisible();
  return { toolbar, dialog, rows, row, tab };
}

test('keywords include older unread messages and a jump keeps the correct network and exact line', async ({ app, page }) => {
  const { beta, room, add, chat } = seed(app);
  for (let i = 0; i < 310; i++) add('later-' + i, beta.id, room.name, 'Another line ' + i);
  const { toolbar, rows, row, tab, dialog } = await open(page);
  await expect(rows).toHaveCount(3);
  await expect(tab('Unread')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tab('Private')).toHaveAttribute('aria-selected', 'true');
  await expect(rows).toHaveCount(2);
  await tab('Keywords').click();
  await expect(dialog.getByText('No unread keyword matches')).toBeVisible();
  await dialog.getByRole('button', { name: 'Manage keywords' }).click();
  const input = dialog.getByRole('textbox', { name: 'New keyword' });
  await input.fill('RELEASE');
  await input.press('Enter');
  await expect(row('next release').locator('mark')).toHaveText('release');
  await expect(dialog).toContainText('4 unread');
  await expect(tab('Unread')).toHaveAccessibleDescription('4 unread');
  await expect(tab('Private')).toHaveAccessibleDescription('2 unread');
  await expect(tab('Mentions')).toHaveAccessibleDescription('1 unread');
  await expect(tab('Keywords')).toHaveAccessibleDescription('1 unread');
  await input.fill('release');
  await input.press('Enter');
  await expect(dialog.getByRole('alert')).toHaveText('You already have this keyword.');
  await row('next release').getByRole('button').first().click();
  await expect(dialog).toHaveCount(0);
  const target = page.locator('[data-message-id="match"]');
  await expect(target).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Return to latest' })).toBeVisible();
  expect(chat.getBuffer(room.id)?.unread).toBe(312);
  await target.hover();
  await target.getByRole('button', { name: 'Pin message' }).click();
  await expect(target).toHaveAttribute('data-message-pinned', 'true');
  await toolbar.click();
  await tab('Saved').click();
  await expect(row('next release')).toHaveCount(1);
  await tab('Private').click();
  await row('Hello on Beta').getByRole('button').first().click();
  await expect(page.locator('[data-message-id="second"]')).toBeInViewport();
  await expect(toolbar).toContainText('3');
  await page.goBack();
  await expect(page.getByRole('heading', { name: '#help', exact: true }).first()).toBeVisible();
});

test('read and pin actions update a live inbox and archived messages open without reopening the chat', async ({ app, page }) => {
  const { chat, alice, other, alpha, add } = seed(app);
  chat.removeBuffer(other.id);
  const { toolbar, dialog, rows, row, tab } = await open(page);
  await expect(rows).toHaveCount(3);
  await row('Hello on Alpha').getByRole('button', { name: 'Pin for later' }).click();
  await expect(row('Hello on Alpha').getByRole('button', { name: 'Unpin message' })).toBeVisible();
  await expect(rows).toHaveCount(3);
  await row('Hello on Alpha').getByRole('button', { name: 'Mark as read' }).click();
  await expect(dialog).toContainText('2 unread');
  await expect(row('Hello on Alpha')).toHaveCount(0);
  await expect(tab('Saved')).toHaveAccessibleDescription('1 saved');
  await tab('Saved').click();
  await row('Hello on Alpha').getByRole('button', { name: 'Unpin message' }).click();
  await expect(dialog.getByText('No saved messages')).toBeVisible();
  await tab('Private').click();
  const incoming = add('incoming', alpha.id, 'alice', 'New arrival');
  app.runtime.gateway.publish([
    { type: 'message.append', message: incoming },
    { type: 'buffer.upsert', buffer: chat.getBuffer(alice.id)! },
  ]);
  await expect(rows).toHaveCount(2);
  await expect(dialog).toContainText('3 unread');
  await row('Hello on Beta').getByRole('button').first().click();
  const history = page.getByRole('dialog', { name: 'Chat history' });
  await expect(history.locator('[data-message-id="second"]')).toBeInViewport();
  expect(chat.getBufferByTarget(other.networkId, other.target)).toBeNull();
  await page.keyboard.press('Escape');
  await expect(toolbar).toContainText('3');
});

test('an inbox over the active chat does not acknowledge messages behind it', async ({ app, page }) => {
  const { chat, alice, alpha, add } = seed(app);
  const { toolbar, dialog, row, tab } = await open(page);
  await row('Hello on Alpha').getByRole('button').first().click();
  await expect(toolbar).toContainText('2');
  await toolbar.click();
  await tab('Private').click();
  const message = add('behind', alpha.id, 'alice', 'Behind the inbox');
  app.runtime.gateway.publish([
    { type: 'message.append', message },
    { type: 'buffer.upsert', buffer: chat.getBuffer(alice.id)! },
  ]);
  await expect(row('Behind the inbox')).toHaveCount(1);
  await expect(dialog).toContainText('3 unread');
  expect(chat.getBuffer(alice.id)?.unread).toBe(1);
  await page.keyboard.press('Escape');
  await expect(toolbar).toContainText('2');
  expect(chat.getBuffer(alice.id)?.unread).toBe(0);
});

test('the command palette opens the inbox and older pages remain accessible while messages arrive', async ({ app, page }) => {
  const { alpha, alice, chat, add } = seed(app);
  for (let i = 0; i < 48; i++) add('dm-' + i, alpha.id, 'alice', 'More messages ' + i);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Inbox' })).toContainText('51');
  await page.keyboard.press('Control+k');
  const search = page.getByRole('textbox', { name: 'Search command palette' });
  await search.fill('inbox');
  await search.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Inbox' });
  await expect(dialog.getByRole('listitem')).toHaveCount(40);
  await dialog.getByRole('button', { name: 'Older' }).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(11);
  const message = add('latest', alpha.id, 'alice', 'Fresh arrival');
  app.runtime.gateway.publish([
    { type: 'message.append', message },
    { type: 'buffer.upsert', buffer: chat.getBuffer(alice.id)! },
  ]);
  await expect(dialog).toContainText('52 unread');
  await expect(dialog.getByText('Hello on Alpha')).toBeVisible();
  await dialog.getByRole('button', { name: 'Newer' }).click();
  await expect(dialog.getByRole('listitem').first()).toContainText('Fresh arrival');
});

test('a failed inbox load can retry and highlights only whole keyword matches', async ({ app, page }) => {
  const { beta, room, add } = seed(app);
  app.storage.preferences.update({ inboxKeywords: ['cat', 'new version'] });
  add('phrase', beta.id, room.name, 'The caterpillar and the cat have a NEW VERSION.');
  await page.route('**/api/inbox?*', route => route.fulfill({ contentType: 'application/json', body: 'invalid' }), { times: 1 });
  const { dialog, row, tab } = await open(page);
  await expect(dialog.getByRole('alert')).toContainText('Could not load the inbox');
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(row('caterpillar').locator('mark')).toHaveText(['cat', 'NEW VERSION']);
  await tab('Keywords').click();
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Manage keywords' }).click();
  await dialog.getByRole('button', { name: 'Remove keyword cat' }).click();
  await expect(row('caterpillar').locator('mark')).toHaveText(['NEW VERSION']);
  await dialog.getByRole('button', { name: 'Remove keyword new version' }).click();
  await expect(dialog.getByText('No unread keyword matches')).toBeVisible();
});

test('opening Inbox resets the tab and page, and removing the last older item returns to unread messages', async ({ app, page }) => {
  const { alpha, add } = seed(app);
  for (let i = 1; i <= 38; i++) add('dm-' + i, alpha.id, 'alice', 'Newer note ' + i);
  const { toolbar, dialog, rows, row, tab } = await open(page);
  const older = dialog.getByRole('button', { name: 'Older' });
  await expect(tab('Unread')).toHaveAccessibleDescription('41 unread');
  await older.click();
  await expect(rows).toHaveCount(1);
  await page.keyboard.press('Escape');
  await toolbar.click();
  await expect(rows).toHaveCount(40);
  await expect(rows.first()).toContainText('Newer note 38');
  await older.click();
  await row('Hello on Alpha').getByRole('button', { name: 'Mark as read' }).click();
  await expect(rows).toHaveCount(40);
  await expect(tab('Unread')).toHaveAccessibleDescription('40 unread');
  await expect(older).toHaveCount(0);
  await tab('Saved').click();
  await expect(dialog.getByText('No saved messages')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  const search = page.getByRole('textbox', { name: 'Search command palette' });
  await search.fill('inbox');
  await search.press('Enter');
  await expect(tab('Unread')).toBeFocused();
  await expect(rows.first()).toContainText('Newer note 38');
});

test('keyword changes on an older page show the newest matches and full tab counts', async ({ app, page }) => {
  const { beta, room, add } = seed(app);
  app.storage.preferences.update({ inboxKeywords: ['incident'] });
  for (let i = 1; i <= 42; i++) add('incident-' + i, beta.id, room.name, 'Incident ' + i);
  add('update', beta.id, room.name, 'tester: please check the forecast');
  const { tab, dialog, rows, row } = await open(page);
  await tab('Keywords').click();
  await dialog.getByRole('button', { name: 'Older' }).click();
  await expect(rows).toHaveCount(2);
  await expect(tab('Keywords')).toHaveAccessibleDescription('42 unread');
  await dialog.getByRole('button', { name: 'Manage keywords' }).click();
  const input = dialog.getByRole('textbox', { name: 'New keyword' });
  await input.fill('forecast');
  await input.press('Enter');
  await expect(row('check the forecast')).toHaveCount(1);
  await expect(tab('Keywords')).toHaveAccessibleDescription('43 unread');
  await expect(tab('Unread')).toHaveAccessibleDescription('46 unread');
  await expect(tab('Mentions')).toHaveAccessibleDescription('2 unread');
  await dialog.getByRole('button', { name: 'Remove keyword incident' }).click();
  await expect(rows).toHaveCount(1);
  await expect(tab('Unread')).toHaveAccessibleDescription('4 unread');
  await expect(tab('Keywords')).toHaveAccessibleDescription('1 unread');
});

test('keyboard actions stay on the next row, then the previous row and finally the active tab', async ({ app, page }) => {
  seed(app);
  const { row, rows, tab } = await open(page);
  const check = (text: string) => row(text).getByRole('button', { name: 'Mark as read' });
  await row('Hello on Beta').getByRole('button', { name: 'Pin for later' }).press('Enter');
  await expect(tab('Saved')).toHaveAccessibleDescription('1 saved');
  await check('Hello on Beta').press('Enter');
  await expect(check('Hello on Alpha')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(check('can you review')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(0);
  await expect(tab('Unread')).toBeFocused();
  await tab('Saved').click();
  await row('Hello on Beta').getByRole('button', { name: 'Unpin message' }).press('Enter');
  await expect(rows).toHaveCount(0);
  await expect(tab('Saved')).toBeFocused();
  await expect(tab('Saved')).toHaveAccessibleDescription('0 saved');
});

test('a pending read keeps its focus until the user moves it elsewhere', async ({ app, page }) => {
  seed(app);
  const { dialog, row, rows } = await open(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  await page.route('**/messages/second/read', async route => {
    requests++;
    await pending;
    await route.fallback();
  });
  const check = row('Hello on Beta').getByRole('button', { name: 'Mark as read' });
  const manage = dialog.getByRole('button', { name: 'Manage keywords' });
  try {
    await check.press('Enter');
    await expect(check).toBeDisabled();
    await expect(check).toBeFocused();
    await page.keyboard.press('Enter');
    await manage.focus();
  } finally { release(); }
  await expect(rows).toHaveCount(2);
  await expect(manage).toBeFocused();
  expect(requests).toBe(1);
});
