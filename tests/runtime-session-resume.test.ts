import assert from 'node:assert/strict';
import test from 'node:test';
import { backupPassword } from './helpers/backup-fixtures.js';
import { createRuntime } from '../server/runtime.js';
import { RuntimeHost } from '../server/runtime-host.js';
import { startPulseteServer } from '../server/server-app.js';
import { batch, historyIrcServer, replay } from './helpers/history-irc-server.js';
import { createNetworkInput, waitFor } from './helpers/runtime-test-common.js';
import { createHandshakeServer } from './helpers/runtime-test-handshake-servers.js';
import { makeStorageFile, Storage } from './helpers/storage-test-helpers.js';
import { createWebSocketTestDouble } from './helpers/websocket-test-doubles.js';

const profile = (name: string, port: number) => createNetworkInput({
  name, host: '127.0.0.1', port, workspaceOpen: true,
});

test('startup rejoins active networks and catches up once, leaving disconnected favorites offline', async () => {
  const active = await historyIrcServer((request, send, visit) => {
    if (request.startsWith('CHATHISTORY TARGETS ')) {
      send('@draft/chathistory-end :irc.example BATCH +t draft/chathistory-targets', ':irc.example BATCH -t');
    } else if (request.includes('LATEST #chat')) {
      const before = replay(83, 'prior', 'Bob', '#chat', 'Before closing');
      const missed = replay(150, 'missed', 'Eve', '#chat', 'tester: while you were away');
      send(...batch('#chat', ...(visit === 1 ? [before] : [before, missed])));
    }
  });
  const other = await historyIrcServer(() => {}, { support: false });
  const databasePath = makeStorageFile();
  const storage = new Storage(databasePath);
  const runtime = createRuntime(storage);
  try {
    const a = storage.networks.upsert(profile('Active', active.port));
    const b = storage.networks.upsert({ ...profile('Favorite', other.port), favorite: true, autoJoin: ['#help'] });
    storage.networks.upsert(profile('Never connected', other.port));
    storage.conversations.upsertChannel({ id: 'chat', networkId: a.id, name: '#chat', topic: '', users: [] });
    runtime.http.networks.connect(a.id);
    runtime.http.networks.connect(b.id);
    await waitFor(() => Boolean(storage.conversations.getMessageById(`ircv3:${a.id}:prior`)));
    await waitFor(() => runtime.connections.get(b.id)?.state.phase === 'connected');
    assert.deepEqual(storage.session.networkIds(), []);

    // Opting in while already online captures the current connections.
    runtime.preferences.update({ resumeSession: true });
    assert.deepEqual(new Set(storage.session.networkIds()), new Set([a.id, b.id]));
    runtime.sessions.rememberSelection('chat');
    runtime.http.networks.disconnect(b.id);
    runtime.gateway.close();
    assert.deepEqual(storage.session.networkIds(), [a.id]);
    storage.close();

    // The production server starts the session without a renderer or a click.
    const app = await startPulseteServer({ databasePath, port: 0 });
    const reader = new Storage(databasePath);
    try {
      await waitFor(() => Boolean(reader.conversations.getMessageById(`ircv3:${a.id}:missed`)));
      app.networkAvailable();
      assert.equal(reader.session.selectedBufferId(), 'chat');
      assert.equal(reader.conversations.countInboxUnread(), 1);
      assert.equal(active.visits, 2);
      assert.equal(other.visits, 1);
      assert.equal(active.received.filter(line => line === 'JOIN #chat').length, 2);
      const messages = reader.conversations.listAllMessagesForBuffer('chat');
      assert.equal(messages.filter(message => message.body === 'Before closing').length, 1);
      assert.equal(messages.filter(message => message.body === 'tester: while you were away').length, 1);
    } finally {
      reader.close();
      await app.close();
    }
  } finally {
    runtime.gateway.close();
    storage.close();
    await active.close();
    await other.close();
  }
});

test('an interrupted retry survives shutdown, but Stop and raw QUIT clear the next startup', async () => {
  const server = await historyIrcServer(() => {}, { support: false });
  const databasePath = makeStorageFile();
  const first = new RuntimeHost(databasePath);
  try {
    const { id } = first.currentStorage().networks.upsert(profile('Retry', server.port));
    first.http.preferences.update({ resumeSession: true });
    first.http.networks.connect(id);
    await waitFor(() => first.ws.snapshot().networkStates[id]?.phase === 'connected');
    server.drop();
    await waitFor(() => first.ws.snapshot().networkStates[id]?.reconnectAt !== undefined);
    first.close();
    const next = new RuntimeHost(databasePath);
    try {
      assert.equal(next.ws.snapshot().networkStates[id]?.phase, 'offline');
      next.resumeOnStartup();
      await waitFor(() => next.ws.snapshot().networkStates[id]?.phase === 'connected');
      assert.equal(server.visits, 2);
      server.drop();
      await waitFor(() => next.ws.snapshot().networkStates[id]?.reconnectAt !== undefined);
      next.http.networks.disconnect(id);
      assert.deepEqual(next.currentStorage().session.networkIds(), []);
      next.http.networks.connect(id);
      await waitFor(() => next.ws.snapshot().networkStates[id]?.phase === 'connected');
      assert.deepEqual(next.currentStorage().session.networkIds(), [id]);
      next.ws.handleMessage(createWebSocketTestDouble({}), {
        type: 'raw.send', networkId: id, raw: 'QUIT :Leaving',
      });
      assert.deepEqual(next.currentStorage().session.networkIds(), []);
    } finally { next.close(); }
  } finally {
    first.close();
    await server.close();
  }
});

test('a rejected login and a broken profile do not interrupt other sessions or retry on restart', async () => {
  const server = await historyIrcServer(() => {}, { support: false });
  const handshake = await createHandshakeServer([]);
  const storage = new Storage(makeStorageFile());
  const broken = storage.networks.upsert(profile('Broken', 70000));
  const rejected = storage.networks.upsert(profile('Rejected', handshake.port));
  const valid = storage.networks.upsert(profile('Valid', server.port));
  storage.preferences.update({ resumeSession: true });
  for (const { id } of [broken, rejected, valid]) storage.session.setActive(id, true);
  const runtime = createRuntime(storage);
  try {
    runtime.sessions.resumeOnStartup();
    await waitFor(() => handshake.hasConnections() && runtime.connections.get(valid.id)?.state.phase === 'connected');
    const connection = runtime.connections.get(rejected.id)!;
    connection.consume(':irc.example 464 tester :Password incorrect\r\n');
    assert.deepEqual(storage.session.networkIds(), [valid.id]);
    handshake.closeConnections();
    await waitFor(() => connection.state.phase === 'offline');
    assert.equal(connection.state.reconnectAt, undefined);
    assert.deepEqual(storage.session.networkIds(), [valid.id]);
    assert.ok(storage.conversations.listAllMessages(broken.id, 'server')
      .some(message => message.body.includes('Could not reconnect on startup')));
  } finally {
    runtime.gateway.close();
    storage.close();
    handshake.closeConnections();
    await new Promise<void>(resolve => handshake.server.close(() => resolve()));
    await server.close();
  }
});

test('only an open chat can be remembered, independently of whether it is connected', () => {
  const storage = new Storage(makeStorageFile());
  const runtime = createRuntime(storage);
  try {
    const { id } = storage.networks.upsert(profile('Local', 6667));
    const chat = storage.conversations.upsertQuery(id, 'Bob');
    runtime.sessions.rememberSelection(chat.id);
    assert.equal(storage.session.selectedBufferId(), undefined);
    runtime.preferences.update({ resumeSession: true });
    runtime.sessions.rememberSelection(chat.id);
    runtime.sessions.rememberSelection('missing');
    assert.equal(runtime.ws.snapshot().resumeBufferId, chat.id);
    assert.deepEqual(storage.session.networkIds(), []);
    storage.session.setActive(id, true);
    runtime.http.networks.disconnect(id);
    assert.deepEqual(storage.session.networkIds(), []);
    runtime.conversations.closeBuffer(chat.id);
    runtime.sessions.rememberSelection(chat.id);
    assert.equal(runtime.ws.snapshot().resumeBufferId, undefined);

    const server = storage.conversations.getServerBuffer(id)!;
    runtime.sessions.rememberSelection(server.id);
    storage.session.setActive(id, true);
    runtime.networks.closeConnection(id);
    runtime.sessions.rememberSelection(server.id);
    storage.networks.setWorkspaceOpen(id, true);
    assert.deepEqual(storage.session.networkIds(), []);
    assert.equal(runtime.ws.snapshot().resumeBufferId, undefined);
    storage.session.setActive(id, true);
    runtime.sessions.rememberSelection(server.id);
    runtime.networks.deleteNetwork(id);
    assert.deepEqual(storage.session.networkIds(), []);
    assert.equal(storage.session.selectedBufferId(), undefined);
  } finally {
    runtime.gateway.close();
    storage.close();
  }
});

test('turning resume off forgets saved state without disconnecting the current network', async t => {
  const server = await historyIrcServer(() => {}, { support: false });
  const storage = new Storage(makeStorageFile());
  const runtime = createRuntime(storage);
  try {
    const { id } = storage.networks.upsert(profile('Local', server.port));
    runtime.preferences.update({ resumeSession: true });
    runtime.http.networks.connect(id);
    runtime.sessions.rememberSelection(storage.conversations.getServerBuffer(id)!.id);
    await waitFor(() => storage.session.networkIds().length === 1);
    const failed = t.mock.method(storage.session, 'clear', () => { throw new Error('Write failed'); });
    assert.throws(() => runtime.preferences.update({ resumeSession: false }), /Write failed/);
    failed.mock.restore();
    assert.equal(storage.preferences.get().resumeSession, true);
    assert.deepEqual(storage.session.networkIds(), [id]);
    runtime.preferences.update({ resumeSession: false });
    assert.equal(runtime.connections.get(id)?.state.phase, 'connected');
    assert.deepEqual(storage.session.networkIds(), []);
    assert.equal(storage.session.selectedBufferId(), undefined);
    runtime.gateway.close();
    assert.deepEqual(storage.session.networkIds(), []);
  } finally {
    runtime.gateway.close();
    storage.close();
    await server.close();
  }
});

test('validating and importing a backup never schedules its saved connections', async () => {
  const server = await historyIrcServer(() => {}, { support: false });
  const host = new RuntimeHost(makeStorageFile());
  try {
    const storage = host.currentStorage();
    const { id } = storage.networks.upsert(profile('Source', server.port));
    host.http.preferences.update({ resumeSession: true });
    storage.session.setActive(id, true);
    storage.session.selectBuffer(storage.conversations.getServerBuffer(id)!.id);
    const backup = await host.http.backups.export({}, backupPassword);
    assert.deepEqual(storage.session.networkIds(), [id]);
    await host.http.backups.import(backup.content, backupPassword);
    assert.equal(host.ws.snapshot().preferences.resumeSession, true);
    assert.equal(host.ws.snapshot().resumeBufferId, undefined);
    assert.deepEqual(host.currentStorage().session.networkIds(), []);
    host.resumeOnStartup();
    assert.equal(host.ws.snapshot().networkStates[id]?.phase, 'offline');
    assert.equal(server.visits, 0);
  } finally {
    host.close();
    await server.close();
  }
});
