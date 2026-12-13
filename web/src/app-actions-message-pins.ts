import { api } from './client.js';
import { LatestRequest } from './latest-request.js';
import { readHistoryResponse } from './history-response.js';
import type { AppStoreApi } from './app-store.js';
import type { ChatMessage } from '../../shared/protocol-chat.js';
import { createAppMutationExecutor } from './app-mutation.js';
import type { AppActionContext } from './app-actions-types.js';

type MessagePinActionParams = Pick<
  AppActionContext,
  'applyServerMessages' | 'dispatch' | 'getState' | 'updateBanner'
> & Partial<Pick<AppStoreApi, 'subscribeActions' | 'batch'>>;

export const createMessagePinActions = ({
  applyServerMessages,
  batch = run => run(),
  dispatch,
  getState,
  subscribeActions,
  updateBanner,
}: MessagePinActionParams) => {
  const executeMutation = createAppMutationExecutor({
    applyServerMessages,
    updateBanner,
  });
  const windowRequest = new LatestRequest();
  const pinsRequest = new LatestRequest();
  let nextFocusId = 0;
  const currentVisit = (bufferId: string) => {
    const session = getState().transient.historySession;
    return () => {
      const { selection, historySession } = getState().transient;
      return historySession === session && selection?.kind === 'buffer' && selection.bufferId === bufferId;
    };
  };

  const loadPinnedMessages = async (bufferId: string) => {
    const current = currentVisit(bufferId);
    let loaded = false;
    await pinsRequest.run({
      load: signal => readHistoryResponse({ bufferId, subscribeActions, kind: 'pins' },
        () => api.loadPinnedMessages(bufferId, { signal })),
      onLoaded: ({ messages }) => {
        if (!current()) return;
        dispatch({ type: 'set-pinned-messages', bufferId, messages });
        loaded = true;
      },
      onError: error => {
        if (current()) updateBanner('error', toErrorMessage(error, 'Failed to load pinned messages'));
      },
    });
    return loaded;
  };

  const setMessagePinned = (bufferId: string, messageId: string, pinned: boolean) =>
    executeMutation({
      request: () => api.setMessagePinned(bufferId, messageId, pinned),
      errorMessage: pinned ? 'Failed to pin message' : 'Failed to unpin message',
      failureValue: false,
      mapResult: () => true,
    });

  // Inbox and notification jumps load the target before selecting the chat
  // so an initial history read cannot acknowledge skipped messages.
  const openWindow = async (
    bufferId: string,
    load: (signal: AbortSignal) => Promise<{
      messages: ChatMessage[]; hasOlder: boolean; hasNewer: boolean; targetMessageId?: string;
    }>,
    fallback: string,
    inbox?: { messageId: string; networkId: string; signal: AbortSignal },
  ) => {
    const visit = getState().transient.historySession;
    const current = inbox
      ? () => !inbox.signal.aborted && getState().transient.historySession === visit
        && getState().domain.buffers.some(buffer => buffer.id === bufferId && buffer.networkId === inbox.networkId)
      : currentVisit(bufferId);
    let opened = false;
    await windowRequest.run({
      load: signal => readHistoryResponse({
        bufferId, subscribeActions, kind: 'window',
        onSessionEnd: () => { if (!signal.aborted) windowRequest.cancel(); },
      }, () => load(inbox ? AbortSignal.any([signal, inbox.signal]) : signal)),
      onLoaded: ({ messages, hasOlder, hasNewer, targetMessageId }) => {
        if (!current()) return;
        if (inbox && targetMessageId !== inbox.messageId) return;
        if (targetMessageId && !messages.some(message => message.id === targetMessageId && message.bufferId === bufferId)) return;
        batch(() => {
          if (inbox) dispatch({ type: 'select', selection: { kind: 'buffer', bufferId } });
          dispatch({
            type: 'replace-message-window', bufferId, messages, hasOlder, hasNewer,
            ...(targetMessageId ? { focusMessageId: targetMessageId, focusRequestId: ++nextFocusId } : {}),
          });
        });
        opened = true;
      },
      onError: error => {
        if (!inbox && current()) updateBanner('error', toErrorMessage(error, fallback));
      },
    });
    return opened;
  };

  return {
    openInboxMessage: (message: ChatMessage, signal: AbortSignal) => openWindow(message.bufferId,
      request => api.loadMessageHistoryWindow(message.bufferId, message.id, { signal: request }),
      'Failed to open message', { messageId: message.id, networkId: message.networkId, signal }),
    markMessageRead: (bufferId: string, messageId: string) => executeMutation({
      request: () => api.markMessageRead(bufferId, messageId),
      errorMessage: 'Failed to mark message as read',
      failureValue: false,
      mapResult: () => true,
    }),
    jumpToPinnedMessage: (bufferId: string, messageId: string) => openWindow(bufferId,
      signal => api.loadPinnedMessageHistoryWindow(bufferId, messageId, { signal }), 'Failed to open pinned message'),
    jumpToMessage: (bufferId: string, messageId: string) => openWindow(bufferId,
      signal => api.loadMessageHistoryWindow(bufferId, messageId, { signal }), 'Failed to open message'),
    loadPinnedMessages,
    returnBufferToLatest: (bufferId: string) => openWindow(bufferId, async signal => {
      const { messages, hasMore } = await api.loadHistory(bufferId, undefined, undefined, { signal });
      return { messages, hasOlder: hasMore, hasNewer: false };
    }, 'Failed to return to latest messages'),
    setMessagePinned,
  };
};

const toErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;
