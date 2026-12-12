import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { ServerMessage } from '../shared/protocol-messages.js';
import { createRuntime } from '../server/runtime.js';
import { batch, historyIrcServer, replay, stamp } from './helpers/history-irc-server.js';
import { createNetworkInput, waitFor } from './helpers/runtime-test-common.js';
import { makeStorageFile, Storage } from './helpers/storage-test-helpers.js';
import { createWebSocketTestDouble } from './helpers/websocket-test-doubles.js';

const endTargets = ['@draft/chathistory-end :irc.example BATCH +targets draft/chathistory-targets', ':irc.example BATCH -targets'];

test('a restart recovers missed pages, mentions and new private conversations without alerts or duplicates', async t => {
  const file = makeStorageFile();
  const prior = replay(95, 'previous', 'alice', '#chat', 'tester: before you joined');
  const server = await historyIrcServer((line, send, session) => {
    if (line.startsWith('CHATHISTORY TARGETS ')) {
      send(endTargets[0]!, '@batch=targets :irc.example CHATHISTORY TARGETS carol ' + stamp(148),
        '@batch=targets :irc.example CHATHISTORY TARGETS #unjoined ' + stamp(162), endTargets[1]!);
    } else if (line === 'CHATHISTORY LATEST #chat * 3') {
      if (session === 1) send(...batch('#chat', prior));
      else send(':irc.example BATCH +log chathistory #chat',
        replay(135, 'three', 'mark', '#chat', 'ordinary'),
        replay(144, 'muted', 'muted', '#chat', 'tester: hidden'),
        replay(170, 'five', 'kate', '#chat', 'Review the patch.'), ':irc.example BATCH -log');
    } else if (line === 'CHATHISTORY BEFORE #chat msgid=three 3') {
      send(...batch('#chat', prior, replay(106, 'one', 'alice', '#chat', 'tester: are you there?'),
        replay(128, 'two', 'tester', '#chat', 'my own patch')));
    } else if (line === 'CHATHISTORY LATEST carol * 3') {
      send(...batch('carol', replay(145, 'self', 'tester', 'carol', 'my own message'),
        replay(148, 'pm', 'carol', 'tester', 'Hello again')));
    }
  });
  t.after(() => server.close());
  let storage = new Storage(file);
  let runtime = createRuntime(storage);
  t.after(() => { runtime.gateway.close(); storage.close(); });
  const network = storage.networks.upsert(createNetworkInput({ host: '127.0.0.1', port: server.port, workspaceOpen: true, autoJoin: ['#chat'] }));
  const networkId = network.id;
  const state = () => runtime.gateway.snapshot().networkStates[networkId];
  const id = (value: string) => 'ircv3:' + networkId + ':' + value;
  storage.preferences.update({ inboxKeywords: ['patch'] });
  storage.mutedNicks.upsert({ networkId, nick: 'muted' });

  runtime.sessions.connect(networkId);
  await waitFor(() => Boolean(storage.conversations.getMessageById(id('previous'))));
  assert.equal(storage.conversations.countInboxUnread(), 0);
  assert.equal(server.received.some(line => line.includes('CHATHISTORY TARGETS')), false);
  runtime.gateway.close();
  storage.close();

  storage = new Storage(file);
  runtime = createRuntime(storage);
  const chat = storage.conversations;
  assert.equal(chat.historyPlan(networkId).position?.through, Date.parse(stamp(100)));
  const events: ServerMessage[] = [];
  runtime.gateway.attachSocket(createWebSocketTestDouble(Object.assign(new EventEmitter(), {
    readyState: 1, send(payload: string) { events.push(JSON.parse(payload)); }, close() {},
  })));
  runtime.sessions.connect(networkId);
  await waitFor(() => state()?.historyRecovery === 'recovering');
  await waitFor(() => state()?.phase === 'connected' && state()?.historyRecovery !== 'recovering', 7000);
  assert.equal(state()?.historyRecovery, undefined, JSON.stringify(server.received));
  assert.equal(server.received.filter(line => line.includes('BEFORE #chat')).length, 1);
  assert.equal(server.received.some(line => line.includes('LATEST #unjoined')), false);
  assert.equal(events.some(event => event.type === 'message.append' && event.arrival), false);
  assert.equal(events.filter(event => event.type === 'message.append' && event.message.delivery === 'server-history').length, 7);
  const inbox = () => chat.listInbox({ filter: 'all', limit: 40 });
  assert.equal(runtime.gateway.snapshot().inboxUnread, 3);
  assert.deepEqual(inbox().items.map(item => item.message.id), ['five', 'pm', 'one'].map(id));
  assert.equal(inbox().items[0]?.keyword, 'patch');
  assert.equal(inbox().items[1]?.direct, true);
  assert.equal(inbox().items[2]?.mention, true);
  assert.equal(chat.getBufferByTarget(networkId, '#chat')?.unread, 3);
  const carol = chat.getBufferByTarget(networkId, 'carol')!;
  assert.equal(carol.unread, 1);
  assert.equal(chat.getMessageById(id('self'))?.self, true);
  chat.markMessageRead(carol.id, id('pm'));
  runtime.sessions.disconnect(networkId);
  runtime.sessions.connect(networkId);
  await waitFor(() => state()?.historyRecovery === 'recovering');
  await waitFor(() => state()?.historyRecovery !== 'recovering', 7000);
  assert.deepEqual(inbox().items.map(item => item.message.id), ['five', 'one'].map(id));
  assert.equal(chat.listAllMessages(networkId, 'carol').length, 2);
  assert.equal(chat.getBufferByTarget(networkId, '#chat')?.unread, 3);
});

test('unsupported networks flag the gap and send no history commands', async t => {
  const server = await historyIrcServer(() => {}, { support: false });
  t.after(() => server.close());
  const storage = new Storage(makeStorageFile());
  const runtime = createRuntime(storage);
  t.after(() => { runtime.gateway.close(); storage.close(); });
  const network = storage.networks.upsert(createNetworkInput({ host: '127.0.0.1', port: server.port, workspaceOpen: true }));
  storage.conversations.checkpointHistory(network.id, { through: Date.parse(stamp(10)), nick: 'tester' });
  runtime.sessions.connect(network.id);
  await waitFor(() => runtime.gateway.snapshot().networkStates[network.id]?.phase === 'connected');
  assert.equal(runtime.gateway.snapshot().networkStates[network.id]?.historyRecovery, 'unsupported');
  assert.equal(server.received.some(line => line.startsWith('CHATHISTORY')), false);
});

test('a failed discovery still checks known peers and suppresses duplicate live and historical deliveries', async t => {
  const server = await historyIrcServer((line, send) => {
    if (line.startsWith('CHATHISTORY TARGETS ')) {
      send(':irc.example FAIL CHATHISTORY INVALID_PARAMS TARGETS :Not available');
    }
    if (line === 'CHATHISTORY LATEST alice * 3') {
      send('@time=' + stamp(99) + ';msgid=live :alice!user@alice.example PRIVMSG tester :Latest',
        ...batch('alice', replay(80, 'earlier', 'alice', 'tester', 'From yesterday'),
          replay(99, 'live', 'alice', 'tester', 'Latest')),
        '@time=' + stamp(80) + ';msgid=earlier :alice!user@alice.example PRIVMSG tester :From yesterday');
    }
  });
  t.after(() => server.close());
  const storage = new Storage(makeStorageFile());
  const runtime = createRuntime(storage);
  t.after(() => { runtime.gateway.close(); storage.close(); });
  const network = storage.networks.upsert(createNetworkInput({ host: '127.0.0.1', port: server.port, workspaceOpen: true }));
  const chat = storage.conversations;
  chat.upsertQuery(network.id, 'alice');
  chat.checkpointHistory(network.id, { through: Date.parse(stamp(10)), nick: 'tester' });
  runtime.sessions.connect(network.id);
  await waitFor(() => runtime.gateway.snapshot().networkStates[network.id]?.historyRecovery === 'partial');
  assert.deepEqual(chat.listInbox({ filter: 'all', limit: 20 }).items.map(item => item.message.body), ['Latest', 'From yesterday']);
  assert.equal(chat.listAllMessages(network.id, 'alice').length, 2);
  assert.equal(chat.historyPlan(network.id).position?.through, Date.parse(stamp(10)));
});

test('a bouncer replay without IDs can overlap live traffic in either order', async t => {
  const live = (at: number, body: string) => '@time=' + stamp(at) + ' :amy!user@amy.example PRIVMSG tester :' + body;
  const server = await historyIrcServer((request, send) => {
    if (request.startsWith('CHATHISTORY TARGETS ')) send(...endTargets);
    if (request.includes('LATEST amy')) {
      send(live(80, 'one'), ...batch('amy', replay(80, '', 'amy', 'tester', 'one'),
        replay(88, '', 'amy', 'tester', 'two')), live(80, 'one'), live(88, 'two'), live(89, 'two'));
    }
  });
  t.after(() => server.close());
  const storage = new Storage(makeStorageFile());
  const runtime = createRuntime(storage);
  t.after(() => { runtime.gateway.close(); storage.close(); });
  const { id } = storage.networks.upsert(createNetworkInput({ host: '127.0.0.1', port: server.port, workspaceOpen: true }));
  const chat = storage.conversations;
  chat.upsertQuery(id, 'amy');
  chat.checkpointHistory(id, { through: Date.parse(stamp(10)), nick: 'tester' });
  runtime.sessions.connect(id);
  await waitFor(() => chat.listAllMessages(id, 'amy').some(message => message.ts === Date.parse(stamp(89))));
  assert.deepEqual(chat.listAllMessages(id, 'amy').map(message => message.body), ['one', 'one', 'two', 'two']);
  assert.equal(chat.countInboxUnread(), 4);
});
