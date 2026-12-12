import type { SqliteDb } from './storage-sqlite.js';
import type { MessagePage, MessageRow, MessageWindowPage } from './storage-types.js';
import {
  emptyMessagePage,
  getMessageBufferId,
  getMessageCursor,
  hydrateMessages,
  messageColumns,
  messageJoin,
  type MessageCursor,
} from './storage-message-shared.js';

export const getMessageById = (db: SqliteDb, messageId: string) => {
  const row = db.prepare(`SELECT ${messageColumns} ${messageJoin} WHERE m.id = ?`).get(messageId) as MessageRow | undefined;
  return row ? hydrateMessages(db, [row])[0] ?? null : null;
};

export const listMessages = (db: SqliteDb, networkId: string, target: string, limit = 200) => {
  const bufferId = getMessageBufferId(db, networkId, target);
  return bufferId ? selectMessages(db, bufferId, limit) : [];
};

export const listMessagePage = (
  db: SqliteDb,
  networkId: string,
  target: string,
  limit = 200,
  beforeMessageId?: string,
): MessagePage => {
  const bufferId = getMessageBufferId(db, networkId, target);
  if (!bufferId) {
    return emptyMessagePage;
  }
  const cursor = beforeMessageId ? (getMessageCursor(db, beforeMessageId) ?? null) : null;
  return beforeMessageId && (!cursor || cursor.bufferId !== bufferId)
    ? emptyMessagePage
    : selectMessagePage(db, bufferId, limit, cursor);
};

export const listAllMessages = (db: SqliteDb, networkId: string, target: string) => {
  const bufferId = getMessageBufferId(db, networkId, target);
  return bufferId ? selectMessages(db, bufferId) : [];
};

export const listOpeningMessages = (db: SqliteDb, networkId: string, target: string, limit = 200) => {
  const bufferId = getMessageBufferId(db, networkId, target);
  if (!bufferId) {
    return [];
  }
  const rows = db.prepare(`
    SELECT ${messageColumns}
    ${messageJoin}
    WHERE m.bufferId = ?
    ORDER BY m.ts ASC, m.rowid ASC
    LIMIT ?
  `).all(bufferId, limit) as MessageRow[];
  return hydrateMessages(db, rows);
};

export const listRecentMessagesForBuffer = (db: SqliteDb, networkId: string, target: string, limit = 200) =>
  listMessages(db, networkId, target, limit);

export const listRecentMessagesForBufferIds = (
  db: SqliteDb,
  bufferIds: readonly string[],
  limit = 200,
  totalLimit = Infinity,
) => {
  if (!bufferIds.length || limit <= 0 || totalLimit <= 0) return [];
  // Read only the indexed timestamps to prioritize active conversations.
  // Full message bodies are fetched only while the client can retain them.
  const ids = bufferIds.length * limit <= totalLimit ? bufferIds : db.prepare(`
    SELECT ids.value AS id
    FROM json_each(?) AS ids
    ORDER BY (SELECT ts FROM messages WHERE bufferId = ids.value ORDER BY ts DESC LIMIT 1) DESC,
      ids.value DESC
    LIMIT ?
  `).all<{ id: string }>(JSON.stringify(bufferIds), totalLimit).map(row => row.id);
  const recent = db.prepare(`
    SELECT ${messageColumns} ${messageJoin}
    WHERE m.bufferId = ?
    ORDER BY m.ts DESC, m.rowid DESC LIMIT ?
  `);
  const rows: MessageRow[] = [];
  for (const id of ids) {
    rows.push(...recent.all<MessageRow>(id, Math.min(limit, totalLimit - rows.length)).reverse());
    if (rows.length >= totalLimit) break;
  }
  return hydrateMessages(db, rows.sort((a, b) => a.ts - b.ts));
};

export const listLiveTextMessagesInArrivalOrder = (db: SqliteDb, bufferId: string, limit: number) => {
  // Incoming server-time and locally recorded sends can use different clocks.
  const rows = db.prepare(`
    SELECT ${messageColumns}
    ${messageJoin}
    WHERE b.isOpen = 1 AND m.bufferId = ? AND m.kind IN ('line', 'action', 'notice') AND m.delivery = 'live' AND m.importBatchId IS NULL
    ORDER BY m.rowid DESC
    LIMIT ?
  `).all(bufferId, limit) as MessageRow[];
  return hydrateMessages(db, rows).reverse();
};

export const getMessageWindow = (db: SqliteDb, messageId: string, before: number, after: number) => {
  const cursor = getMessageCursor(db, messageId);
  if (!cursor) {
    return [];
  }
  const beforeRows = db.prepare(`
    SELECT ${messageColumns} ${messageJoin}
    WHERE m.bufferId = ?
      AND (m.ts < ? OR (m.ts = ? AND m.rowid <= ?))
    ORDER BY m.ts DESC, m.rowid DESC LIMIT ?
  `).all(cursor.bufferId, cursor.ts, cursor.ts, cursor.rowid, before + 1) as MessageRow[];
  const afterRows = db.prepare(`
    SELECT ${messageColumns} ${messageJoin}
    WHERE m.bufferId = ?
      AND (m.ts > ? OR (m.ts = ? AND m.rowid > ?))
    ORDER BY m.ts ASC, m.rowid ASC LIMIT ?
  `).all(cursor.bufferId, cursor.ts, cursor.ts, cursor.rowid, after) as MessageRow[];
  return hydrateMessages(db, [...beforeRows.reverse(), ...afterRows]);
};

export const getMessageWindowPage = (
  db: SqliteDb,
  messageId: string,
  before: number,
  after: number,
): MessageWindowPage | null => {
  const cursor = getMessageCursor(db, messageId);
  if (!cursor) {
    return null;
  }
  const messages = getMessageWindow(db, messageId, before, after);
  const firstCursor = messages[0] ? getMessageCursor(db, messages[0].id) : null;
  const lastCursor = messages.at(-1) ? getMessageCursor(db, messages.at(-1)!.id) : null;
  if (!firstCursor || !lastCursor) {
    return null;
  }
  const boundaries = db.prepare(`
    SELECT
      EXISTS(
        SELECT 1 FROM messages
        WHERE bufferId = ?
          AND (ts < ? OR (ts = ? AND rowid < ?))
      ) AS hasOlder,
      EXISTS(
        SELECT 1 FROM messages
        WHERE bufferId = ?
          AND (ts > ? OR (ts = ? AND rowid > ?))
      ) AS hasNewer
  `).get(
    firstCursor.bufferId,
    firstCursor.ts,
    firstCursor.ts,
    firstCursor.rowid,
    lastCursor.bufferId,
    lastCursor.ts,
    lastCursor.ts,
    lastCursor.rowid,
  ) as { hasOlder: number; hasNewer: number };
  return {
    messages,
    hasMore: Boolean(boundaries.hasOlder),
    hasNewer: Boolean(boundaries.hasNewer),
  };
};

export const listRecentMessages = (db: SqliteDb, limit = 200) => {
  const rows = db.prepare(`
    SELECT ${messageColumns}
    ${messageJoin}
    ORDER BY m.ts DESC, m.rowid DESC
    LIMIT ?
  `).all(limit) as MessageRow[];
  return hydrateMessages(db, rows).reverse();
};

const selectMessages = (db: SqliteDb, bufferId: string, limit?: number) => {
  const limitClause = typeof limit === 'number' ? '\n    LIMIT ?' : '';
  const args = typeof limit === 'number' ? [bufferId, limit] : [bufferId];
  const rows = db.prepare(`
    SELECT ${messageColumns}
    ${messageJoin}
    WHERE m.bufferId = ?
    ORDER BY m.ts DESC, m.rowid DESC${limitClause}
  `).all(...args) as MessageRow[];
  return hydrateMessages(db, rows).reverse();
};

const selectMessagePage = (
  db: SqliteDb,
  bufferId: string,
  limit: number,
  before: MessageCursor | null,
): MessagePage => {
  const beforeClause = before ? '\n    AND (m.ts < ? OR (m.ts = ? AND m.rowid < ?))' : '';
  const args = before
    ? [bufferId, before.ts, before.ts, before.rowid, limit + 1]
    : [bufferId, limit + 1];
  const rows = db.prepare(`
    SELECT ${messageColumns}
    ${messageJoin}
    WHERE m.bufferId = ?${beforeClause}
    ORDER BY m.ts DESC, m.rowid DESC
    LIMIT ?
  `).all(...args) as MessageRow[];
  return {
    messages: hydrateMessages(db, rows.length > limit ? rows.slice(0, limit) : rows).reverse(),
    hasMore: rows.length > limit,
  };
};

export const listMessagePageByBufferId = (db: SqliteDb, bufferId: string, limit: number, beforeMessageId?: string): MessagePage => {
  const cursor = beforeMessageId ? getMessageCursor(db, beforeMessageId) : null;
  return beforeMessageId && (!cursor || cursor.bufferId !== bufferId) ? emptyMessagePage
    : selectMessagePage(db, bufferId, limit, cursor ?? null);
};
export const listAllMessagesForBuffer = (db: SqliteDb, bufferId: string) => selectMessages(db, bufferId);
