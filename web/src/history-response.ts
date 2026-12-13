import type { ChatMessage } from '../../shared/protocol-chat.js';
import type { AppStoreApi } from './app-store.js';
import { normalizeMessageBucket } from './conversation-message-buckets.js';
import { selectedConversationMessageLimit } from './conversation-message-retention.js';

type Options = {
  bufferId: string;
  onSessionEnd?: () => void;
  subscribeActions?: AppStoreApi['subscribeActions'];
  kind: 'pins' | 'window' | 'page';
};

// The websocket can overtake an HTTP history read. Capture changes only
// during the read, including arrivals hidden while viewing an older window.
export async function readHistoryResponse<T extends { messages: ChatMessage[]; hasNewer?: boolean }>(
  { bufferId, onSessionEnd, subscribeActions, kind }: Options,
  load: () => Promise<T>,
): Promise<T> {
  const removed = new Set<string>();
  const updates = new Map<string, ChatMessage>();
  const arrivals = new Map<string, ChatMessage>();
  const unsubscribe = subscribeActions?.(({ action, previousState, state }) => {
    if (previousState.transient.historySession !== state.transient.historySession) {
      unsubscribe?.();
      onSessionEnd?.();
      return;
    }
    if (action.type === 'remove-messages' && action.bufferId === bufferId) {
      for (const id of action.messageIds) removed.add(id);
    }
    if (action.type !== 'append-message' && action.type !== 'upsert-message' && action.type !== 'message-pin-updated') return;
    const message = action.message;
    if (message.bufferId !== bufferId) return;
    if (kind === 'pins') {
      if (action.type !== 'message-pin-updated') return;
      if (message.pinnedAt == null) removed.add(message.id);
      else {
        removed.delete(message.id);
        arrivals.set(message.id, message);
      }
    } else if (action.type === 'message-pin-updated' || action.type === 'upsert-message') {
      updates.set(message.id, message);
    }
    if (kind === 'window' && action.type !== 'message-pin-updated') {
      arrivals.set(message.id, message);
      if (arrivals.size > selectedConversationMessageLimit) arrivals.delete(arrivals.keys().next().value!);
    }
  });
  try {
    const payload = await load();
    if (!arrivals.size && !removed.size && !updates.size) return payload;
    // A window centered on an old message must remain contiguous.
    const rows = payload.hasNewer ? payload.messages : [...payload.messages, ...arrivals.values()];
    const messages = normalizeMessageBucket(rows
      .filter(message => !removed.has(message.id))
      .map(message => updates.get(message.id) ?? message));
    return { ...payload, messages };
  } finally {
    unsubscribe?.();
  }
}
