import { inboxKeywordPattern, inboxMessageText } from '../shared/inbox-keywords.js';
import { inboxKeywordsSchema } from '../shared/protocol-inbox.js';
import type { SqliteDb, SqliteStatement } from './storage-sqlite.js';
import type { MessageInput } from './storage-types.js';

export const createKeywordMatcher = (keywords: readonly string[]) => {
  const pattern = inboxKeywordPattern(keywords);
  return (body: string) => pattern ? inboxMessageText(body).matchAll(pattern).next().value?.[0] ?? null : null;
};

type KeywordReader = {
  query: SqliteStatement;
  stored: string | null;
  match: ReturnType<typeof createKeywordMatcher>;
};
const readers = new WeakMap<SqliteDb, KeywordReader>();

// Compare the persisted list, including after a transaction rolls back. Compile
// the expression only when the list changes, not for each incoming message.
const readMatcher = (db: SqliteDb) => {
  let reader = readers.get(db);
  if (!reader) {
    reader = {
      query: db.prepare(`SELECT CASE WHEN json_valid(value) THEN value -> '$.inboxKeywords' END AS terms
        FROM workspace_preferences WHERE id = 1`),
      stored: null,
      match: createKeywordMatcher([]),
    };
    readers.set(db, reader);
  }
  const terms = reader.query.get<{ terms: string | null }>()?.terms ?? null;
  if (reader.stored !== terms) {
    const parsed = inboxKeywordsSchema.safeParse(terms ? JSON.parse(terms) : []);
    reader.match = createKeywordMatcher(parsed.success ? parsed.data : []);
    reader.stored = terms;
  }
  return reader.match;
};

export const recordInboxKeyword = (db: SqliteDb, message: MessageInput) => {
  if (message.target === 'server' || message.importBatchId != null || !['line', 'action', 'notice'].includes(message.kind)) return;
  const keyword = readMatcher(db)(message.body);
  if (keyword) db.prepare('UPDATE unread_messages SET keyword = ? WHERE messageId = ?').run(keyword, message.id);
};

export const refreshInboxKeywords = (db: SqliteDb, keywords: string[]) => {
  if (!keywords.length) {
    db.exec('UPDATE unread_messages SET keyword = NULL WHERE keyword IS NOT NULL');
    return;
  }
  const match = createKeywordMatcher(keywords);
  const update = db.prepare('UPDATE unread_messages SET keyword = ? WHERE messageId = ?');
  // Walk only unread messages. Muted rows can become visible again later.
  const scan = db.prepare(`SELECT u.rowid, u.messageId, u.keyword, m.body
    FROM unread_messages u CROSS JOIN messages m ON m.id = u.messageId
    JOIN buffers b ON b.id = u.bufferId
    WHERE u.rowid > ? AND b.kind IN ('channel','query') AND m.kind IN ('line','action','notice') AND m.importBatchId IS NULL
    ORDER BY u.rowid LIMIT 500`);
  let cursor = 0;
  while (true) {
    const rows = scan.all<{ rowid: number; messageId: string; keyword: string | null; body: string }>(cursor);
    if (!rows.length) break;
    for (const row of rows) {
      const next = match(row.body);
      if (next !== row.keyword) update.run(next, row.messageId);
      cursor = row.rowid;
    }
  }
};
