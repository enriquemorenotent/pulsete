import { randomUUID } from 'node:crypto';
import type { OutgoingMessage } from '../shared/protocol-preferences.js';
import { badRequest } from './app-error.js';
import { runInTransaction } from './storage-db.js';
import type { SqliteDb } from './storage-sqlite.js';

export const outgoingSchemaVersion = 48;
export const outgoingSchema = `
  CREATE TABLE IF NOT EXISTS outgoing_messages (
    id TEXT PRIMARY KEY,
    bufferId TEXT NOT NULL REFERENCES buffers(id) ON DELETE CASCADE,
    targetBufferId TEXT,
    target TEXT NOT NULL,
    body TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('message', 'action')),
    createdAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_outgoing_buffer ON outgoing_messages(bufferId);
`;

type StoredSend = Omit<OutgoingMessage, 'state'> & { bufferId: string; targetBufferId: string | null };

// Only this process knows which writes are still waiting for a reply. After
// a crash, restart or backup restore every remaining row is unconfirmed.
export class StorageOutgoingMessages {
  private readonly waiting = new Set<string>();

  constructor(private readonly db: SqliteDb) {}

  *list(bufferId?: string) {
    const filter = bufferId === undefined ? '' : 'WHERE o.bufferId = ?';
    const rows = this.db.prepare(`
      SELECT o.id, o.bufferId, b.networkId, o.target, o.kind, o.body, o.createdAt
      FROM outgoing_messages o JOIN buffers b ON b.id = o.bufferId ${filter}
      ORDER BY o.createdAt, o.rowid
    `).iterate<Omit<StoredSend, 'targetBufferId'> & { networkId: string }>(...(bufferId === undefined ? [] : [bufferId]));
    for (const { bufferId, networkId, ...row } of rows) {
      const state = this.waiting.has(row.id) ? 'sending' : 'unconfirmed';
      yield { bufferId, networkId, message: { ...row, state } satisfies OutgoingMessage };
    }
  }

  unconfirmed(bufferId: string, id: string) {
    if (this.waiting.has(id)) return null;
    return this.db.prepare('SELECT * FROM outgoing_messages WHERE bufferId = ? AND id = ?')
      .get<StoredSend>(bufferId, id) ?? null;
  }

  begin(input: Omit<StoredSend, 'id' | 'createdAt'>, previousId?: string) {
    const id = randomUUID();
    const { bufferId, targetBufferId, target, body, kind } = input;
    // Replace the attempt ID atomically. Double clicks and late replies for
    // the original attempt must never operate on its replacement.
    if (previousId) {
      if (this.waiting.has(previousId) || !this.db.prepare(`
        UPDATE outgoing_messages SET id = ?, createdAt = ? WHERE bufferId = ? AND id = ?
      `).run(id, Date.now(), bufferId, previousId).changes) {
        throw badRequest('This message is no longer available for retry.');
      }
    } else {
      this.db.prepare(`INSERT INTO outgoing_messages (id, bufferId, targetBufferId, target, body, kind, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, bufferId, targetBufferId, target, body, kind, Date.now());
    }
    this.waiting.add(id);
    return id;
  }

  settle(id: string, outcome: 'confirmed' | 'unknown' | 'failed' | 'dismissed') {
    this.waiting.delete(id);
    const query = outcome === 'unknown'
      ? 'SELECT bufferId FROM outgoing_messages WHERE id = ?'
      : 'DELETE FROM outgoing_messages WHERE id = ? RETURNING bufferId';
    return this.db.prepare(query).get<{ bufferId: string }>(id)?.bufferId;
  }

  edit(bufferId: string, id: string, body: string) {
    // Move the text to its own editable slot, leaving any newer draft alone.
    runInTransaction(this.db, () => {
      if (!this.unconfirmed(bufferId, id)) throw badRequest('This message has already been resolved.');
      this.db.prepare('INSERT INTO recovered_drafts (id, bufferId, body, updatedAt) VALUES (?, ?, ?, ?)')
        .run(id, bufferId, body, Date.now());
      this.db.prepare('DELETE FROM outgoing_messages WHERE id = ?').run(id);
    });
  }
}
