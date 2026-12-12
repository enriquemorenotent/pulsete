import { getServerRules } from './storage-server-rules.js';
import { listMessagePageByBufferId, listAllMessagesForBuffer, listLiveTextMessagesInArrivalOrder } from './storage-message-queries.js';
import { refreshUnreadVisibility, type MessageAttention } from './storage-unread.js';
import type { SqliteDb } from './storage-sqlite.js';
import type { ChannelUserState } from '../shared/protocol-chat.js';
import {
  appendMessage,
  deleteMessages,
  deleteMessagesByIdPrefixes,
  getMessageWindow,
  getMessageWindowPage,
  getMessageById,
  listAllMessages,
  listOpeningMessages,
  listMessagePage,
  listMessages,
  listRecentMessagesForBuffer,
  listRecentMessagesForBufferIds,
  listRecentMessages,
  searchMessages,
  searchMessagesByBufferId,
} from './storage-messages.js';
import { assistantHistorySnapshot, queryAssistantHistory, readAssistantPassageMessages } from './storage-assistant-research.js';
import type { AssistantResearchAction } from './ai-assistant-research.js';
import { listAssistantHistory } from './storage-assistant-history.js';
import type { AssistantDateRange } from './ai-assistant-dates.js';
import { listLogSources } from './storage-log-sources.js';
import {
  deleteChannelByName,
  getBuffer,
  getBufferByTarget,
  getChannel,
  getChannelByName,
  getServerBuffer,
  listBuffers,
  listChannels,
  markBufferRead,
  removeBuffer,
  setBufferNotes,
  updateChannelTopic,
  updateChannelUsers,
  upsertBuffer,
  upsertChannel,
} from './storage-buffers.js';
import { runInTransaction } from './storage-db.js';
import {
  listQueryNickAliases,
  recordObservedQueryNickChange,
  upsertQueryBuffer,
  upsertQueryBufferWithMergeResult,
} from './storage-query-aliases.js';
import type { LogSourceKind } from '../shared/protocol-chat.js';
import type { BufferInput, ChannelInput, MessageInput, MessageSearchFilters } from './storage-types.js';
import type { NetworkUserIdentity } from '../shared/user-identity.js';
import { listPinnedMessages, setMessagePinned } from './storage-message-pins.js';
import { countInboxUnread, listInbox } from './storage-inbox.js';
import { appendHistoryPage, readHistoryPlan, saveHistoryPosition } from './storage-history-recovery.js';
import type { HistoryPage, HistoryPosition } from './history-recovery.js';
import type { InboxQuery } from '../shared/protocol-inbox.js';

export class StorageConversationsRepository {
  constructor(private readonly db: SqliteDb) {}

  getServerRules(networkId: string) { return getServerRules(this.db, networkId); }

  listBuffers(networkId?: string) {
    return listBuffers(this.db, networkId);
  }

  listChannels(networkId?: string) {
    return listChannels(this.db, networkId);
  }

  listQueryNickAliases(networkId?: string) {
    return listQueryNickAliases(this.db, networkId);
  }

  listLogSources(filters: {
    kind?: LogSourceKind;
    networkId?: string;
    q?: string;
  }, limit: number) {
    return listLogSources(this.db, filters, limit);
  }

  getBuffer(bufferId: string) {
    return getBuffer(this.db, bufferId);
  }

  getBufferByTarget(networkId: string, target: string) {
    return getBufferByTarget(this.db, networkId, target);
  }

  getServerBuffer(networkId: string) {
    return getServerBuffer(this.db, networkId);
  }

  getChannel(channelId: string) {
    return getChannel(this.db, channelId);
  }

  getChannelByName(networkId: string, name: string) {
    return getChannelByName(this.db, networkId, name);
  }

  markBufferRead(bufferId: string, input: { lastReadTs: number | null; lastReadMessageId: string | null }) {
    runInTransaction(this.db, () => markBufferRead(this.db, bufferId, input));
  }

  markMessageRead(bufferId: string, messageId: string) {
    this.db.prepare('DELETE FROM unread_messages WHERE bufferId = ? AND messageId = ?').run(bufferId, messageId);
  }

  removeBuffer(bufferId: string) {
    return removeBuffer(this.db, bufferId);
  }

  setBufferNotes(bufferId: string, notes: string) {
    return setBufferNotes(this.db, bufferId, notes);
  }

  deleteChannelByName(networkId: string, channelName: string) {
    deleteChannelByName(this.db, networkId, channelName);
  }

  updateChannelUsers(networkId: string, channelName: string, users: ChannelUserState[]) {
    updateChannelUsers(this.db, networkId, channelName, users);
  }

  updateChannelTopic(networkId: string, channelName: string, topic: string) {
    updateChannelTopic(this.db, networkId, channelName, topic);
  }

  getMessageById(messageId: string) {
    return getMessageById(this.db, messageId);
  }

  listMessages(networkId: string, target: string, limit?: number) {
    return listMessages(this.db, networkId, target, limit);
  }

  listMessagePageByBufferId(bufferId: string, limit: number, beforeMessageId?: string) {
    return listMessagePageByBufferId(this.db, bufferId, limit, beforeMessageId);
  }

  listAllMessagesForBuffer(bufferId: string) { return listAllMessagesForBuffer(this.db, bufferId); }

  deleteBufferMessages(bufferId: string) {
    const buffer = this.getBuffer(bufferId);
    return buffer ? runInTransaction(this.db, () => deleteMessages(this.db, buffer.networkId, buffer.target, bufferId)) : [];
  }

  listMessagePage(networkId: string, target: string, limit: number, beforeMessageId?: string) {
    return listMessagePage(this.db, networkId, target, limit, beforeMessageId);
  }

  assistantHistorySnapshot(bufferId: string, range: AssistantDateRange | null) {
    return assistantHistorySnapshot(this.db, bufferId, range);
  }

  queryAssistantHistory(bufferId: string, maxRowid: number, range: AssistantDateRange | null,
    action: Exclude<AssistantResearchAction, { action: 'done' }>) {
    return queryAssistantHistory(this.db, bufferId, maxRowid, range, action);
  }

  readAssistantPassageMessages(bufferId: string, maxRowid: number, range: AssistantDateRange | null, ids: readonly string[]) {
    return readAssistantPassageMessages(this.db, bufferId, maxRowid, range, ids);
  }

  listAssistantHistory(bufferId: string, limit: number, range: AssistantDateRange | null = null) {
    return listAssistantHistory(this.db, bufferId, limit, range);
  }

  listAllMessages(networkId: string, target: string) {
    return listAllMessages(this.db, networkId, target);
  }

  listOpeningMessages(networkId: string, target: string, limit: number) {
    return listOpeningMessages(this.db, networkId, target, limit);
  }

  listRecentMessagesForBuffer(networkId: string, target: string, limit: number) {
    return listRecentMessagesForBuffer(this.db, networkId, target, limit);
  }

  listRecentMessagesForBufferIds(bufferIds: readonly string[], limit: number, totalLimit?: number) {
    return listRecentMessagesForBufferIds(this.db, bufferIds, limit, totalLimit);
  }

  listLiveTextMessagesInArrivalOrder(bufferId: string, limit: number) {
    return listLiveTextMessagesInArrivalOrder(this.db, bufferId, limit);
  }

  searchMessagesByBufferId(bufferId: string, query: string, limit: number) {
    return searchMessagesByBufferId(this.db, bufferId, query, limit);
  }

  searchMessages(query: string, limit: number, filters?: MessageSearchFilters) {
    return searchMessages(this.db, query, limit, filters);
  }

  getMessageWindow(messageId: string, before: number, after: number) {
    return getMessageWindow(this.db, messageId, before, after);
  }

  getMessageWindowPage(messageId: string, before: number, after: number) {
    return getMessageWindowPage(this.db, messageId, before, after);
  }

  listInbox(query: InboxQuery) {
    return listInbox(this.db, query);
  }

  countInboxUnread() {
    return countInboxUnread(this.db);
  }

  historyPlan(networkId: string) {
    return readHistoryPlan(this.db, networkId);
  }

  checkpointHistory(networkId: string, position: HistoryPosition) {
    saveHistoryPosition(this.db, networkId, position);
  }

  appendHistoryPage(page: HistoryPage) {
    return appendHistoryPage(this.db, page);
  }

  listPinnedMessages(bufferId: string) {
    return listPinnedMessages(this.db, bufferId);
  }

  setMessagePinned(messageId: string, pinned: boolean, now?: number) {
    return setMessagePinned(
      this.db,
      messageId,
      pinned,
      (id) => this.getMessageById(id),
      now,
    );
  }

  listRecentMessages(limit = 200) {
    return listRecentMessages(this.db, limit);
  }

  deleteMessagesByIdPrefixes(prefixes: string[]) {
    return runInTransaction(this.db, () => deleteMessagesByIdPrefixes(this.db, prefixes));
  }

  deleteMessages(networkId: string, target: string) {
    return runInTransaction(this.db, () => deleteMessages(this.db, networkId, target));
  }

  upsertChannel(input: ChannelInput) {
    return runInTransaction(this.db, () => upsertChannel(this.db, input));
  }

  upsertBuffer(input: BufferInput) {
    if (input.kind === 'query') {
      return runInTransaction(this.db, () => upsertQueryBuffer(this.db, { ...input, kind: 'query' }));
    }
    return upsertBuffer(this.db, input);
  }

  upsertQuery(
    networkId: string,
    target: string,
    peerIdentity?: NetworkUserIdentity | null,
    ircCloudAvatarId?: string,
  ) {
    return this.upsertQueryWithMergeResult(networkId, target, peerIdentity, ircCloudAvatarId).buffer;
  }

  upsertQueryWithMergeResult(
    networkId: string,
    target: string,
    peerIdentity?: NetworkUserIdentity | null,
    ircCloudAvatarId?: string,
  ) {
    return runInTransaction(this.db, () =>
      upsertQueryBufferWithMergeResult(this.db, {
        networkId,
        kind: 'query',
        target,
        peerIdentity,
        ircCloudAvatarId,
        peerIdentitySource: 'manual',
      })
    );
  }

  recordObservedQueryNickChange(networkId: string, fromTarget: string, toTarget: string) {
    return runInTransaction(this.db, () =>
      recordObservedQueryNickChange(this.db, networkId, fromTarget, toTarget)
    );
  }

  refreshUnreadVisibility(networkId: string) {
    runInTransaction(this.db, () => refreshUnreadVisibility(this.db, networkId));
  }

  appendMessage(input: MessageInput, bufferId?: string, attention?: MessageAttention) {
    return runInTransaction(this.db, () => appendMessage(this.db, input, (messageId) => this.getMessageById(messageId), bufferId, attention));
  }
}
