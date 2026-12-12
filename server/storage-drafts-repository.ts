import {
  maxDraftCharacters,
  type BufferDraft,
} from '../shared/protocol-preferences.js';
import { badRequest } from './app-error.js';
import { StorageOutgoingMessages } from './storage-outgoing-messages.js';
import type { SqliteDb } from './storage-sqlite.js';

export class StorageDraftsRepository {
  readonly outgoing: StorageOutgoingMessages;

  constructor(private readonly db: SqliteDb) {
    this.outgoing = new StorageOutgoingMessages(db);
  }

  list(): BufferDraft[] {
    return [...this.read().values()].sort((a, b) => a.updatedAt - b.updatedAt);
  }

  get(bufferId: string): BufferDraft | null {
    return this.read(bufferId).get(bufferId) ?? null;
  }

  // A chat can still have recovered text after its primary draft was sent.
  private read(bufferId?: string) {
    const filter = bufferId === undefined ? '' : 'WHERE d.bufferId = ?';
    const args = bufferId === undefined ? [] : [bufferId];
    const drafts = new Map<string, BufferDraft>();
    for (const draft of this.db.prepare(`
      SELECT d.bufferId, b.networkId, d.body, d.updatedAt
      FROM buffer_drafts d JOIN buffers b ON b.id = d.bufferId ${filter}
    `).iterate<BufferDraft>(...args)) {
      drafts.set(draft.bufferId, draft);
    }
    for (const row of this.db.prepare(`
      SELECT d.id, d.bufferId, b.networkId, d.body, d.updatedAt
      FROM recovered_drafts d JOIN buffers b ON b.id = d.bufferId ${filter}
      ORDER BY d.rowid
    `).iterate<BufferDraft & { id: string }>(...args)) {
      const { id, body, bufferId, networkId, updatedAt } = row;
      const draft = drafts.get(bufferId) ?? { bufferId, networkId, updatedAt, body: '' };
      (draft.recovered ??= []).push({ id, body });
      draft.updatedAt = Math.max(draft.updatedAt, updatedAt);
      drafts.set(bufferId, draft);
    }
    for (const { bufferId: id, networkId, message } of this.outgoing.list(bufferId)) {
      const draft: BufferDraft = drafts.get(id) ?? { bufferId: id, networkId, updatedAt: message.createdAt, body: '' };
      (draft.outgoing ??= []).push(message);
      draft.updatedAt = Math.max(draft.updatedAt, message.createdAt);
      drafts.set(id, draft);
    }
    return drafts;
  }

  save(bufferId: string, body: string, recoveryId?: string): BufferDraft | null {
    if (body.length > maxDraftCharacters) {
      throw new RangeError('Draft is too long');
    }
    if (recoveryId) {
      if (body) {
        const result = this.db.prepare(`INSERT INTO recovered_drafts (id, bufferId, body, updatedAt)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET body = excluded.body, updatedAt = excluded.updatedAt
          WHERE recovered_drafts.bufferId = excluded.bufferId`).run(recoveryId, bufferId, body, Date.now());
        if (!result.changes) throw badRequest('Recovered draft belongs to another conversation');
      } else {
        this.db.prepare('DELETE FROM recovered_drafts WHERE bufferId = ? AND id = ?').run(bufferId, recoveryId);
      }
    } else if (!body) {
      this.db.prepare('DELETE FROM buffer_drafts WHERE bufferId = ?').run(bufferId);
    } else {
      this.db.prepare(`INSERT INTO buffer_drafts (bufferId, body, updatedAt)
        VALUES (?, ?, ?)
        ON CONFLICT(bufferId) DO UPDATE SET body = excluded.body, updatedAt = excluded.updatedAt`)
        .run(bufferId, body, Date.now());
    }
    return this.get(bufferId);
  }
}
