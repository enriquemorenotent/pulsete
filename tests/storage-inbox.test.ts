import assert from 'node:assert/strict';
import test from 'node:test';
import { markConversationBufferRead } from '../server/runtime-conversation-store.js';
import { createKeywordMatcher } from '../server/storage-inbox-keywords.js';
import type { MessageInput } from '../server/storage-types.js';
import type { InboxFilter } from '../shared/protocol-inbox.js';
import { createNetworkInput } from './helpers/runtime-test-common.js';
import { makeStorageFile, openSqliteDatabase, Storage } from './helpers/storage-test-helpers.js';

function setup() {
  const path = makeStorageFile();
  const storage = new Storage(path);
  const a = storage.networks.upsert(createNetworkInput({ name: 'Alpha', workspaceOpen: true }));
  const b = storage.networks.upsert(createNetworkInput({ name: 'Beta', host: 'beta.test' }));
  const chat = storage.conversations;
  const alice = chat.upsertQuery(a.id, 'alice');
  const channel = chat.upsertBuffer({ networkId: b.id, kind: 'channel', target: '#test' });
  let ts = 100;
  const add = (id: string, extra: Partial<MessageInput> = {}) => chat.appendMessage({
    id, networkId: b.id, target: '#test', nick: 'alice', body: 'hello tester_', kind: 'line', self: false, ts: ++ts, ...extra,
  });
  const list = (filter: InboxFilter = 'all') => chat.listInbox({ filter, limit: 40 });
  const ids = (filter: InboxFilter = 'all') => list(filter).items.map(item => item.message.id);
  return { path, storage, chat, alice, channel, a, b, add, ids, list };
}

test('inbox merges direct messages, arrival-time mentions, keywords and pins across networks exactly once', t => {
  const { storage, chat, alice, channel, a, b, add, ids, list } = setup();
  t.after(() => storage.close());
  add('direct', { networkId: a.id, target: 'alice', body: 'how are you?' });
  add('mention');
  add('keyword', { body: 'A new release', kind: 'action' });
  add('overlap', { body: 'tester: review the release?' });
  add('normal', { body: 'nothing' });
  add('notice', { body: 'release!', kind: 'notice' });
  add('self', { self: true, nick: 'tester', body: 'release' });
  add('event', { kind: 'join', body: 'release' });
  add('backfill', { historical: true });
  add('history', { delivery: 'server-history' });
  add('import', { importBatchId: 'old-import' });
  add('server', { target: 'server', body: 'tester: release' });
  chat.setMessagePinned('self', true, 200);
  chat.setMessagePinned('overlap', true, 201);
  storage.preferences.update({ inboxKeywords: ['Release'] });
  assert.deepEqual(ids(), ['overlap', 'self', 'notice', 'keyword', 'mention', 'direct']);
  assert.equal(list().unreadCount, 5);
  assert.deepEqual(ids('unread'), ['notice', 'overlap', 'keyword', 'mention', 'direct']);
  assert.deepEqual(list('unread').counts, { unread: 5, direct: 1, mentions: 2, keywords: 3, saved: 2 });
  assert.deepEqual(ids('direct'), ['direct']);
  assert.deepEqual(ids('mentions'), ['overlap', 'mention']);
  assert.deepEqual(ids('keywords'), ['notice', 'overlap', 'keyword']);
  assert.deepEqual(ids('saved'), ['overlap', 'self']);
  const first = list().items[0]!;
  assert.equal(first.message.bufferId, channel.id);
  assert.equal(first.message.networkId, b.id);
  assert.equal(first.networkName, 'Beta');
  assert.equal(first.mention, true);
  assert.equal(first.keyword, 'release');
  assert.equal(list().items.at(-1)?.message.bufferId, alice.id);
  markConversationBufferRead(chat, channel.id);
  assert.deepEqual(ids(), ['overlap', 'self', 'direct']);
  assert.equal(list().unreadCount, 1);
  assert.deepEqual(ids('unread'), ['direct']);
  assert.deepEqual(list('saved').counts, { unread: 1, direct: 1, mentions: 0, keywords: 0, saved: 2 });
  assert.deepEqual(ids('keywords'), []);
  assert.deepEqual(ids('mentions'), []);
  chat.setMessagePinned('overlap', false);
  assert.deepEqual(ids(), ['self', 'direct']);
});

test('a page of read pins cannot bury unread items or change their order', t => {
  const { storage, chat, add, ids } = setup();
  t.after(() => storage.close());
  add('old');
  add('new');
  for (let i = 0; i < 41; i++) {
    const id = 'pin-' + i;
    add(id, { self: true, nick: 'tester' });
    chat.setMessagePinned(id, true, 200 + i);
  }
  chat.setMessagePinned('old', true, 300);
  assert.deepEqual(ids('unread'), ['new', 'old']);
  const page = chat.listInbox({ filter: 'unread', limit: 1 });
  assert.deepEqual(page.counts, { unread: 2, direct: 0, mentions: 2, keywords: 0, saved: 42 });
  chat.markMessageRead(page.items[0]!.message.bufferId, 'new');
  const older = chat.listInbox({ filter: 'unread', before: page.next!, limit: 1 });
  assert.deepEqual(older.items.map(item => item.message.id), ['old']);
  assert.equal(older.counts.unread, 1);
  assert.equal(older.next, null);
});

test('keyword matches persist, respect mute changes and only recheck unread messages', t => {
  const { path, storage, chat, b, channel, add, ids } = setup();
  t.after(() => storage.close());
  storage.preferences.update({ inboxKeywords: ['  Déjà   Vu ', 'C++'] });
  add('old', { body: 'Déjà vu' });
  markConversationBufferRead(chat, channel.id);
  add('formatted', { body: 'DÉJÀ  \u000304VU\u000F!' });
  add('code', { body: 'Can we use C++?' });
  add('next', { body: 'new version' });
  assert.deepEqual(ids(), ['code', 'formatted']);
  const mute = storage.mutedNicks.upsert({ networkId: b.id, nick: 'alice' });
  chat.refreshUnreadVisibility(b.id);
  assert.deepEqual(ids(), []);
  storage.preferences.update({ inboxKeywords: ['déjà vu', 'version'] });
  assert.deepEqual(ids(), []);
  storage.mutedNicks.remove(mute.id);
  chat.refreshUnreadVisibility(b.id);
  assert.deepEqual(ids(), ['next', 'formatted']);
  chat.removeBuffer(channel.id);
  storage.close();
  const reopened = new Storage(path);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.preferences.get().inboxKeywords, ['déjà vu', 'version']);
  const list = () => reopened.conversations.listInbox({ filter: 'keywords', limit: 10 });
  assert.deepEqual(list().items.map(item => item.message.id), ['next', 'formatted']);
  reopened.preferences.update({ inboxKeywords: [] });
  assert.equal(list().unreadCount, 0);
});

test('keyword matching is case-insensitive, literal and word-aware', () => {
  const match = createKeywordMatcher(['cat', 'c++', 'release', 'release train', '.*', 'δοκιμή']);
  assert.equal(match('catapult or wildcat or cats'), null);
  assert.equal(match('A CAT!'), 'CAT');
  assert.equal(match('C++?'), 'C++');
  assert.equal(match('release   train'), 'release train');
  assert.equal(match('literally .*'), '.*');
  assert.equal(match('ΔΟΚΙΜΉ.'), 'ΔΟΚΙΜΉ');
});

test('a rolled-back preferences change keeps old and future matches consistent', t => {
  const { storage, ids, add } = setup();
  t.after(() => storage.close());
  storage.preferences.update({ inboxKeywords: ['original'] });
  add('old', { body: 'original' });
  add('skip', { body: 'different' });
  assert.throws(() => storage.preferences.transaction(() => {
    storage.preferences.update({ inboxKeywords: ['different'] });
    assert.deepEqual(ids(), ['skip']);
    throw new Error('Cancel import');
  }), /Cancel import/);
  add('new', { body: 'original' });
  assert.deepEqual(ids(), ['new', 'old']);
  assert.deepEqual(storage.preferences.get().inboxKeywords, ['original']);
});

test('private inbox messages follow the surviving conversation when a nickname changes', t => {
  const { storage, a, chat, alice, add, list } = setup();
  t.after(() => storage.close());
  chat.upsertQuery(a.id, 'alice2');
  add('old', { networkId: a.id, target: 'alice' });
  add('new', { networkId: a.id, target: 'alice2', nick: 'alice2' });
  chat.setMessagePinned('new', true, 200);
  chat.recordObservedQueryNickChange(a.id, 'alice', 'alice2');
  assert.deepEqual(list().items.map(({ message }) => [message.id, message.target, message.bufferId]), [
    ['new', 'alice2', alice.id], ['old', 'alice2', alice.id],
  ]);
  assert.equal(list().unreadCount, 2);
  chat.deleteBufferMessages(alice.id);
  assert.deepEqual(list().items, []);
  assert.equal(list().unreadCount, 0);
});

test('paging at equal timestamps survives reading or deleting the cursor and later arrivals', t => {
  const { storage, chat, add } = setup();
  t.after(() => storage.close());
  for (const id of ['a', 'b', 'c', 'd']) add(id, { ts: 4 });
  chat.setMessagePinned('c', true, 4);
  const first = chat.listInbox({ filter: 'all', limit: 2 });
  assert.deepEqual(first.items.map(item => item.message.id), ['d', 'c']);
  assert.deepEqual(first.next, { ts: 4, id: 'c' });
  chat.deleteMessagesByIdPrefixes(['c']);
  add('e');
  const second = chat.listInbox({ filter: 'all', limit: 2, before: first.next! });
  assert.deepEqual(second.items.map(item => item.message.id), ['b', 'a']);
  assert.equal(second.next, null);
  assert.equal(second.unreadCount, 4);
});

test('upgrading from schema 44 preserves existing unread entries, pins and preferences', t => {
  const { path, storage, chat, add } = setup();
  add('unread');
  add('saved', { body: 'later' });
  chat.setMessagePinned('saved', true, 200);
  storage.preferences.update({ developerMode: true });
  storage.close();
  const db = openSqliteDatabase(path);
  db.exec(`DROP TRIGGER inbox_insert; DROP TRIGGER inbox_update; DROP TABLE inbox_unread; DROP INDEX idx_inbox_saved;
    ALTER TABLE unread_messages DROP COLUMN keyword;
    UPDATE workspace_preferences SET value = json_remove(value, '$.inboxKeywords');
    PRAGMA user_version=44`);
  db.close();
  const migrated = new Storage(path);
  t.after(() => migrated.close());
  assert.deepEqual(migrated.preferences.get().inboxKeywords, []);
  assert.equal(migrated.preferences.get().developerMode, true);
  const page = migrated.conversations.listInbox({ filter: 'all', limit: 20 });
  assert.equal(page.unreadCount, 1);
  assert.deepEqual(page.items.map(row => row.message.id), ['saved', 'unread']);
});
