import type { PickDccFile } from '../shared/dcc.js';
import { isUserMuted, resolveMutedTarget } from '../shared/muted-nicks.js';
import { DccService } from './dcc-service.js';
import { normalizeAddress } from './dcc-protocol.js';
import { RuntimeRevisionStream } from './runtime-revision-stream.js';
import { RuntimeWatchlistActivity } from './runtime-watchlist-activity.js';
import type { ServerMessage } from '../shared/protocol-messages.js';
import { RuntimeAiAssistantService } from './runtime-ai-assistant-service.js';
import { createAiReplySuggestion } from './ai-reply-suggestion.js';
import { createCodexAssistantProvider } from './codex-assistant-provider.js';
import { NetworkLifecycleService } from './network-lifecycle-service.js';
import { RuntimeConnectionManager } from './runtime-connection-manager.js';
import { RuntimeConversationService } from './runtime-conversation-service.js';
import { RuntimeEventRouter } from './runtime-event-router.js';
import { RuntimeFriendService } from './runtime-friend-service.js';
import { RuntimeIrcService } from './runtime-irc-service.js';
import { RuntimeMutedNickService } from './runtime-muted-nick-service.js';
import { RuntimeNickEmojiService } from './runtime-nick-emoji-service.js';
import { RuntimeNetworkSessionService } from './runtime-network-session-service.js';
import type {
  RuntimeConversationMutations,
  RuntimeFriendMutations,
  RuntimeGateway,
  RuntimeMutedNickMutations,
  RuntimeNickEmojiMutations,
  RuntimeNetworkMutations,
  RuntimeHttpApi,
  RuntimeServices,
  RuntimeStore,
} from './runtime-service-types.js';
import { createMutationPublisher } from './runtime-mutation-messages.js';
import { RuntimeSocketHub } from './runtime-socket-hub.js';
import { createRuntimeSnapshot } from './runtime-snapshot.js';
import { createRuntimeWebSocketApi } from './runtime-websocket-api.js';
import { createRuntimeUserStateServices } from './runtime-user-state-service.js';

export const createRuntimeServices = (store: RuntimeStore, pickDccFile?: PickDccFile): RuntimeServices => {
  let closing = false;

  const socketHub = new RuntimeSocketHub();
  const revisions = new RuntimeRevisionStream();
  let inboxUnread = store.conversations.countInboxUnread();
  const publish = (message: ServerMessage | readonly ServerMessage[]) => {
    const messages = revisions.stamp(Array.isArray(message) ? message : [message]);
    // Closed conversations don't appear in the workspace snapshot. Send the
    // global count in the same revision stream as the changes that affect it.
    const change = messages.find(entry => entry.type === 'buffer.upsert' || entry.type === 'message.remove'
      || entry.type === 'buffer.remove' || entry.type === 'network.remove' || entry.type === 'preferences.updated'
      || entry.type === 'muted-nick.upsert' || entry.type === 'muted-nick.remove');
    if (change) {
      const count = store.conversations.countInboxUnread();
      if (count !== inboxUnread) {
        inboxUnread = count;
        change.inboxUnread = count;
      }
    }
    for (const entry of messages) {
      socketHub.broadcast(entry);
    }
    return messages;
  };
  const publishMutation = createMutationPublisher(publish);
  const conversationsService = new RuntimeConversationService({
    conversations: store.conversations,
    mutedNicks: store.mutedNicks,
    networks: store.networks,
    drafts: store.drafts,
  });
  const assistantProvider = createCodexAssistantProvider();
  const assistantService = new RuntimeAiAssistantService({
    conversations: store.conversations,
    provider: assistantProvider,
    semanticHistory: store.semanticHistory,
  });
  const activity = new RuntimeWatchlistActivity(store.friends, store.networks);
  const eventRouter = new RuntimeEventRouter({
    activity,
    buffers: store.conversations,
    conversations: conversationsService,
    friends: store.friends,
    publish,
    sendSocket: (ws, message) => socketHub.sendSocket(ws, message),
  });
  const connectionManager = new RuntimeConnectionManager({
    conversations: store.conversations,
    history: {
      plan: id => store.conversations.historyPlan(id),
      checkpoint: (id, position) => store.conversations.checkpointHistory(id, position),
      append(page) {
        const changes = store.conversations.appendHistoryPage(page);
        const events: ServerMessage[] = [];
        for (const { buffer, messages, open } of changes) {
          if (open) {
            for (const message of messages) events.push({ type: 'message.append', message });
          }
          events.push({ type: 'buffer.upsert', buffer, onlyIfOpen: !open });
        }
        if (events.length) publish(events);
        if (changes.some(change => change.open && change.buffer.kind === 'query')) {
          connectionManager.syncPresenceTracking(page.networkId);
        }
        return changes.flatMap(change => change.messages);
      },
    },
    eventRouter,
    friends: store.friends,
    networks: store.networks,
    isClosing: () => closing,
    onConnectionEvent: event => {
      if (event.type === 'dcc-offer' && !isUserMuted(store.mutedNicks.list(event.networkId),
        resolveMutedTarget(event.networkId, event.nick, event.identity))) {
        dcc.offer(event.networkId, event.nick, event.offer);
      }
      if (event.type === 'state' && event.phase !== 'connected') dcc.cancelNetwork(event.networkId);
      if (event.type === 'state' && event.serverRules && event.phase === 'connected') {
        store.networks.saveServerRules(event.networkId, event.serverRules);
      }
      if (event.type === 'state' || event.type === 'status') sessions.rememberConnection(event);
    },
  });
  const dcc = new DccService({
    pick: pickDccFile,
    buffer: id => store.conversations.getBuffer(id),
    publish: state => publish({ type: 'dcc.updated', dcc: state }),
    session: networkId => {
      const connection = connectionManager.connections.get(networkId);
      const socket = connection?.lifecycle.socket;
      if (!connection?.lifecycle.connected || !socket?.localAddress || socket.destroyed
          || connection.profile.nordVpnLocation || connection.lifecycle.vpnServer) return null;
      const profile = store.networks.getRuntime(networkId);
      if (!profile || profile.nordVpnLocation) return null;
      const localAddress = normalizeAddress(socket.localAddress);
      return localAddress ? {
        socket, localAddress, networkName: connection.profile.name,
        sendOffer: line => connection.sendRaw(line),
      } : null;
    },
  });
  socketHub.setDropHandler((ws) => connectionManager.removeSocket(ws));

  const friendMutations = new RuntimeFriendService({
    connectionManager,
    friends: store.friends,
  });
  const mutedNickMutations = new RuntimeMutedNickService({
    conversations: store.conversations,
    mutedNicks: store.mutedNicks,
    networks: store.networks,
  });
  const nickEmojiMutations = new RuntimeNickEmojiService({
    networks: store.networks,
    nickEmojis: store.nickEmojis,
  });
  const irc = new RuntimeIrcService({
    connectionManager,
    conversations: store.conversations,
    networks: store.networks,
    drafts: store.drafts,
    publish,
  });
  const networkMutations = new NetworkLifecycleService({
    conversations: store.conversations,
    connectionManager,
    networks: store.networks,
  });
  const sessions = new RuntimeNetworkSessionService({
    connectionManager,
    conversations: store.conversations,
    networks: store.networks,
    session: store.session,
    reportResumeFailure: networkId => eventRouter.route({
      type: 'status', networkId, kind: 'error',
      message: 'Could not reconnect on startup. Check your network settings and try again.',
    }),
  }, store.preferences.get().resumeSession);
  const { avatarOverrides, drafts, preferences } = createRuntimeUserStateServices(
    store,
    publishMutation,
    sessions,
  );
  const gateway: RuntimeGateway = {
    attachSocket: (ws) => socketHub.attach(ws),
    detachSocket: (ws) => socketHub.detach(ws),
    publish,
    snapshot: () => {
      inboxUnread = store.conversations.countInboxUnread();
      const snapshot = createRuntimeSnapshot(store.snapshotSource, connectionManager);
      const resumeBufferId = snapshot.preferences.resumeSession && store.session.selectedBufferId();
      return {
        ...snapshot,
        ...(resumeBufferId ? { resumeBufferId } : {}),
        inboxUnread,
        ...(pickDccFile ? { dcc: dcc.snapshot() } : {}),
        sync: revisions.current(),
      };
    },
    close: () => {
      closing = true;
      dcc.close();
      socketHub.closeAll();
      connectionManager.close();
    },
  };
  const conversations: RuntimeConversationMutations = {
    openQuery: (networkId, target, peerIdentity) => {
      const currentNick = connectionManager.getConnectionState(networkId)?.nick ?? null;
      const result = conversationsService.openQuery(networkId, target, peerIdentity, currentNick);
      connectionManager.syncPresenceTracking(networkId);
      const messages: ServerMessage[] = [
        ...result.messages,
        ...connectionManager.collectFriendPresenceDiffs(),
      ];
      return publishMutation({
        ...result,
        messages,
      });
    },
    closeBuffer: (bufferId) => {
      const result = conversationsService.closeBuffer(bufferId);
      if (result.buffer.kind === 'channel') {
        connectionManager.closeChannelBuffer(result.buffer.networkId, result.buffer.target);
      }
      connectionManager.syncPresenceTracking(result.buffer.networkId);
      const messages: ServerMessage[] = [
        ...connectionManager.collectFriendPresenceDiffs(),
        ...result.messages,
      ];
      return publishMutation({
        ...result,
        messages,
      });
    },
    clearBufferHistory: (bufferId) => {
      assistantService.clear(bufferId);
      return publishMutation(conversationsService.clearBufferHistory(bufferId));
    },
    markBufferRead: (bufferId, expected) => publishMutation(conversationsService.markBufferRead(bufferId, expected)),
    markMessageRead: (bufferId, messageId) => publishMutation(conversationsService.markMessageRead(bufferId, messageId)),
    saveBufferNotes: (bufferId, notes) => publishMutation(conversationsService.saveBufferNotes(bufferId, notes)),
    history: (bufferId, limit, beforeMessageId) => conversationsService.listBufferHistory(bufferId, limit, beforeMessageId),
    searchHistory: (bufferId, query, limit) => conversationsService.searchBufferHistory(bufferId, query, limit),
    messageHistoryWindow: (bufferId, messageId) => conversationsService.messageHistoryWindow(bufferId, messageId),
    searchLogs: (query, limit, filters) => conversationsService.searchLogs(query, limit, filters),
    listLogSources: (filters, limit) => conversationsService.listLogSources(filters, limit),
    exportHistory: (bufferId) => conversationsService.exportBufferHistory(bufferId),
    listPinnedMessages: (bufferId) => conversationsService.listPinnedMessages(bufferId),
    listInbox: (query) => conversationsService.listInbox(query),
    setMessagePinned: (bufferId, messageId, pinned) =>
      publishMutation(conversationsService.setMessagePinned(bufferId, messageId, pinned)),
    pinnedMessageHistoryWindow: (bufferId, messageId) =>
      conversationsService.getPinnedMessageHistoryWindow(bufferId, messageId),
  };
  const friends: RuntimeFriendMutations = {
    upsertFriend: (nick) => publishMutation(friendMutations.upsertFriend(nick)),
    removeFriend: (friendId) => publishMutation(friendMutations.removeFriend(friendId)),
  };
  const mutedNicks: RuntimeMutedNickMutations = {
    upsertMutedNick: (networkId, nick, identity) =>
      publishMutation(mutedNickMutations.upsertMutedNick(networkId, nick, identity)),
    removeMutedNick: (mutedNickId) => publishMutation(mutedNickMutations.removeMutedNick(mutedNickId)),
  };
  const nickEmojis: RuntimeNickEmojiMutations = {
    saveNickEmoji: (networkId, nick, emoji, identity) =>
      publishMutation(nickEmojiMutations.saveNickEmoji(networkId, nick, emoji, identity)),
  };
  const networks: RuntimeNetworkMutations = {
    saveNetwork: (data, networkId) => publishMutation(networkMutations.saveNetwork(data, networkId)),
    updateNetwork: (data, networkId) => publishMutation(networkMutations.updateNetwork(data, networkId)),
    duplicateNetwork: (networkId) => publishMutation(networkMutations.duplicateNetwork(networkId)),
    deleteNetwork: (networkId) => {
      const result = networkMutations.deleteNetwork(networkId);
      for (const removedId of result.deletedNetworkIds) dcc.cancelNetwork(removedId);
      const nextPreferences = store.preferences.get();
      return publishMutation({
        ...result,
        messages: [
          ...result.messages,
          { type: 'preferences.updated', preferences: nextPreferences },
        ],
      });
    },
    connectNetwork: (networkId) => {
      const opened = networkMutations.openConnection(networkId);
      const result = publishMutation({
        network: opened.network,
        serverBuffer: opened.serverBuffer,
        messages: opened.messages,
      });
      if (opened.shouldConnect) {
        sessions.connect(opened.network.id);
      }
      return result;
    },
    closeConnection: (networkId) => {
      const result = networkMutations.closeConnection(networkId);
      dcc.cancelNetwork(networkId);
      return publishMutation(result);
    },
  };
  const http: RuntimeHttpApi = {
    dcc,
    assistant: {
      ask: (bufferId, request, signal, options) => assistantService.ask(bufferId, request, signal, options),
      suggestReply: createAiReplySuggestion({
        conversations: store.conversations,
        getPreferences: () => store.preferences.get(),
        listMutedNicks: (networkId) => store.mutedNicks.list(networkId),
        provider: assistantProvider,
      }),
      clear: (bufferId, token, sessionId) => assistantService.clear(bufferId, token, sessionId),
      startLogin: () => assistantService.startLogin(),
      status: () => assistantService.status(),
      indexProgress: () => assistantService.indexProgress(),
    },
    networks: {
      getAccountImage: (id, url) => store.networks.getAccountImage(id, url),
      saveAccountImage: (id, url, type, data) => store.networks.saveAccountImage(id, url, type, data),
      list: () => store.networks.list(),
      save: networks.saveNetwork,
      update: networks.updateNetwork,
      duplicate: networks.duplicateNetwork,
      remove: networks.deleteNetwork,
      close: networks.closeConnection,
      connect: networks.connectNetwork,
      disconnect: (networkId) => sessions.disconnect(networkId),
    },
    buffers: {
      joinChannel: (networkId, channel, sourceBufferId) =>
        irc.join(networkId, channel, sourceBufferId),
      openQuery: conversations.openQuery,
      close: conversations.closeBuffer,
      clearHistory: conversations.clearBufferHistory,
      markRead: conversations.markBufferRead,
      markMessageRead: conversations.markMessageRead,
      saveNotes: conversations.saveBufferNotes,
      history: conversations.history,
      searchHistory: conversations.searchHistory,
      exportHistory: conversations.exportHistory,
      listPinnedMessages: conversations.listPinnedMessages,
      listInbox: conversations.listInbox,
      setMessagePinned: conversations.setMessagePinned,
      pinnedMessageHistoryWindow: conversations.pinnedMessageHistoryWindow,
    },
    logs: {
      window: conversations.messageHistoryWindow,
      listSources: conversations.listLogSources,
      search: conversations.searchLogs,
    },
    friends: {
      onlinePercentages: () => activity.onlinePercentages(),
      activity: (friendId) => activity.read(friendId),
      add: friends.upsertFriend,
      remove: friends.removeFriend,
    },
    nickEmojis: {
      save: nickEmojis.saveNickEmoji,
    },
    mutedNicks: {
      add: mutedNicks.upsertMutedNick,
      remove: mutedNicks.removeMutedNick,
    },
    preferences,
    drafts,
    avatarOverrides,
  };
  const ws = createRuntimeWebSocketApi({
    attachSocket: (ws) => gateway.attachSocket(ws),
    detachSocket: (ws) => gateway.detachSocket(ws),
    http,
    irc,
    sessions,
    snapshot: () => gateway.snapshot(),
  });

  return {
    connections: connectionManager.connections,
    gateway,
    sessions,
    conversations,
    friends,
    mutedNicks,
    nickEmojis,
    irc,
    networks,
    preferences,
    drafts,
    avatarOverrides,
    http,
    ws,
  };
};
