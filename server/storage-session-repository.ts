import type { SqliteDb } from './storage-sqlite.js';

export const sessionSchemaVersion = 47;
export const sessionSchema = `
  CREATE TABLE IF NOT EXISTS session_networks (
    networkId TEXT PRIMARY KEY REFERENCES networks(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS session_selection (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    bufferId TEXT NOT NULL REFERENCES buffers(id) ON DELETE CASCADE
  );

  -- Closing a network or conversation keeps its history. Forget the session
  -- entry at the same time, even if the renderer exits before selecting another.
  CREATE TRIGGER IF NOT EXISTS session_network_closed AFTER UPDATE OF workspaceOpen ON networks
    WHEN NEW.workspaceOpen = 0 AND OLD.workspaceOpen = 1
    BEGIN
      DELETE FROM session_networks WHERE networkId = NEW.id;
      DELETE FROM session_selection WHERE bufferId IN (SELECT id FROM buffers WHERE networkId = NEW.id);
    END;
  CREATE TRIGGER IF NOT EXISTS session_buffer_closed AFTER UPDATE OF isOpen ON buffers
    WHEN NEW.isOpen = 0 AND OLD.isOpen = 1
    BEGIN
      DELETE FROM session_selection WHERE bufferId = NEW.id;
    END;
`;

export class StorageSessionRepository {
  constructor(private readonly db: SqliteDb) {}

  clear() {
    this.db.exec('DELETE FROM session_networks; DELETE FROM session_selection');
  }

  networkIds() {
    return this.db.prepare(`SELECT networkId FROM session_networks
      JOIN networks ON networks.id = networkId WHERE workspaceOpen = 1`)
      .all<{ networkId: string }>().map(row => row.networkId);
  }

  setActive(networkId: string, active: boolean) {
    if (active) {
      this.db.prepare(`INSERT OR IGNORE INTO session_networks (networkId)
        SELECT id FROM networks WHERE id = ? AND workspaceOpen = 1`).run(networkId);
    } else {
      this.db.prepare('DELETE FROM session_networks WHERE networkId = ?').run(networkId);
    }
  }

  selectBuffer(bufferId: string) {
    this.db.prepare(`INSERT INTO session_selection (id, bufferId)
      SELECT 1, b.id FROM buffers b JOIN networks n ON n.id = b.networkId
      WHERE b.id = ? AND b.isOpen = 1 AND n.workspaceOpen = 1
      ON CONFLICT(id) DO UPDATE SET bufferId = excluded.bufferId
      WHERE bufferId <> excluded.bufferId`).run(bufferId);
  }

  selectedBufferId() {
    return this.db.prepare('SELECT bufferId FROM session_selection WHERE id = 1')
      .get<{ bufferId: string }>()?.bufferId;
  }
}
