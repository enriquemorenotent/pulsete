import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { handleIrcLine } from '../server/irc-handle-line.js';
import { IrcConnection } from '../server/irc.js';
import { attachMockSocket, createMockSocket, mockNetConnect } from './helpers/irc-race-test-helpers.js';

test('reconnect timers are unrefd and cleared on manual disconnect', () => {
  const socket = createMockSocket([]);
  const restoreConnect = mockNetConnect(socket);

  const connection = new IrcConnection(
    {
      id: randomUUID(),
      workspaceOpen: false,
      name: 'RetryNet',
      host: 'retry.example.test',
      port: 6667,
      tls: false,
      nick: 'tester',
      altNicks: ['tester_', 'tester__'],
      realName: 'Test User',
      hasPassword: false,
      favorite: false,
      autoJoin: [],
    },
    { onEvent() {} }
  );

  try {
    connection.connect();
    socket.emit('close');

    assert.notEqual(connection.lifecycle.reconnectTimer, null);
    assert.equal(connection.lifecycle.reconnectTimer?.hasRef?.(), false);

    connection.disconnect();

    assert.equal(connection.lifecycle.reconnectTimer, null);
  } finally {
    restoreConnect();
  }
});

test('nick fallback uses the updated profile nick after reconnecting', () => {
  const writes: string[] = [];
  const connection = new IrcConnection(
    {
      id: randomUUID(),
      workspaceOpen: false,
      name: 'TestNet',
      host: '127.0.0.1',
      port: 6667,
      tls: false,
      nick: 'oldnick',
      altNicks: ['oldnick_', 'oldnick__'],
      realName: 'Test User',
      hasPassword: false,
      favorite: false,
      autoJoin: [],
    },
    { onEvent() {} }
  );

  connection.lifecycle.connected = true;
  attachMockSocket(connection, createMockSocket(writes));
  connection.updateProfile({ ...connection.profile, nick: 'newnick', altNicks: ['newnick_', 'newnick__'] });
  connection.disconnect();
  attachMockSocket(connection, createMockSocket(writes));

  handleIrcLine(connection, ':irc.example 433 * newnick :Nickname is already in use');

  assert.equal(connection.lifecycle.currentNick, 'newnick_');
  assert.ok(writes.includes('NICK newnick_\r\n'));
});

test('nick conflicts use configured alternate nicknames before suffix fallback', () => {
  const writes: string[] = [];
  const socket = createMockSocket(writes);
  const notices: string[] = [];
  const connection = new IrcConnection(
    {
      id: randomUUID(),
      workspaceOpen: false,
      name: 'TestNet',
      host: '127.0.0.1',
      port: 6667,
      tls: false,
      nick: 'primary',
      altNicks: ['secondary', 'tertiary'],
      realName: 'Test User',
      hasPassword: false,
      favorite: false,
      autoJoin: [],
    },
    {
      onEvent: (event) => {
        if (event.type === 'status' && event.kind === 'notice') {
          notices.push(event.message);
        }
      },
    }
  );

  attachMockSocket(connection, socket);
  handleIrcLine(connection, ':irc.example 433 * primary :Nickname is already in use');
  handleIrcLine(connection, ':irc.example 433 * secondary :Nickname is already in use');
  handleIrcLine(connection, ':irc.example 433 * tertiary :Nickname is already in use');

  assert.deepEqual(writes, [
    'NICK secondary\r\n',
    'NICK tertiary\r\n',
    'NICK tertiary_\r\n',
  ]);
  assert.deepEqual(notices, [
    'primary is already in use. Retrying with secondary...',
    'secondary is already in use. Retrying with tertiary...',
    'tertiary is already in use. Retrying with tertiary_...',
  ]);
  assert.equal(connection.lifecycle.currentNick, 'tertiary_');
});
