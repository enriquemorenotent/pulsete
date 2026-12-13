import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createRuntime } from '../server/runtime.js';
import { clientMessageSchema, serverMessageSchema } from '../shared/protocol-messages.js';
import { historyIrcServer } from './helpers/history-irc-server.js';
import { createNetworkInput, waitFor } from './helpers/runtime-test-common.js';
import { createSocketRecorder } from './helpers/runtime-test-sockets.js';
import { makeStorageFile, openSqliteDatabase, Storage } from './helpers/storage-test-helpers.js';

const setup = async (t: TestContext, capabilities = ['echo-message']) => {
  const server = await historyIrcServer(() => {}, { support: false, capabilities });
  const path = makeStorageFile();
  const storage = new Storage(path);
  const runtime = createRuntime(storage);
  t.after(async () => {
    runtime.gateway.close();
    storage.close();
    await server.close();
    rmSync(dirname(path), { recursive: true, force: true });
  });
  const network = storage.networks.upsert(createNetworkInput({
    host: '127.0.0.1', port: server.port, workspaceOpen: true, autoJoin: ['#chat'],
  }));
  const networkId = network.id;
  storage.conversations.upsertChannel({ id: 'chat', networkId, name: '#chat', topic: '', users: [] });
  const socket = createSocketRecorder();
  runtime.ws.attachSocket(socket);
  runtime.http.networks.connect(networkId);
  await waitFor(() => runtime.connections.get(networkId)?.getChannelSession('#chat')?.phase === 'joined');
  const connection = runtime.connections.get(networkId)!;
  for (const name of capabilities) assert.ok(connection.lifecycle.capabilities.negotiated.has(name));
  const outgoing = (bufferId = 'chat') => storage.drafts.get(bufferId)?.outgoing ?? [];
  const sent = () => server.received.filter(line => line.includes('PRIVMSG '));
  const send = (body: string, target = '#chat', kind: 'message' | 'action' = 'message', sourceBufferId = 'chat') =>
    runtime.irc.sendMessage(networkId, target, body, kind, sourceBufferId);
  const resolve = (id: string, action: 'edit' | 'dismiss' | 'retry', bufferId = 'chat') =>
    runtime.ws.handleMessage(socket, clientMessageSchema.parse({ type: 'message.resolve', bufferId, id, action }));
  const expire = () => connection.replyTracker.actions.expire(Date.now() + 30_000);
  const receive = (line: string) => connection.consume(line + '\r\n');
  const history = () => storage.conversations.listAllMessagesForBuffer('chat').filter(message => message.kind === 'line' || message.kind === 'action');
  return { path, storage, networkId, runtime, connection, server, socket, outgoing, sent, send, resolve, expire, receive, history };
};

test('a disconnect after the wire write preserves text separately from the next draft across restarts', async t => {
  const { path, runtime, server, socket, storage, outgoing, sent, send, history, resolve } = await setup(t);
  send('uncertain');
  await waitFor(() => sent().length === 1);
  assert.equal(outgoing()[0]?.state, 'sending');
  assert.equal(history().length, 0);
  assert.throws(() => resolve(outgoing()[0]!.id, 'retry'));
  storage.drafts.save('chat', 'a newer draft');
  server.drop();
  await waitFor(() => outgoing()[0]?.state === 'unconfirmed');
  const pending = outgoing()[0]!;
  assert.throws(() => resolve(pending.id, 'retry'), /Reconnect/);
  assert.deepEqual(sent(), ['PRIVMSG #chat :uncertain']);
  assert.deepEqual(socket.sent.flatMap(event => {
    const message = serverMessageSchema.parse(event);
    return message.type === 'draft.upsert' ? message.draft.outgoing?.map(row => row.state) ?? [] : [];
  }), ['sending', 'unconfirmed']);
  runtime.gateway.close();
  storage.close();

  const reopened = new Storage(path);
  const next = createRuntime(reopened);
  try {
    const draft = next.gateway.snapshot().drafts.find(row => row.bufferId === 'chat');
    assert.deepEqual(draft?.outgoing, [pending]);
    assert.equal(draft?.body, 'a newer draft');
    assert.equal(next.connections.size, 0);
    next.irc.resolveMessage({ type: 'message.resolve', bufferId: 'chat', id: pending.id, action: 'edit' });
    assert.equal(reopened.drafts.get('chat')?.outgoing, undefined);
    assert.deepEqual(reopened.drafts.get('chat')?.recovered, [{ id: pending.id, body: 'uncertain' }]);
    assert.equal(reopened.drafts.get('chat')?.body, 'a newer draft');
  } finally { next.gateway.close(); reopened.close(); }
});

test('one live self echo resolves one matching attempt, respecting target, action, body and order', async t => {
  const { send, outgoing, receive, history } = await setup(t);
  send('same');
  send('other');
  send('same');
  send('same', '#chat', 'action');
  const ids = () => outgoing().map(message => message.id);
  const [first, second, third, fourth] = ids();
  receive(':peer!u@host PRIVMSG #chat :same');
  receive(':tester!u@host PRIVMSG alice :same');
  receive(':tester!u@host NOTICE #chat :same');
  assert.deepEqual(ids(), [first, second, third, fourth]);
  receive(':tester!u@host PRIVMSG #CHAT :other');
  assert.deepEqual(ids(), [first, third, fourth]);
  receive(':tester!u@host PRIVMSG #chat :same');
  assert.deepEqual(ids(), [third, fourth]);
  receive(':tester!u@host PRIVMSG #chat :\u0001ACTION same\u0001');
  assert.deepEqual(ids(), [third]);
  receive('@msgid=last :tester!u@host PRIVMSG #chat :same');
  assert.deepEqual(ids(), []);
  assert.deepEqual(history().filter(m => m.self).map(m => [m.kind, m.body]),
    [['line', 'other'], ['line', 'same'], ['action', 'same'], ['line', 'same']]);
});

test('timeouts accept a late echo and retries invalidate the original even within the same connection', async t => {
  const { send, sent, receive, expire, outgoing, resolve, history } = await setup(t);
  send('late');
  expire();
  assert.equal(outgoing()[0]?.state, 'unconfirmed');
  receive(':tester!u@host PRIVMSG #chat :late');
  assert.equal(outgoing().length, 0);
  send('retry me');
  expire();
  const id = outgoing()[0]!.id;
  assert.throws(() => resolve(id, 'retry', 'wrong'));
  resolve(id, 'retry');
  assert.notEqual(outgoing()[0]?.id, id);
  assert.equal(outgoing()[0]?.state, 'sending');
  assert.throws(() => resolve(id, 'retry'));
  await waitFor(() => sent().length >= 3);
  assert.deepEqual(sent(), ['PRIVMSG #chat :late', 'PRIVMSG #chat :retry me', 'PRIVMSG #chat :retry me']);
  receive(':tester!u@host PRIVMSG #chat :retry me');
  assert.equal(outgoing().length, 0);
  assert.deepEqual(history().map(m => m.body), ['late', 'retry me']);
});

test('labeled ACKs, out of order echoes and rejections settle only the matching message', async t => {
  const { send, receive, connection, outgoing, history, expire, socket } = await setup(t, ['batch', 'labeled-response', 'echo-message']);
  send('first');
  send('second');
  send('third');
  const [a, b, c] = connection.replyTracker.pendingReplyContexts.filter(context => context.kind === 'message');
  receive(`@label=${b!.label} :tester!u@host PRIVMSG #chat :server edited`);
  receive(`@label=${a!.label} :server WARN PRIVMSG SLOW #chat :Try slowing down`);
  assert.deepEqual(outgoing().map(item => item.body), ['first', 'third']);
  expire();
  receive(`@label=${a!.label} :server ACK`);
  assert.equal(outgoing()[0]?.state, 'unconfirmed');
  receive(`@label=${c!.label} :server FAIL PRIVMSG CANNOT_SEND #chat :Denied`);
  assert.equal(outgoing().length, 0);
  assert.deepEqual(history().map(m => m.body).sort(), ['first', 'server edited']);
  assert.ok(socket.sent.some(event => event.type === 'error' && event.retryDraft?.body === 'third'));
});

test('only our matching live echo confirms /msg to an unjoined channel without opening it', async t => {
  const { send, receive, outgoing, storage, networkId, socket, expire } = await setup(t);
  const lines = () => storage.conversations.listAllMessages(networkId, '#other');
  send('hello', '#other');
  const attempt = outgoing()[0]!;
  receive(':peer!u@host PRIVMSG #other :hello');
  receive(':tester!u@host PRIVMSG #other :unrelated');
  assert.deepEqual(outgoing(), [attempt]);
  assert.deepEqual(lines(), []);
  receive('@msgid=external :tester!u@host PRIVMSG #OTHER :hello');
  receive(':tester!u@host PRIVMSG #other :hello');
  expire();
  assert.deepEqual(outgoing(), []);
  assert.deepEqual(lines().map(m => m.body), ['hello']);
  assert.equal(storage.conversations.getBufferByTarget(networkId, '#other'), null);
  const append = socket.sent.find(event => event.type === 'message.append' && event.outgoingId === attempt.id);
  const parsed = serverMessageSchema.parse(append);
  assert.ok(parsed.type === 'message.append' && parsed.outgoingId === attempt.id);
  assert.equal(parsed.message.id, lines()[0]!.id);
});

test('a labeled server without echo records one message only after its ACK', async t => {
  const { send, receive, connection, outgoing, history, socket } = await setup(t, ['batch', 'labeled-response']);
  send('ack only');
  const attempt = outgoing()[0]!;
  const label = connection.replyTracker.pendingReplyContexts.find(c => c.kind === 'message')!.label;
  assert.equal(history().length, 0);
  assert.equal(outgoing()[0]?.state, 'sending');
  receive(`@label=${label} :server ACK`);
  receive(`@label=${label} :server ACK`);
  assert.equal(outgoing().length, 0);
  assert.deepEqual(history().map(m => m.body), ['ack only']);
  assert.ok(socket.sent.some(event => event.type === 'message.append' && event.outgoingId === attempt.id));
});

test('direct messages, slash commands and dismissals retain the intended conversation', async t => {
  const { send, receive, expire, outgoing, resolve, storage, networkId } = await setup(t);
  const query = storage.conversations.upsertQuery(networkId, 'Bob');
  send('hello', 'Bob', 'message', query.id);
  send('wave', '#chat', 'action');
  send('/literal', 'Bob');
  receive(':server 301 tester Bob :Away');
  assert.equal(outgoing(query.id)[0]?.state, 'sending');
  receive(':tester!u@host PRIVMSG bob :hello');
  assert.equal(outgoing(query.id).length, 0);
  expire();
  const [action, explicit] = outgoing();
  resolve(action!.id, 'edit');
  resolve(explicit!.id, 'edit');
  assert.deepEqual(storage.drafts.get('chat')?.recovered?.map(row => row.body), ['/me wave', '/msg Bob /literal']);
  send('dismiss this one');
  expire();
  const id = outgoing()[0]!.id;
  resolve(id, 'dismiss');
  assert.equal(outgoing().length, 0);
  assert.throws(() => resolve(id, 'edit'));
  assert.equal(storage.drafts.get('chat')?.recovered?.length, 2);
});

test('a reused nickname cannot receive a retry from an earlier conversation', async t => {
  const { runtime, networkId, send, sent, outgoing, resolve, expire } = await setup(t);
  const old = runtime.conversations.openQuery(networkId, 'bob', { kind: 'account', value: 'original' }).buffer;
  send('private', 'bob', 'message', old.id);
  send('explicit', 'bob');
  expire();
  runtime.conversations.openQuery(networkId, 'bob', { kind: 'account', value: 'other' });
  assert.throws(() => resolve(outgoing(old.id)[0]!.id, 'retry', old.id), /recipient has changed/);
  assert.throws(() => resolve(outgoing()[0]!.id, 'retry'), /recipient has changed/);
  await waitFor(() => sent().length >= 2);
  assert.deepEqual(sent(), ['PRIVMSG bob :private', 'PRIVMSG bob :explicit']);
});

test('an ambiguous error or a peer using a requested nickname cannot confirm or erase the wrong attempt', async t => {
  const { send, outgoing, connection, receive, socket } = await setup(t);
  send('a'); send('b');
  connection.replyTracker.setPendingNick('peer');
  receive(':peer!u@host PRIVMSG #chat :a');
  receive(':server 404 tester #chat :Denied');
  assert.deepEqual(outgoing().map(item => item.body), ['a', 'b']);
  receive(':tester!u@host PRIVMSG #chat :b');
  receive(':server FAIL PRIVMSG CANNOT_SEND #chat :Denied');
  assert.equal(outgoing().length, 0);
  assert.ok(socket.sent.some(event => event.type === 'error' && event.retryDraft?.body === 'a'));
});

test('ordinary IRC servers retain local messages and the existing rejection recovery', async t => {
  const { send, outgoing, history, receive, socket } = await setup(t, []);
  send('classic');
  assert.equal(outgoing().length, 0);
  assert.deepEqual(history().map(m => m.body), ['classic']);
  receive(':server 404 tester #chat :Cannot send to channel');
  assert.equal(history().length, 0);
  assert.ok(socket.sent.some(message => message.type === 'error' && message.retryDraft?.body === 'classic'));
});

test('oversized messages, raw lines and service credentials never enter the outbox', async t => {
  const { storage, runtime, networkId, send, socket } = await setup(t);
  send('x'.repeat(600));
  send('IDENTIFY secret', 'NickServ');
  runtime.irc.sendRaw(networkId, 'PRIVMSG #chat :raw text', 'chat');
  assert.deepEqual(storage.drafts.list(), []);
  assert.equal(socket.sent.some(event => event.type === 'draft.upsert'), false);
});

test('upgrading a v47 database keeps existing drafts and treats interrupted writes as unconfirmed', t => {
  const path = makeStorageFile();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const first = new Storage(path);
  const network = first.networks.upsert(createNetworkInput({ workspaceOpen: true }));
  const { id } = first.conversations.upsertQuery(network.id, 'Sam');
  first.drafts.save(id, 'main');
  first.close();
  const db = openSqliteDatabase(path);
  db.exec('DROP TABLE outgoing_messages; PRAGMA user_version=47');
  db.close();
  const upgraded = new Storage(path);
  const attempt = upgraded.drafts.outgoing.begin({ bufferId: id, targetBufferId: id, target: 'Sam', body: 'hello', kind: 'message' });
  assert.equal(upgraded.drafts.get(id)?.outgoing?.[0]?.state, 'sending');
  upgraded.close();
  const afterCrash = new Storage(path);
  try {
    assert.equal(afterCrash.drafts.get(id)?.body, 'main');
    assert.equal(afterCrash.drafts.get(id)?.outgoing?.[0]?.state, 'unconfirmed');
    assert.equal(afterCrash.drafts.get(id)?.outgoing?.[0]?.id, attempt);
    afterCrash.networks.delete(network.id);
    assert.equal(afterCrash.drafts.list().length, 0);
  } finally { afterCrash.close(); }
});
