import type WebSocket from 'ws';
import type { PickDccFile } from '../shared/dcc.js';
import { appSnapshotSchema } from '../shared/protocol-app.js';
import type { ClientMessage } from '../shared/protocol-messages.js';
import { badRequest, serviceUnavailable } from './app-error.js';
import { createRuntime, type Runtime, type RuntimeHttpApi } from './runtime.js';
import { Storage } from './storage.js';
import {
  prepareStorageBackupRestore,
  type PreparedStorageRestore,
} from './storage-backup.js';
import { resolveAppPaths, type AppPaths } from './app-paths.js';
import type { RuntimeWebSocketApi } from './runtime-service-types.js';
import type { BackupHttpApi } from './http-types.js';

export class RuntimeHost {
  private readonly paths: AppPaths;
  private storage: Storage;
  private readonly pickDccFile?: PickDccFile;
  private runtime: Runtime;
  private backupRunning = false;
  private closed = false;
  readonly http: RuntimeHttpApi & { backups: BackupHttpApi };
  readonly ws: RuntimeWebSocketApi;

  constructor(paths: AppPaths | string, options: { seedDefaultNetworks?: boolean; pickDccFile?: PickDccFile } = {}) {
    this.pickDccFile = options.pickDccFile;
    this.paths = typeof paths === 'string' ? resolveAppPaths({ databasePath: paths }) : paths;
    const current = this.openRuntime(this.paths, options.seedDefaultNetworks);
    this.storage = current.storage;
    this.runtime = current.runtime;
    this.http = this.createHttpApi();
    this.ws = this.createWebSocketApi();
  }

  currentStorage() {
    return this.storage;
  }

  resumeOnStartup() {
    this.runtime.sessions.resumeOnStartup();
  }

  networkAvailable() {
    this.runtime.sessions.networkAvailable();
  }

  close() {
    this.closed = true;
    this.closeOpenedRuntime({ runtime: this.runtime, storage: this.storage });
  }

  private openRuntime(paths = this.paths, seedDefaultNetworks = false) {
    const storage = new Storage(paths, { seedDefaultNetworks });
    try {
      return {
        runtime: createRuntime(storage, this.pickDccFile),
        storage,
      };
    } catch (error) {
      storage.close();
      throw error;
    }
  }

  private async runBackup<T>(action: () => Promise<T>): Promise<T> {
    if (this.closed) throw serviceUnavailable('Pulsete is closing.');
    if (this.backupRunning) throw serviceUnavailable('Another backup operation is in progress.');
    this.backupRunning = true;
    try {
      return await action();
    } finally {
      this.backupRunning = false;
    }
  }

  private async checkedBackup(backupContent: Buffer, password?: string) {
    const prepared = await prepareStorageBackupRestore({ backupContent, password, paths: this.paths });
    try {
      if (this.closed) throw serviceUnavailable('Pulsete is closing.');
      this.validateRestoreCandidate(prepared);
      return prepared;
    } catch (error) {
      prepared.dispose();
      throw error;
    }
  }

  private async restore(backupContent: Buffer, password?: string) {
    const prepared = await this.checkedBackup(backupContent, password);
    try {
      const replacement = prepared.stageReplacement();
      try {
        this.closeOpenedRuntime({ runtime: this.runtime, storage: this.storage });
        let current: ReturnType<RuntimeHost['openRuntime']> | null = null;
        try {
          replacement.activate();
          current = this.openRuntime();
          this.assertRuntimeHealthy(current);
          replacement.commit();
          this.storage = current.storage;
          this.runtime = current.runtime;
          current = null;
        } catch (error) {
          if (current) {
            this.closeOpenedRuntime(current);
          }
          replacement.rollback();
          const previous = this.openRuntime();
          this.storage = previous.storage;
          this.runtime = previous.runtime;
          throw error;
        }
      } finally {
        replacement.dispose();
      }
      return { browserPreferences: prepared.browserPreferences };
    } finally {
      prepared.dispose();
    }
  }

  private validateRestoreCandidate(prepared: PreparedStorageRestore) {
    try {
      const candidate = this.openRuntime(prepared.paths);
      try {
        // Import workspace settings and history, never a backup's live session.
        candidate.storage.session.clear();
        this.assertRuntimeHealthy(candidate);
      } finally {
        this.closeOpenedRuntime(candidate);
      }
      prepared.validateDatabase();
    } catch {
      throw badRequest('Invalid backup database');
    }
  }

  private assertRuntimeHealthy(current: ReturnType<RuntimeHost['openRuntime']>) {
    current.storage.verifySavedCredentials();
    appSnapshotSchema.parse(current.runtime.ws.snapshot());
  }

  private closeOpenedRuntime(current: ReturnType<RuntimeHost['openRuntime']>) {
    current.runtime.gateway.close();
    current.storage.close();
  }

  private createHttpApi(): RuntimeHost['http'] {
    const host = this;
    return {
      get dcc() { return host.runtime.http.dcc; },
      assistant: {
        ask: (bufferId, request, signal, options) => this.runtime.http.assistant.ask(bufferId, request, signal, options),
        suggestReply: (bufferId, messageId, signal) => this.runtime.http.assistant.suggestReply(bufferId, messageId, signal),
        clear: (bufferId, token, sessionId) => this.runtime.http.assistant.clear?.(bufferId, token, sessionId),
        startLogin: () => this.runtime.http.assistant.startLogin(),
        status: () => this.runtime.http.assistant.status(),
        indexProgress: () => this.runtime.http.assistant.indexProgress(),
      },
      networks: {
        getAccountImage: (id, url) => this.runtime.http.networks.getAccountImage(id, url),
        saveAccountImage: (id, url, type, data) => this.runtime.http.networks.saveAccountImage(id, url, type, data),
        list: () => this.runtime.http.networks.list(),
        save: (data, networkId) => this.runtime.http.networks.save(data, networkId),
        update: (data, networkId) => this.runtime.http.networks.update(data, networkId),
        duplicate: (networkId) => this.runtime.http.networks.duplicate(networkId),
        remove: (networkId) => this.runtime.http.networks.remove(networkId),
        close: (networkId) => this.runtime.http.networks.close(networkId),
        connect: (networkId) => this.runtime.http.networks.connect(networkId),
        disconnect: (networkId) => this.runtime.http.networks.disconnect(networkId),
      },
      buffers: {
        joinChannel: (networkId, channel, sourceBufferId) =>
          this.runtime.http.buffers.joinChannel(networkId, channel, sourceBufferId),
        openQuery: (networkId, target, peerIdentity) =>
          this.runtime.http.buffers.openQuery(networkId, target, peerIdentity),
        close: (bufferId) => this.runtime.http.buffers.close(bufferId),
        clearHistory: (bufferId) => this.runtime.http.buffers.clearHistory(bufferId),
        markRead: (bufferId, expected) => this.runtime.http.buffers.markRead(bufferId, expected),
        markMessageRead: (bufferId, messageId) => this.runtime.http.buffers.markMessageRead(bufferId, messageId),
        saveNotes: (bufferId, notes) => this.runtime.http.buffers.saveNotes(bufferId, notes),
        history: (bufferId, limit, beforeMessageId) =>
          this.runtime.http.buffers.history(bufferId, limit, beforeMessageId),
        searchHistory: (bufferId, query, limit) =>
          this.runtime.http.buffers.searchHistory(bufferId, query, limit),
        exportHistory: (bufferId) => this.runtime.http.buffers.exportHistory(bufferId),
        listPinnedMessages: (bufferId) => this.runtime.http.buffers.listPinnedMessages(bufferId),
        listInbox: (query) => this.runtime.http.buffers.listInbox(query),
        setMessagePinned: (bufferId, messageId, pinned) =>
          this.runtime.http.buffers.setMessagePinned(bufferId, messageId, pinned),
        pinnedMessageHistoryWindow: (bufferId, messageId) =>
          this.runtime.http.buffers.pinnedMessageHistoryWindow(bufferId, messageId),
      },
      logs: {
        window: (bufferId, messageId) => this.runtime.http.logs.window(bufferId, messageId),
        listSources: (filters, limit) => this.runtime.http.logs.listSources(filters, limit),
        search: (query, limit, filters) => this.runtime.http.logs.search(query, limit, filters),
      },
      friends: {
        onlinePercentages: () => this.runtime.http.friends.onlinePercentages(),
        activity: (friendId) => this.runtime.http.friends.activity(friendId),
        add: (nick) => this.runtime.http.friends.add(nick),
        remove: (friendId) => this.runtime.http.friends.remove(friendId),
      },
      nickEmojis: {
        save: (networkId, nick, emoji, identity) =>
          this.runtime.http.nickEmojis.save(networkId, nick, emoji, identity),
      },
      mutedNicks: {
        add: (networkId, nick, identity) => this.runtime.http.mutedNicks.add(networkId, nick, identity),
        remove: (mutedNickId) => this.runtime.http.mutedNicks.remove(mutedNickId),
      },
      preferences: {
        update: (patch) => this.runtime.http.preferences.update(patch),
        importLegacy: (patch, avatars) => this.runtime.http.preferences.importLegacy(patch, avatars),
      },
      drafts: {
        save: (bufferId, body, recoveryId) => this.runtime.http.drafts.save(bufferId, body, recoveryId),
      },
      avatarOverrides: {
        upsert: (input) => this.runtime.http.avatarOverrides.upsert(input),
        remove: (id) => this.runtime.http.avatarOverrides.remove(id),
        source: (id) => this.runtime.http.avatarOverrides.source(id),
      },
      backups: {
        export: (browserPreferences, password) => this.runBackup(async () => {
          const file = await this.storage.exportBackup(browserPreferences, password);
          // Open the actual encrypted file via the import path, without staging any replacement.
          const verified = await this.checkedBackup(file.content, password);
          verified.dispose();
          return file;
        }),
        import: (content, password) => this.runBackup(() => this.restore(content, password)),
      },
    };
  }

  private createWebSocketApi(): RuntimeWebSocketApi {
    return {
      attachSocket: (ws: WebSocket) => this.runtime.ws.attachSocket(ws),
      detachSocket: (ws: WebSocket) => this.runtime.ws.detachSocket(ws),
      snapshot: () => this.runtime.ws.snapshot(),
      handleMessage: (ws: WebSocket, message: ClientMessage) =>
        this.runtime.ws.handleMessage(ws, message),
    };
  }
}
