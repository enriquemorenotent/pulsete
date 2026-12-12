import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { IrcConnection } from '../server/irc.js';
import type { HistoryPage, HistoryPosition, HistoryTarget } from '../server/history-recovery.js';
import { stamp, replay, batch } from './helpers/history-irc-server.js';

const since = Date.parse(stamp(5));
const room: HistoryTarget = { kind: 'channel', target: '#room', id: 'ircv3:net:prior', ts: since };
const direct: HistoryTarget = { kind: 'query', target: 'amy', ts: since, id: 'ircv3:net:prior' };
const setup = (t: TestContext, targets: HistoryTarget[], refs = 'msgid,timestamp') => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse(stamp(65)) });
  const commands: string[] = [];
  const pages: HistoryPage[] = [];
  const positions: HistoryPosition[] = [];
  const emitted: string[] = [];
  const connection = new IrcConnection({
    id: 'net', workspaceOpen: true, name: 'Test', host: 'irc.example', port: 6667, tls: false, nick: 'tester',
    altNicks: ['tester_'], realName: 'Test User', hasPassword: false, favorite: false, autoJoin: [],
  }, {
    onEvent(event) { if (event.type === 'message') emitted.push(event.message.body); },
    history: {
      plan: () => ({ position: { through: since, nick: 'oldNick' }, targets }),
      checkpoint: (_, position) => positions.push(position),
      append(page) { pages.push(page); return page.messages; },
    },
  });
  t.after(() => connection.disconnect());
  connection.sendRaw = line => { commands.push(line); return true; };
  connection.lifecycle.capabilities.negotiated.add('batch');
  connection.lifecycle.capabilities.negotiated.add('draft/chathistory');
  connection.lifecycle.serverSupport.update(['tester', 'CHATHISTORY=2', 'MSGREFTYPES=' + refs, 'are supported']);
  connection.setReconnectChannels(targets.filter(target => target.kind === 'channel').map(target => target.target));
  connection.markRegistered('irc.example', 'tester');
  const receive = (...lines: string[]) => connection.consume(lines.join('\r\n') + '\r\n');
  const tick = (ms = 250) => t.mock.timers.tick(ms);
  const discover = (...lines: string[]) => {
    receive(':irc.example 376 tester :End', '@draft/chathistory-end :irc.example BATCH +t draft/chathistory-targets',
      ...lines, ':irc.example BATCH -t');
    tick();
  };
  return { connection, commands, receive, tick, discover, pages, positions, emitted };
};

test('a disconnect in the middle of a page discards it and keeps the previous checkpoint', t => {
  const { connection, pages, positions, discover, receive, commands, tick } = setup(t, [direct]);
  discover();
  assert.equal(commands.at(-1), 'CHATHISTORY LATEST amy * 2');
  receive(':irc.example BATCH +log chathistory amy', replay(30, 'pending', 'amy', 'tester', 'message'));
  connection.disconnect();
  tick(120000);
  assert.equal(connection.state.historyRecovery, 'partial');
  assert.equal(pages.length, 0);
  assert.equal(positions.length, 0);
  assert.equal(commands.length, 2);
});

test('leaving a channel discards a pending page and cancels queued requests for it', t => {
  const { connection, pages, positions, discover, receive, commands, tick } = setup(t, [room, { ...room, target: '#two' }]);
  discover();
  receive(':tester!x@y JOIN #Room', ':tester!x@y JOIN #two');
  assert.equal(commands.at(-1), 'CHATHISTORY LATEST #Room * 2');
  receive(':irc.example BATCH +log chathistory #room', replay(30, 'pending', 'amy', '#room', 'tester: hi'));
  connection.untrackChannel('#TWO');
  receive(':tester!x@y PART #room', replay(31, 'late', 'amy', '#room', 'tester: late'), ':irc.example BATCH -log');
  tick(60000);
  assert.equal(connection.state.historyRecovery, 'partial');
  assert.equal(commands.filter(line => line.includes('LATEST')).length, 1);
  assert.deepEqual(pages, []);
  assert.deepEqual(positions, []);
});

test('a rejected rejoin reports incomplete history promptly', t => {
  const { connection, discover, positions, receive } = setup(t, [room]);
  connection.join('#room');
  discover();
  receive(':irc.example 473 tester #room :Invite only');
  assert.equal(connection.state.historyRecovery, 'partial');
  assert.deepEqual(positions, []);
});

test('missing history replies time out without blocking the next conversation', t => {
  const { connection, positions, pages, receive, tick, commands, discover, emitted } = setup(t, [direct, { ...direct, target: 'zoe' }]);
  discover();
  tick(13000);
  assert.equal(commands.at(-1), 'CHATHISTORY LATEST zoe * 2');
  receive(...batch('amy', replay(30, 'late', 'amy', 'tester', 'late reply')));
  assert.deepEqual(emitted, []);
  receive(...batch('zoe', replay(5, 'prior', 'zoe', 'tester', 'first'), replay(35, 'm', 'zoe', 'tester', 'next')));
  assert.equal(connection.state.historyRecovery, 'partial');
  assert.equal(positions.length, 0);
  assert.deepEqual(pages.map(page => page.messages.map(row => row.body)), [['next']]);
});

test('timestamp pagination works without message IDs and stops when the server repeats a page', t => {
  const { connection, discover, receive, tick, commands, positions } = setup(t, [direct], 'timestamp');
  discover();
  const page = [':irc.example BATCH +log chathistory amy', replay(28, '', 'amy', 'tester', 'hi'),
    replay(29, '', 'amy', 'tester', 'more'), ':irc.example BATCH -log'];
  receive(...page);
  tick();
  assert.equal(commands.at(-1), 'CHATHISTORY BEFORE amy timestamp=' + stamp(28) + ' 2');
  receive(...page);
  tick(60000);
  assert.equal(commands.length, 3);
  assert.equal(positions.length, 0);
  assert.equal(connection.state.historyRecovery, 'partial');
});

test('a server rejecting message references can continue from a timestamp', t => {
  const { connection, discover, receive, tick, commands, pages } = setup(t, [direct]);
  discover();
  receive(':irc.example BATCH +log chathistory amy', replay(30, 'b', 'amy', 'tester', 'later'), ':irc.example BATCH -log');
  tick();
  assert.equal(commands.at(-1), 'CHATHISTORY BEFORE amy msgid=b 2');
  receive(':irc.example FAIL CHATHISTORY INVALID_MSGREFTYPE BEFORE amy :Unsupported reference');
  tick();
  assert.equal(commands.at(-1), 'CHATHISTORY BEFORE amy timestamp=' + stamp(30) + ' 2');
  receive(':irc.example BATCH +log chathistory amy', replay(20, 'a', 'amy', 'tester', 'earlier'), ':irc.example BATCH -log');
  tick();
  assert.equal(commands.at(-1), 'CHATHISTORY BEFORE amy timestamp=' + stamp(20) + ' 2');
  receive(...batch('amy', replay(5, 'prior', 'amy', 'tester', 'old')));
  assert.equal(connection.state.historyRecovery, undefined);
  assert.deepEqual(pages.flatMap(page => page.messages.map(row => row.body)), ['later', 'earlier']);
});

test('multiple pages can straddle the exact time of the last known message', t => {
  const { connection, discover, receive, tick, commands, pages } = setup(t, [direct]);
  discover();
  receive(':irc.example BATCH +log chathistory amy', replay(5, 'b', 'amy', 'tester', 'second'),
    replay(6, 'c', 'amy', 'tester', 'third'), ':irc.example BATCH -log');
  tick();
  assert.equal(commands.at(-1), 'CHATHISTORY BEFORE amy msgid=b 2');
  receive(...batch('amy', replay(5, 'prior', 'amy', 'tester', 'old'), replay(5, 'a', 'amy', 'tester', 'first')));
  assert.equal(connection.state.historyRecovery, undefined);
  assert.deepEqual(pages.flatMap(page => page.messages.map(row => row.body)), ['second', 'third', 'first']);
});

test('target discovery follows older pages and only requests private nicknames', t => {
  const { connection, receive, tick, commands, positions } = setup(t, []);
  receive(':irc.example 376 tester :End');
  assert.ok(commands[0]?.startsWith('CHATHISTORY TARGETS timestamp='));
  receive(':irc.example BATCH +targets draft/chathistory-targets',
    '@batch=targets :irc.example CHATHISTORY TARGETS #other ' + stamp(30),
    ':irc.example BATCH -targets');
  tick();
  assert.ok(commands.at(-1)?.startsWith('CHATHISTORY TARGETS timestamp=' + stamp(30)));
  receive('@draft/chathistory-end :irc.example BATCH +t draft/chathistory-targets',
    '@batch=t :irc.example CHATHISTORY TARGETS NickServ ' + stamp(28),
    '@batch=t :irc.example CHATHISTORY TARGETS bob ' + stamp(25), ':irc.example BATCH -t');
  tick();
  assert.equal(commands.at(-1), 'CHATHISTORY LATEST bob * 2');
  receive(...batch('bob', replay(25, 'pm', 'bob', 'tester', 'hello')));
  assert.equal(commands.length, 3);
  assert.equal(connection.state.historyRecovery, undefined);
  assert.ok(positions.length > 0);
});

test('a new private conversation advertised without any retrievable messages leaves a gap', t => {
  const { connection, discover, receive, positions, commands } = setup(t, []);
  discover('@batch=t :irc.example CHATHISTORY TARGETS bob ' + stamp(25));
  assert.equal(commands.at(-1), 'CHATHISTORY LATEST bob * 2');
  receive(...batch('bob'));
  assert.equal(connection.state.historyRecovery, 'partial');
  assert.deepEqual(positions, []);
});

test('server history cannot send a command, change nick, initiate a transfer, or run authentication', t => {
  const { discover, pages, receive, commands, connection, tick } = setup(t, [direct]);
  discover('@batch=t :irc.example CHATHISTORY TARGETS a,b ' + stamp(60));
  receive(':irc.example BATCH +log chathistory amy', '@batch=log :tester!user@test NICK other',
    replay(25, 'dcc', 'amy', 'tester', '\u0001DCC SEND file 1329 256 32\u0001'),
    '@batch=log;time=' + stamp(40) + ';msgid=bad\\r\\nOPER :amy!u@host PRIVMSG tester :text',
    ':irc.example BATCH -log');
  tick();
  assert.equal(connection.state.nick, 'tester');
  assert.equal(pages.flatMap(page => page.messages).length, 1);
  assert.ok(commands.every(line => !/[\r\n]/.test(line) && !line.includes('a,b')));
  assert.equal(commands.at(-1), 'CHATHISTORY BEFORE amy msgid=dcc 2');
});

test('an old nickname stays attributable and undated backlog cannot turn into a wall of unreads', t => {
  const { connection, commands, pages, discover, receive, tick } = setup(t, [room]);
  discover();
  receive(':tester!x@y JOIN #room');
  tick();
  assert.equal(commands.at(-1), 'CHATHISTORY LATEST #room * 2');
  receive(...batch('#room', '@batch=log :x!u@h PRIVMSG #room :past',
    replay(19, 'self', 'oldNick', '#room', 'my own message'),
    replay(20, 'another', 'amy', '#room', 'oldNick: hello')));
  assert.equal(connection.state.historyRecovery, 'partial');
  assert.deepEqual(pages[0]?.messages.map(message => message.self), [true, false]);
  assert.ok(pages[0]?.altNicks.includes('oldNick'));
  assert.ok(pages[0]?.missed);
});
