import assert from 'node:assert/strict';
import test from 'node:test';
import { makeStorageFile, openSqliteDatabase, Storage } from './helpers/storage-test-helpers.js';
import { globalConversationMessageLimit, historyWindowLimit } from '../shared/protocol-chat.js';
import type { NetworkInput } from '../server/storage.js';

const createNetworkInput = (overrides: Partial<NetworkInput> = {}) => ({
  workspaceOpen: true,
  name: 'TestNet',
  host: 'irc.example.test',
  port: 6667,
  tls: false,
  nick: 'tester',
  altNicks: [],
  realName: 'Tester Example',
  favorite: false,
  autoJoin: [],
  ...overrides,
});

test('snapshot keeps recent history for each open workspace buffer', () => {
  const storage = new Storage(makeStorageFile());
  const network = storage.networks.upsert(createNetworkInput());
  storage.conversations.upsertChannel({ networkId: network.id, name: '#quiet' });
  storage.conversations.upsertChannel({ networkId: network.id, name: '#busy' });
  storage.conversations.appendMessage({
    id: 'quiet-buffer-message',
    networkId: network.id,
    target: '#quiet',
    nick: 'alice',
    body: 'quiet buffer should survive a busy neighbor',
    kind: 'line',
    self: false,
    ts: 1,
  });
  for (let index = 0; index < 300; index += 1) {
    storage.conversations.appendMessage({
      id: `busy-buffer-message-${index}`,
      networkId: network.id,
      target: '#busy',
      nick: 'bob',
      body: `busy ${index}`,
      kind: 'line',
      self: false,
      ts: index + 2,
    });
  }

  const snapshot = storage.snapshot();
  assert(snapshot.messages.some((message) => message.id === 'quiet-buffer-message'));
  assert.equal(
    snapshot.messages.filter((message) => message.target === '#busy').length,
    250
  );
  storage.close();
});

test('large snapshots bound history by recent activity and keep quieter conversations available on demand', () => {
  const storage = new Storage(makeStorageFile());
  const db = openSqliteDatabase(storage.databasePath);
  try {
    const network = storage.networks.upsert(createNetworkInput());
    const count = globalConversationMessageLimit / historyWindowLimit + 2;
    const queries = Array.from({ length: count }, (_, i) =>
      storage.conversations.upsertQuery(network.id, `peer${i}`));
    const insert = db.prepare(`
      WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i < ?)
      INSERT INTO messages (id, bufferId, nick, body, kind, self, ts)
      SELECT ? || i, ?, 'peer', 'recent line', 'line', 0, ? + i FROM seq
    `);
    for (const [i, query] of queries.entries()) {
      insert.run(historyWindowLimit, `q${i}-`, query.id, i * historyWindowLimit);
    }
    const snapshot = storage.snapshot();
    assert.equal(snapshot.messages.length, globalConversationMessageLimit);
    assert.equal(snapshot.buffers.filter(b => b.kind === 'query').length, count);
    assert.equal(snapshot.messages.at(-1)?.bufferId, queries.at(-1)?.id);
    assert.equal(snapshot.messages[0]?.bufferId, queries[2]!.id);
    assert.equal(storage.conversations.listRecentMessagesForBufferIds([queries[0]!.id], 1)[0]?.id,
      `q0-${historyWindowLimit}`);
    const partial = storage.conversations.listRecentMessagesForBufferIds(queries.map(q => q.id), 3, 5);
    assert.deepEqual(partial.map(m => m.ts), [
      (count - 1) * historyWindowLimit - 1, (count - 1) * historyWindowLimit,
      count * historyWindowLimit - 2, count * historyWindowLimit - 1, count * historyWindowLimit,
    ]);
  } finally {
    db.close();
    storage.close();
  }
});
