import assert from 'node:assert/strict';
import test from 'node:test';
import type { HistoryPage } from '../server/history-recovery.js';
import type { MessageInput } from '../server/storage-types.js';
import { createNetworkInput } from './helpers/runtime-test-common.js';
import { makeStorageFile, openSqliteDatabase, Storage } from './helpers/storage-test-helpers.js';

function setup() {
  const path = makeStorageFile();
  const storage = new Storage(path);
  const network = storage.networks.upsert(createNetworkInput({ workspaceOpen: true }));
  const networkId = network.id;
  const chat = storage.conversations;
  const room = chat.upsertBuffer({ networkId, target: '#test', kind: 'channel' });
  const line = (id: string, extra: Partial<MessageInput> = {}): MessageInput => ({
    networkId, target: '#test', id, nick: 'amy', kind: 'line', self: false, ts: 1200, body: 'oldNick: hello', ...extra,
  });
  const page = (...messages: MessageInput[]): HistoryPage =>
    ({ networkId, messages, currentNick: 'tester', altNicks: ['oldNick'], missed: true });
  return { path, storage, networkId, chat, line, room, page };
}

test('replaying the same millisecond without message IDs preserves distinct occurrences and read state', t => {
  const { storage, chat, line, room, page } = setup();
  t.after(() => storage.close());
  chat.appendMessage(line('live'), room.id, { altNicks: ['oldNick'] });
  chat.markMessageRead(room.id, 'live');
  const recovered = chat.appendHistoryPage(page(line('a'), line('b'), line('c', { body: 'oldNick: another' })));
  assert.deepEqual(recovered[0]?.messages.map(message => message.id), ['b', 'c']);
  assert.equal(recovered[0]?.buffer.unread, 2);
  assert.equal(recovered[0]?.buffer.priorityUnread, 2);
  chat.markMessageRead(room.id, 'c');
  assert.deepEqual(chat.appendHistoryPage(page(line('d'), line('e'), line('f', { body: 'oldNick: another' }))), []);
  assert.equal(chat.countInboxUnread(), 1);
  assert.deepEqual(chat.listAllMessagesForBuffer(room.id).map(message => message.id), ['live', 'b', 'c']);
});

test('quiet first-join history and own lines stay out of unread and keyword counts', t => {
  const { storage, chat, line, page, room } = setup();
  t.after(() => storage.close());
  storage.preferences.update({ inboxKeywords: ['hello'] });
  chat.appendHistoryPage({ ...page(line('context')), missed: false });
  chat.appendHistoryPage(page(line('own', { self: true, nick: 'tester' })));
  assert.equal(chat.countInboxUnread(), 0);
  assert.equal(chat.getBuffer(room.id)?.unread, 0);
  assert.equal(chat.listAllMessagesForBuffer(room.id).length, 2);
  assert.ok(chat.listAllMessagesForBuffer(room.id).every(row => row.delivery === 'server-history'));
});

test('repeated server IDs never open an empty conversation or create a second unread', t => {
  const { storage, chat, line, page, networkId } = setup();
  t.after(() => storage.close());
  const id = 'ircv3:' + networkId + ':same';
  const first = chat.appendHistoryPage(page(line(id), line(id)));
  assert.equal(first[0]?.messages.length, 1);
  assert.deepEqual(chat.appendHistoryPage(page(line(id, { target: 'amy' }))), []);
  assert.equal(chat.countInboxUnread(), 1);
  assert.equal(chat.getBufferByTarget(networkId, 'amy'), null);
});

test('catching up closed conversations leaves them closed and respects mute changes', t => {
  const { storage, networkId, chat, line, page } = setup();
  t.after(() => storage.close());
  const amy = chat.upsertQuery(networkId, 'amy');
  chat.removeBuffer(amy.id);
  const muted = storage.mutedNicks.upsert({ networkId, nick: 'amy' });
  const changes = chat.appendHistoryPage(page(line('missed', { target: 'amy' })));
  assert.equal(changes[0]?.open, false);
  assert.equal(chat.getBufferByTarget(networkId, 'amy'), null);
  assert.equal(chat.countInboxUnread(), 0);
  storage.mutedNicks.remove(muted.id);
  chat.refreshUnreadVisibility(networkId);
  assert.equal(chat.countInboxUnread(), 1);
  assert.equal(chat.listInbox({ filter: 'direct', limit: 5 }).items[0]?.message.id, 'missed');
  chat.appendHistoryPage(page(line('another', { target: 'amy', ts: 1300 })));
  assert.equal(chat.getBufferByTarget(networkId, 'amy'), null);
});

test('an existing schema 45 profile recovers its last chat anchor and stores isolated positions across restarts', t => {
  const { storage, path, networkId, room, chat, line } = setup();
  chat.appendMessage(line('prior'));
  chat.appendMessage(line('import', { importBatchId: 'old-log', ts: 1800 }));
  chat.appendMessage(line('joined', { kind: 'join', ts: 2000 }));
  chat.setMessagePinned('prior', true);
  storage.close();
  const db = openSqliteDatabase(path);
  db.exec('DROP TABLE history_positions; PRAGMA user_version=45');
  db.close();
  const upgraded = new Storage(path);
  const second = upgraded.networks.upsert(createNetworkInput({ host: 'second.test', name: 'Other' }));
  const plan = upgraded.conversations.historyPlan(networkId);
  assert.equal(plan.position, null);
  assert.equal(plan.targets.find(target => target.target === '#test')?.id, 'prior');
  assert.equal(upgraded.conversations.listPinnedMessages(room.id)[0]?.id, 'prior');
  const position = { through: 1500, nick: 'tester' };
  upgraded.conversations.checkpointHistory(networkId, position);
  upgraded.close();
  const restored = new Storage(path);
  t.after(() => restored.close());
  assert.deepEqual(restored.conversations.historyPlan(networkId).position, position);
  assert.equal(restored.conversations.historyPlan(second.id).position, null);
  restored.networks.delete(networkId);
  restored.conversations.checkpointHistory(networkId, position);
  assert.equal(restored.conversations.historyPlan(networkId).position, null);
});
