import type { SqliteDb } from './storage-sqlite.js';

const getDraft = (db: SqliteDb, bufferId: string) => db.prepare(
  'SELECT body FROM buffer_drafts WHERE bufferId = ?',
).get<{ body: string }>(bufferId)?.body ?? '';

// Two distinct drafts cannot share one editor without changing what would be
// sent. Keep both conversations instead of choosing or combining their drafts.
export const queryDraftsConflict = (db: SqliteDb, leftId: string, rightId: string) => {
  const left = getDraft(db, leftId);
  const right = getDraft(db, rightId);
  return !!left && !!right && left !== right;
};

export const preserveQueryDraft = (db: SqliteDb, fromId: string, toId: string) => {
  db.prepare('UPDATE outgoing_messages SET bufferId = ? WHERE bufferId = ?').run(toId, fromId);
  db.prepare('UPDATE outgoing_messages SET targetBufferId = ? WHERE targetBufferId = ?').run(toId, fromId);
  db.prepare('UPDATE recovered_drafts SET bufferId = ? WHERE bufferId = ?').run(toId, fromId);
  if (!getDraft(db, toId)) {
    db.prepare("DELETE FROM buffer_drafts WHERE bufferId = ? AND body = ''").run(toId);
    db.prepare('UPDATE buffer_drafts SET bufferId = ? WHERE bufferId = ?').run(toId, fromId);
  }
};
