import assert from 'node:assert/strict';
import test from 'node:test';
import type { InboxItem } from '../shared/protocol-inbox.js';
import type { ServerMessage } from '../shared/protocol-messages.js';
import { requestJson } from './helpers/http-request-helpers.js';
import { createHttpRuntimeContext } from './helpers/http-runtime-test-helpers.js';
import { createNetworkInput } from './helpers/http-server-helpers.js';
import { waitForWebSocketMessageType } from './helpers/http-websocket-test-helpers.js';

test('inbox HTTP pages, preferences and read actions agree with the live badge even for closed chats', async t => {
  const { storage, runtime, port, socket, close } = await createHttpRuntimeContext({ websocket: true });
  t.after(close);
  const a = storage.networks.upsert(createNetworkInput({ name: 'Alpha', workspaceOpen: true }));
  const b = storage.networks.upsert(createNetworkInput({ name: 'Beta', host: 'beta.test' }));
  const chat = storage.conversations;
  const bob = chat.upsertQuery(b.id, 'bob');
  const room = chat.upsertBuffer({ networkId: a.id, target: '#test', kind: 'channel' });
  const base = { nick: 'bob', body: 'hello world', kind: 'line' as const, self: false };
  chat.appendMessage({ ...base, networkId: a.id, target: '#test', ts: 1, id: 'key' });
  chat.appendMessage({ ...base, networkId: b.id, target: 'bob', ts: 2, id: 'one+two' });
  chat.appendMessage({ ...base, networkId: b.id, target: 'bob', ts: 2, id: 'three' });
  chat.removeBuffer(bob.id);
  const snapshot = runtime.gateway.snapshot();
  assert.equal(snapshot.inboxUnread, 2);
  assert.equal(snapshot.buffers.some(buffer => buffer.id === bob.id), false);
  const updated = waitForWebSocketMessageType(socket!, 'preferences.updated');
  const result = await requestJson(port, 'PATCH', '/api/preferences', { inboxKeywords: ['  world  '] });
  assert.equal(result.status, 200);
  assert.deepEqual(storage.preferences.get().inboxKeywords, ['world']);
  assert.equal((await updated as ServerMessage).inboxUnread, 3);

  chat.setMessagePinned('one+two', true, 5);
  const note = chat.appendMessage({ ...base, nick: 'tester', self: true, networkId: a.id, target: '#test', ts: 3, id: 'saved' });
  chat.setMessagePinned(note.id, true, 6);
  const first = await requestJson(port, 'GET', '/api/inbox?limit=2');
  assert.equal(first.status, 200);
  assert.equal(first.json.unreadCount, 3);
  assert.deepEqual(first.json.counts, { unread: 3, direct: 2, mentions: 0, keywords: 3, saved: 2 });
  const saved = await requestJson(port, 'GET', '/api/inbox?filter=saved');
  assert.deepEqual((saved.json.items as InboxItem[]).map(item => item.message.id), ['saved', 'one+two']);
  assert.deepEqual((first.json.items as InboxItem[]).map(item => item.message.id), ['three', 'one+two']);
  const cursor = first.json.next as { ts: number; id: string };
  const page = await requestJson(port, 'GET', `/api/inbox?beforeTs=${cursor.ts}&beforeId=${encodeURIComponent(cursor.id)}`);
  assert.deepEqual((page.json.items as InboxItem[]).map(item => item.message.id), ['key']);
  assert.equal(page.json.next, null);

  const wrong = await requestJson(port, 'POST', `/api/buffers/${room.id}/messages/three/read`, {});
  assert.equal(wrong.status, 404);
  assert.equal(chat.countInboxUnread(), 3);
  const event = waitForWebSocketMessageType(socket!, 'buffer.upsert');
  const read = await requestJson(port, 'POST', `/api/buffers/${bob.id}/messages/one%2Btwo/read`, {});
  assert.equal(read.status, 200);
  const change = await event as Extract<ServerMessage, { type: 'buffer.upsert' }>;
  assert.equal(change.inboxUnread, 2);
  assert.equal(change.onlyIfOpen, true);
  assert.equal(change.buffer.unread, 1);
  assert.equal(change.buffer.firstUnreadMessageId, 'three');
  assert.equal(chat.getBufferByTarget(b.id, 'bob'), null);
  const direct = await requestJson(port, 'GET', '/api/inbox?filter=direct');
  assert.deepEqual(direct.json.counts, { unread: 2, direct: 1, mentions: 0, keywords: 2, saved: 2 });
  assert.deepEqual((direct.json.items as InboxItem[]).map(item => item.message.id), ['three']);
  const again = await requestJson(port, 'POST', `/api/buffers/${bob.id}/messages/one%2Btwo/read`, {});
  assert.equal(again.status, 200);
  assert.equal(chat.countInboxUnread(), 2);
  await requestJson(port, 'POST', `/api/buffers/${room.id}/read`, {});
  assert.equal(runtime.gateway.snapshot().inboxUnread, 1);
});

test('inbox rejects invalid filters, cursors and keyword lists without changing saved preferences', async t => {
  const { port, close, storage } = await createHttpRuntimeContext();
  t.after(close);
  for (const query of ['filter=other', 'beforeTs=1', 'beforeId=not-a-page', 'beforeId=id&beforeTs=NaN', 'limit=0', 'limit=10000']) {
    assert.equal((await requestJson(port, 'GET', `/api/inbox?${query}`)).status, 400, query);
  }
  storage.preferences.update({ inboxKeywords: ['original'] });
  for (const inboxKeywords of [[' '], ['dupe', ' DUPE  '], ['x'.repeat(65)], ['\u0000'], Array.from({ length: 33 }, (_, n) => String(n))]) {
    const response = await requestJson(port, 'PATCH', '/api/preferences', { inboxKeywords });
    assert.equal(response.status, 400);
  }
  assert.deepEqual(storage.preferences.get().inboxKeywords, ['original']);
});
