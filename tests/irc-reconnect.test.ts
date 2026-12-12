import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { IrcConnection } from '../server/irc.js';
import type { RuntimeEvent } from '../server/irc-types.js';
import { createMockSocket, mockNetConnect, type MockIrcSocket } from './helpers/irc-test-socket-helpers.js';
import { createNetworkInput } from './helpers/runtime-test-common.js';

const start = 200_000;
const setup = (t: TestContext) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  const calls: number[] = [];
  const writes: string[] = [];
  const statuses: string[] = [];
  const states: Extract<RuntimeEvent, { type: 'state' }>[] = [];
  let active: MockIrcSocket;
  const restore = mockNetConnect(() => {
    calls.push((Date.now() - start) / 1000);
    active = createMockSocket(writes);
    return active;
  });
  const connection = new IrcConnection(
    { ...createNetworkInput(), id: 'net', hasPassword: false, workspaceOpen: true },
    { onEvent(event) {
      if (event.type === 'state') states.push(event);
      if (event.type === 'status') statuses.push(event.message);
    } },
    { heartbeatIdleMs: 120_000, heartbeatTimeoutMs: 30_000 },
  );
  t.after(() => {
    connection.dispose();
    restore();
  });
  const register = () => {
    active.emit('connect');
    active.emit('data', ':irc.example.test 001 tester :Connected\r\n');
  };
  return { connection, calls, writes, states, statuses, register, socket: () => active, tick: (ms: number) => t.mock.timers.tick(ms) };
};

test('a five-minute outage recovers unattended and registration resets the backoff', t => {
  const { connection, register, calls, socket, states, tick } = setup(t);
  connection.connect();
  register();
  socket().destroy();
  assert.equal(connection.state.reconnectAt, start + 3000);
  assert.equal(states.at(-1)?.reconnectAt, connection.state.reconnectAt);
  for (let second = 1; second <= 333; second++) {
    const count = calls.length;
    tick(1000);
    if (calls.length > count) {
      assert.equal(connection.state.reconnectAt, undefined);
      if (second <= 300) socket().destroy();
      else register();
    }
  }
  assert.deepEqual(calls, [0, 3, 9, 21, 45, 93, 153, 213, 273, 333]);
  assert.equal(connection.state.phase, 'connected');
  assert.equal(states.at(-1)?.reconnectAt, undefined);
  socket().destroy();
  assert.equal(connection.state.reconnectAt, Date.now() + 3000);
});

test('a day without connectivity never exhausts retries or increases the wait past one minute', t => {
  const { connection, calls, socket, statuses, tick } = setup(t);
  connection.connect();
  for (let i = 0; i < 1445; i++) {
    socket().emit('error', new Error('Network unreachable'));
    socket().destroy();
    const wait = connection.state.reconnectAt! - Date.now();
    if (i >= 5) assert.equal(wait, 60_000);
    tick(wait);
    assert.equal(calls.length, i + 2);
  }
  assert.ok(Date.now() - start > 86_400_000);
  assert.equal(statuses.filter(message => message.includes('Network unreachable')).length, 1);
  assert.ok(statuses.length < 10);
  socket().emit('error', new Error('Connection refused'));
  assert.match(statuses.at(-1)!, /Connection refused/);
});

test('manual retry cancels the previous timer and starts a fresh backoff', t => {
  const { connection, calls, socket, tick } = setup(t);
  connection.connect();
  socket().destroy();
  tick(3000);
  socket().destroy();
  tick(1000);
  connection.connect();
  assert.equal(connection.state.reconnectAt, undefined);
  socket().destroy();
  assert.equal(connection.state.reconnectAt, Date.now() + 3000);
  tick(3000);
  socket().destroy();
  tick(2000);
  assert.deepEqual(calls, [0, 3, 4, 7]);
  assert.equal(connection.state.reconnectAt, start + 13_000);
});

test('network return accelerates a pending retry once, including when a login is already in progress', t => {
  const { connection, socket, calls, tick } = setup(t);
  connection.networkAvailable();
  assert.equal(calls.length, 0);
  connection.connect();
  socket().destroy();
  tick(1000);
  connection.networkAvailable();
  const next = socket();
  connection.networkAvailable();
  assert.equal(connection.state.phase, 'connecting');
  assert.equal(connection.state.reconnectAt, undefined);
  tick(2000);
  assert.deepEqual(calls, [0, 1]);
  next.destroy();
  assert.equal(connection.state.reconnectAt, Date.now() + 6000);
});

test('stopping a retry clears the published deadline and prevents timer, wake and late socket events', t => {
  const { connection, socket, calls, states, tick } = setup(t);
  connection.connect();
  const old = socket();
  old.destroy();
  assert.ok(states.at(-1)?.reconnectAt);
  connection.disconnect();
  assert.equal(states.at(-1)?.phase, 'offline');
  assert.equal(states.at(-1)?.reconnectAt, undefined);
  assert.equal(connection.state.reconnectAt, undefined);
  old.emit('close');
  connection.networkAvailable();
  tick(60_000);
  assert.equal(calls.length, 1);
  connection.connect();
  connection.disconnect();
  connection.networkAvailable();
  tick(60_000);
  assert.equal(calls.length, 2);
  assert.equal(connection.lifecycle.reconnectTimer, null);
});

test('waking probes the existing session only once and keeps a responsive socket alive', t => {
  const { connection, register, socket, calls, writes, tick } = setup(t);
  connection.connect();
  register();
  connection.networkAvailable();
  connection.networkAvailable();
  assert.equal(writes.filter(line => line.startsWith('PING ')).length, 1);
  tick(5000);
  socket().emit('data', ':irc.example.test PONG :alive\r\n');
  tick(119_999);
  assert.equal(connection.state.phase, 'connected');
  assert.equal(calls.length, 1);
  assert.equal(writes.filter(line => line.startsWith('PING ')).length, 1);
  tick(1);
  assert.equal(writes.filter(line => line.startsWith('PING ')).length, 2);
});

test('waking detects a silently dead socket, reconnects and ignores events from the stale socket', t => {
  const { connection, register, socket, calls, tick } = setup(t);
  connection.connect();
  register();
  const stale = socket();
  connection.networkAvailable();
  tick(10_000);
  assert.equal(stale.destroyed, true);
  assert.equal(connection.state.reconnectAt, Date.now() + 3000);
  tick(3000);
  register();
  stale.emit('close');
  stale.emit('data', ':irc.example.test 464 tester :Password incorrect\r\n');
  assert.deepEqual(calls, [0, 13]);
  assert.equal(connection.state.phase, 'connected');
  assert.equal(connection.lifecycle.reconnectBlocked, false);
});

test('registration rejections need a manual reconnect, transient failures still retry', t => {
  const { connection, socket, calls, tick } = setup(t);
  for (const code of ['432', '463', '464', '465', '904', '905']) {
    connection.connect();
    socket().emit('connect');
    socket().emit('data', ':irc.example.test ' + code + ' tester :Login denied\r\n');
    socket().destroy();
    assert.equal(connection.state.reconnectAt, undefined, code);
    const count = calls.length;
    connection.networkAvailable();
    tick(60_000);
    assert.equal(calls.length, count, code);
  }
  connection.connect();
  socket().emit('error', new Error('Connection reset'));
  socket().destroy();
  assert.equal(connection.state.reconnectAt, Date.now() + 3000);
});

test('a server that accepts registration after SASL fallback still recovers from a later outage', t => {
  const { connection, socket } = setup(t);
  connection.connect();
  socket().emit('connect');
  socket().emit('data', ':irc.example.test 904 tester :SASL failed\r\n:irc.example.test 001 tester :Welcome\r\n');
  assert.equal(connection.state.phase, 'connected');
  socket().destroy();
  assert.equal(connection.state.reconnectAt, Date.now() + 3000);
});
