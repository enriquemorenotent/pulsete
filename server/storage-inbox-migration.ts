import { ensureColumn } from './storage-migration-helpers.js';
import type { SqliteDb } from './storage-sqlite.js';

export const inboxSchemaVersion = 45;

// Keep an ordered set of visible message IDs. This lets the toolbar count
// matches without scanning the transcript (or even the full unread ledger)
// on every IRC event. Reading or deleting a message cascades from the ledger.
const eligible = `SELECT u.messageId, u.messageTs,
    CASE WHEN u.priority = 1 THEN CASE b.kind WHEN 'query' THEN 'direct' ELSE 'mention' END END,
    u.keyword
  FROM unread_messages u CROSS JOIN messages m ON m.id = u.messageId
  JOIN buffers b ON b.id = u.bufferId
  WHERE u.muted = 0 AND (u.priority = 1 OR u.keyword IS NOT NULL)
    AND b.kind IN ('query','channel')
    AND m.importBatchId IS NULL AND m.kind IN ('line','action','notice')`;

export const migrateInbox = (db: SqliteDb) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    ensureColumn(db, 'unread_messages', 'keyword', 'TEXT');
    db.exec(`
      CREATE TABLE IF NOT EXISTS inbox_unread (
        messageId TEXT PRIMARY KEY REFERENCES unread_messages(messageId) ON DELETE CASCADE,
        messageTs INTEGER NOT NULL,
        reason TEXT,
        keyword TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_inbox_unread ON inbox_unread(messageTs, messageId);
      CREATE INDEX IF NOT EXISTS idx_inbox_reason ON inbox_unread(reason, messageTs, messageId);
      CREATE INDEX IF NOT EXISTS idx_inbox_keywords ON inbox_unread(messageTs, messageId) WHERE keyword IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_inbox_saved ON messages(pinnedAt, id) WHERE pinnedAt IS NOT NULL;
      DELETE FROM inbox_unread;
      INSERT INTO inbox_unread ${eligible};
      CREATE TRIGGER IF NOT EXISTS inbox_insert AFTER INSERT ON unread_messages
        WHEN NEW.priority = 1 OR NEW.keyword IS NOT NULL BEGIN
        INSERT INTO inbox_unread ${eligible} AND u.messageId = NEW.messageId;
      END;
      CREATE TRIGGER IF NOT EXISTS inbox_update AFTER UPDATE OF bufferId, priority, muted, keyword ON unread_messages BEGIN
        DELETE FROM inbox_unread WHERE messageId = OLD.messageId;
        INSERT INTO inbox_unread ${eligible} AND u.messageId = NEW.messageId;
      END;
    `);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
};
