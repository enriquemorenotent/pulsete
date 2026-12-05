import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRuntime } from '../server/runtime.js';
import { Storage } from '../server/storage.js';
import { createNetworkInput,waitFor } from './helpers/runtime-test-common.js';
import {
  createPresenceServer,
  createRegisteredServer,
} from './helpers/runtime-test-handshake-servers.js';

test('runtime clears cached friend presence when a network disconnects', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pulsete-runtime-'));
  const storage = new Storage(join(dir, 'db.sqlite'));
  const runtime = createRuntime(storage);
  const received: string[] = [];
  const server = await createPresenceServer(received, { Alice: 'online' });
  const network = storage.networks.upsert(createNetworkInput({
    host: '127.0.0.1',
    port: server.port,
    nick: 'tester',
    altNicks: ['tester_', 'tester__'],
    realName: 'Tester Example',
  }));
  const friend = runtime.friends.upsertFriend('Alice').friend;

  try {
    runtime.sessions.connect(network.id);
    await waitFor(() => received.some((line) => line === 'ISON Alice'));
    await waitFor(() => runtime.gateway.snapshot().friendPresence[friend.id] === 'online');

    assert.equal(typeof runtime.gateway.snapshot().friendOnlineSince?.[friend.id], 'number');
    runtime.sessions.disconnect(network.id);
    await waitFor(() => runtime.gateway.snapshot().friendPresence[friend.id] === 'offline');

    assert.equal(runtime.gateway.snapshot().friendOnlineSince?.[friend.id], undefined);
    assert.equal(runtime.gateway.snapshot().friendPresence[friend.id], 'offline');
  } finally {
    runtime.sessions.disconnect(network.id);
    server.closeConnections();
    await new Promise<void>((resolve, reject) => server.server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('runtime clears cached friend presence when a watched peer quits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pulsete-runtime-'));
  const storage = new Storage(join(dir, 'db.sqlite'));
  const runtime = createRuntime(storage);
  const received: string[] = [];
  const server = await createPresenceServer(received, { Alice: 'online' });
  const network = storage.networks.upsert(createNetworkInput({
    host: '127.0.0.1',
    port: server.port,
    nick: 'tester',
    altNicks: ['tester_', 'tester__'],
    realName: 'Tester Example',
  }));
  storage.conversations.upsertChannel({ networkId: network.id, name: '#help' });
  const friend = runtime.friends.upsertFriend('Alice').friend;

  try {
    runtime.sessions.connect(network.id);
    await waitFor(() => received.some((line) => line === 'ISON Alice'));
    await waitFor(() => runtime.gateway.snapshot().friendPresence[friend.id] === 'online');

    const connection = runtime.connections.get(network.id);
    assert.ok(connection);
    connection.consume(':tester!user@host JOIN #help\r\n');
    connection.consume(':Alice!user@host JOIN #help\r\n');
    connection.consume(':Alice!user@host QUIT :bye\r\n');

    await waitFor(() => runtime.gateway.snapshot().friendPresence[friend.id] === 'offline');
    assert.equal(runtime.gateway.snapshot().friendOnlineSince?.[friend.id], undefined);
    assert.equal(runtime.gateway.snapshot().friendPresence[friend.id], 'offline');

    connection.refreshFriendPresence();
    await waitFor(() => runtime.gateway.snapshot().friendPresence[friend.id] === 'online');
  } finally {
    runtime.sessions.disconnect(network.id);
    server.closeConnections();
    await new Promise<void>((resolve, reject) => server.server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('a missing nick goes offline immediately and stays offline through an older poll', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pulsete-runtime-'));
  const storage = new Storage(join(dir, 'db.sqlite'));
  const runtime = createRuntime(storage);
  const received: string[] = [];
  const server = await createRegisteredServer(received);
  const network = storage.networks.upsert(createNetworkInput({ host: '127.0.0.1', port: server.port }));
  const friend = runtime.friends.upsertFriend('Alice').friend;
  const other = runtime.friends.upsertFriend('Bob').friend;
  const query = storage.conversations.upsertQuery(network.id, 'alice');
  try {
    runtime.sessions.connect(network.id);
    await waitFor(() => received.some(line => line.startsWith('ISON ')));
    const connection = runtime.connections.get(network.id)!;
    connection.consume(':irc.example 303 tester :ALICE Bob\r\n');
    assert.equal(runtime.gateway.snapshot().friendPresence[friend.id], 'online');

    connection.refreshFriendPresence();
    connection.consume(':irc.example 404 tester Alice :Cannot send to user\r\n');
    assert.equal(runtime.gateway.snapshot().friendPresence[friend.id], 'online');
    connection.consume(':irc.example 401 tester aLICE :No such nick\r\n');
    const rejected = runtime.gateway.snapshot();
    assert.equal(rejected.friendPresence[friend.id], 'offline');
    assert.equal(rejected.queryPresence[query.id], 'offline');
    assert.equal(rejected.friendOnlineSince?.[friend.id], undefined);
    assert.equal(rejected.friendPresence[other.id], 'online');

    connection.consume(':irc.example 303 tester :Alice Bob\r\n');
    assert.equal(runtime.gateway.snapshot().friendPresence[friend.id], 'offline');
    connection.refreshFriendPresence();
    connection.consume(':irc.example 303 tester :Alice Bob\r\n');
    assert.equal(runtime.gateway.snapshot().friendPresence[friend.id], 'online');
  } finally {
    runtime.gateway.close();
    server.closeConnections();
    await new Promise<void>(resolve => server.server.close(() => resolve()));
    storage.close();
  }
});
