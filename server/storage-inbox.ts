import type { InboxItem, InboxPage, InboxQuery } from '../shared/protocol-inbox.js';
import { messageColumns } from './storage-message-shared.js';
import type { SqliteDb } from './storage-sqlite.js';
import type { MessageRow } from './storage-types.js';
import { toMessage } from './storage-utils.js';

type InboxRow = MessageRow & {
  sortTs: number;
  networkName: string;
  conversation: InboxItem['conversation'];
  reason: 'direct' | 'mention' | null;
  keyword: string | null;
};

export const countInboxUnread = (db: SqliteDb) =>
  db.prepare('SELECT count(*) AS total FROM inbox_unread')
    .get<{ total: number }>()!.total;

const unreadFilters = {
  unread: '1',
  // A pinned unread message comes from the saved list once, at its pin time.
  all: 'NOT EXISTS (SELECT 1 FROM messages p WHERE p.id = i.messageId AND p.pinnedAt IS NOT NULL)',
  direct: "i.reason = 'direct'",
  mentions: "i.reason = 'mention'",
  keywords: 'i.keyword IS NOT NULL',
};

// Page by timestamp and stable message ID. The cursor continues to work after
// the previous item is read, unpinned or deleted. Fetch bodies only for a page.
export const listInbox = (db: SqliteDb, { filter, before, limit }: InboxQuery): InboxPage => {
  // Count across all pages. A keyword can also be a mention or a private
  // message, so the unread total must come from the distinct message IDs.
  const counts = db.prepare(`
    SELECT (SELECT count(*) FROM inbox_unread) AS unread,
      (SELECT count(*) FROM inbox_unread WHERE reason = 'direct') AS direct,
      (SELECT count(*) FROM inbox_unread WHERE reason = 'mention') AS mentions,
      (SELECT count(*) FROM inbox_unread WHERE keyword IS NOT NULL) AS keywords,
      (SELECT count(*) FROM messages WHERE pinnedAt IS NOT NULL) AS saved
  `).get<InboxPage['counts']>()!;

  const sources: string[] = [];
  const args: (string | number)[] = [];
  const cursor = (time: string, id: string) => {
    if (!before) return '';
    args.push(before.ts, before.id);
    return `AND (${time}, ${id}) < (?, ?)`;
  };
  if (filter !== 'saved') {
    sources.push(`SELECT i.messageId AS id, i.messageTs AS sortTs FROM inbox_unread i
      WHERE ${unreadFilters[filter]} ${cursor('i.messageTs', 'i.messageId')}`);
  }
  if (filter === 'saved' || filter === 'all') {
    sources.push(`SELECT id, pinnedAt AS sortTs FROM messages
      WHERE pinnedAt IS NOT NULL ${cursor('pinnedAt', 'id')}`);
  }

  const rows = db.prepare(`
    WITH page AS MATERIALIZED (
      ${sources.join(' UNION ALL ')}
      ORDER BY sortTs DESC, id DESC LIMIT ?
    )
    SELECT ${messageColumns}, page.sortTs, n.name AS networkName, b.kind AS conversation,
      i.reason, i.keyword
    FROM page CROSS JOIN messages m ON m.id = page.id
    JOIN buffers b ON b.id = m.bufferId JOIN networks n ON n.id = b.networkId
    LEFT JOIN inbox_unread i ON i.messageId = m.id
    ORDER BY page.sortTs DESC, page.id DESC
  `).all<InboxRow>(...args, limit + 1);
  const last = rows[limit - 1];
  return {
    items: rows.slice(0, limit).map(row => ({
      message: toMessage(row),
      networkName: row.networkName,
      conversation: row.conversation,
      direct: row.reason === 'direct',
      mention: row.reason === 'mention',
      keyword: row.keyword,
    })),
    next: rows.length > limit && last ? { ts: last.sortTs, id: last.id } : null,
    unreadCount: counts.unread,
    counts,
  };
};
