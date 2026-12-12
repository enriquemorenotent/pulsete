import type { BufferState, ChatMessage } from '../shared/protocol-chat.js';
import { isUserMuted, resolveMutedTarget } from '../shared/muted-nicks.js';
import { isServerChannel } from '../shared/irc-server-rules.js';
import type { HistoryPage, HistoryPlan, HistoryPosition, HistoryTarget } from './history-recovery.js';
import { isTaggedMessageId } from './irc-message-tags.js';
import { getBuffer, getStoredBufferByTarget } from './storage-buffers.js';
import { runInTransaction } from './storage-db.js';
import { getMessageBufferId } from './storage-message-shared.js';
import { appendMessage, getMessageById } from './storage-messages.js';
import { listMutedNicks } from './storage-muted-nicks.js';
import { upsertQueryBuffer } from './storage-query-aliases.js';
import { getServerRules } from './storage-server-rules.js';
import type { SqliteDb } from './storage-sqlite.js';
import type { MessageInput } from './storage-types.js';

export const historyPositionVersion = 46;
export const historyPositionSchema = `
  CREATE TABLE IF NOT EXISTS history_positions (
    networkId TEXT PRIMARY KEY REFERENCES networks(id) ON DELETE CASCADE,
    through INTEGER NOT NULL,
    nick TEXT NOT NULL
  )`;

// Snapshot before auto-join or live traffic can move the lower bound. On the
// first upgrade, use the last actual chat line rather than a JOIN or import.
export const readHistoryPlan = (db: SqliteDb, networkId: string): HistoryPlan => {
  const position = db.prepare('SELECT through, nick FROM history_positions WHERE networkId = ?')
    .get<HistoryPosition>(networkId) ?? null;
  const targets = db.prepare(`SELECT b.target, b.kind, m.id, m.ts FROM buffers b
    LEFT JOIN messages m ON m.id = (
      SELECT id FROM messages WHERE bufferId = b.id AND importBatchId IS NULL
        AND kind IN ('line','notice','action') ORDER BY ts DESC, rowid DESC LIMIT 1
    )
    WHERE b.networkId = ? AND b.kind IN ('channel','query') AND b.isOpen = 1 AND b.targetKey IS NOT NULL`)
    .all<HistoryTarget>(networkId);
  return { position, targets };
};

export const saveHistoryPosition = (db: SqliteDb, networkId: string, { through, nick }: HistoryPosition) => {
  // A connection can be disposed after its network has already been removed.
  db.prepare(`INSERT INTO history_positions (networkId, through, nick)
    SELECT id, ?, ? FROM networks WHERE id = ?
    ON CONFLICT(networkId) DO UPDATE SET through = excluded.through, nick = excluded.nick`)
    .run(through, nick, networkId);
};

type Change = { buffer: BufferState; open: boolean; messages: ChatMessage[] };

// A bouncer can supply server-time without msgid. Match *occurrences* so two
// identical lines in one millisecond stay distinct, even across a restart.
const pageDuplicates = (db: SqliteDb) => {
  const seenIds = new Set<string>();
  const byId = db.prepare('SELECT 1 FROM messages WHERE id = ?');
  const remaining = new Map<string, number>();
  const matches = db.prepare(`SELECT count(*) AS total FROM messages
    WHERE bufferId = ? AND ts = ? AND nick IS ? AND kind = ? AND body = ? AND importBatchId IS NULL`);
  return (message: MessageInput, channelId?: string) => {
    if (isTaggedMessageId(message.id)) {
      if (seenIds.has(message.id) || byId.get(message.id)) return true;
      seenIds.add(message.id);
      return false;
    }
    const { ts, nick, kind, body } = message;
    const bufferId = channelId ?? getMessageBufferId(db, message.networkId, message.target, message.self ? null : message.senderIdentity);
    const key = JSON.stringify([message.target, ts, nick, kind, body]);
    const count = remaining.get(key) ?? (bufferId
      ? matches.get<{ total: number }>(bufferId, ts, nick, kind, body)!.total : 0);
    remaining.set(key, Math.max(0, count - 1));
    return count > 0;
  };
};

export const appendHistoryPage = (db: SqliteDb, page: HistoryPage): Change[] => runInTransaction(db, () => {
  const { networkId, currentNick, altNicks, missed } = page;
  const target = page.messages[0]?.target;
  if (!target || target === 'server') return [];
  const channel = isServerChannel(target, getServerRules(db, networkId));
  const channelId = channel ? getStoredBufferByTarget(db, networkId, target)?.id : undefined;
  const duplicate = pageDuplicates(db);
  const fresh = page.messages.filter(input =>
    input.networkId === networkId && input.target === target && input.importBatchId == null
    && ['line', 'action', 'notice'].includes(input.kind) && !duplicate(input, channelId));
  if (!fresh.length) return [];
  const changes = new Map<string, ChatMessage[]>();
  const muted = listMutedNicks(db, networkId);
  const isMuted = (message: MessageInput) =>
    isUserMuted(muted, resolveMutedTarget(networkId, message.nick, message.senderIdentity));
  // A new private batch can start with one of our own messages. Resolve its
  // peer before writing either direction so both share one conversation.
  if (missed && !channel && !getStoredBufferByTarget(db, networkId, target)) {
    const peer = fresh.find(message => !message.self);
    if (!getMessageBufferId(db, networkId, target, peer?.senderIdentity)) {
      upsertQueryBuffer(db, { networkId, target, kind: 'query', peerIdentity: peer?.senderIdentity,
        peerIdentitySource: 'message', isOpen: !peer || !isMuted(peer) });
    }
  }
  for (const input of fresh) {
    const message: MessageInput = { ...input, historical: true, delivery: 'server-history' };
    const saved = appendMessage(db, message, id => getMessageById(db, id), channelId,
      { currentNick, altNicks, messageMuted: isMuted(message), missed });
    const rows = changes.get(saved.bufferId) ?? [];
    rows.push(saved);
    changes.set(saved.bufferId, rows);
  }
  const visibility = db.prepare('SELECT isOpen FROM buffers WHERE id = ?');
  return Array.from(changes, ([id, messages]) => ({
    buffer: getBuffer(db, id)!, messages, open: Boolean(visibility.get<{ isOpen: number }>(id)?.isOpen),
  }));
});
