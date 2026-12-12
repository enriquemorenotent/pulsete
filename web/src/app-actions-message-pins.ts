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
> & Partial<Pick<AppStoreApi, 'subscribeActions'>>;

export const createMessagePinActions = ({
  applyServerMessages,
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

  // Pins, assistant sources and Return to latest all replace the same viewport.
  const openWindow = async (
    bufferId: string,
    load: (signal: AbortSignal) => Promise<{
      messages: ChatMessage[]; hasOlder: boolean; hasNewer: boolean; targetMessageId?: string;
    }>,
    fallback: string,
  ) => {
    const current = currentVisit(bufferId);
    let opened = false;
    await windowRequest.run({
      load: signal => readHistoryResponse({ bufferId, subscribeActions, kind: 'window' }, () => load(signal)),
      onLoaded: ({ messages, hasOlder, hasNewer, targetMessageId }) => {
        if (!current()) return;
        if (targetMessageId && !messages.some(message => message.id === targetMessageId)) return;
        dispatch({
          type: 'replace-message-window', bufferId, messages, hasOlder, hasNewer,
          ...(targetMessageId ? { focusMessageId: targetMessageId, focusRequestId: ++nextFocusId } : {}),
        });
        opened = true;
      },
      onError: error => {
        if (current()) updateBanner('error', toErrorMessage(error, fallback));
      },
    });
    return opened;
  };

  return {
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
