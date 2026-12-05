import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import test from 'node:test';
import { IrcConnection } from '../server/irc.js';
import { waitFor } from './helpers/async-test-helpers.js';
import { createConnection } from './helpers/irc-race-test-helpers.js';
import { createMockSocket, mockNetConnect } from './helpers/irc-test-socket-helpers.js';

test('a reconnect subscribes to live watchlist updates again when the server advertises the same limit', async () => {
  const connection = createConnection();
  connection.setFriendNicks(['Alice']);
  const writes: string[] = [];
  const restore = mockNetConnect(() => createMockSocket(writes));
  try {
    for (const supportsMonitor of [true, true, false]) {
      writes.length = 0;
      connection.connect();
      connection.lifecycle.socket!.emit('connect');
      connection.consume(':irc.example 001 tester :Welcome\r\n');
      connection.consume(`:irc.example 005 tester CHANTYPES=#${supportsMonitor ? ' MONITOR=60' : ''} :are supported\r\n`);
      await Promise.resolve();
      assert.equal(writes.includes('MONITOR + Alice\r\n'), supportsMonitor);
      assert.equal(writes.includes('ISON Alice\r\n'), !supportsMonitor);
      connection.disconnect();
    }
  } finally {
    restore();
    connection.dispose();
  }
});

test('irc connection uses MONITOR updates for tracked friend presence without logging them', async () => {
  const received: string[] = [];
  const events: Array<{ type: string; [key: string]: unknown }> = [];

  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    let buffer = '';
    let sawNick = false;
    let sawUser = false;

    const flush = () => {
      let index = buffer.indexOf('\n');
      while (index !== -1) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        received.push(line);

        if (line.startsWith('NICK ')) {
          sawNick = true;
        }

        if (line.startsWith('USER ')) {
          sawUser = true;
        }

        if (sawNick && sawUser) {
          socket.write(':irc.example 001 tester :Welcome\r\n');
          socket.write(':irc.example 005 tester CHANTYPES=# MONITOR=100 :are supported by this server\r\n');
          sawNick = false;
          sawUser = false;
        }

        if (line === 'MONITOR + Alice,Bob') {
          socket.write(':irc.example 730 tester :Alice!user@host\r\n');
          socket.write(':irc.example 731 tester :Bob\r\n');
        }

        index = buffer.indexOf('\n');
      }
    };

    socket.on('data', (chunk) => {
      buffer += chunk;
      flush();
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  assert.ok(address && typeof address === 'object');

  const connection = new IrcConnection(
    {
      id: randomUUID(),
      workspaceOpen: false,
      name: 'TestNet',
      host: '127.0.0.1',
      port: address.port,
      tls: false,
      nick: 'tester',
      altNicks: ['tester_', 'tester__'],
      realName: 'Test User',
      hasPassword: false,
      favorite: false,
      autoJoin: [],
    },
    {
      onEvent: (event) => {
        events.push(event);
      },
    }
  );

  connection.setFriendNicks(['Alice', 'Bob']);
  connection.connect();

  await waitFor(() => received.includes('MONITOR + Alice,Bob'));
  await waitFor(
    () =>
      events.some(
        (event) =>
          event.type === 'friend-presence'
          && JSON.stringify(event.presences) === JSON.stringify({
            Alice: 'online',
            Bob: 'offline',
          })
      )
  );
  assert.equal(received.some((line) => line.startsWith('ISON ')), false);
  const observations = events.filter((event) => event.type === 'friend-observation' && event.transport === 'monitor');
  assert.deepEqual(observations.map((event) => event.presences), [
    { Alice: 'online' },
    { Bob: 'offline' },
  ]);
  connection.consume(':irc.example 730 tester :Alice!user@host\r\n');
  assert.equal(events.filter((event) => event.type === 'friend-observation' && event.transport === 'monitor').length, 3);

  assert.equal(
    events.some(
      (event) =>
        event.type === 'status'
        && (event.message === '* Alice!user@host' || event.message === '* Bob')
    ),
    false,
  );

  connection.disconnect();
  server.close();
});

