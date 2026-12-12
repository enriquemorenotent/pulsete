import { useCallback, useEffect, useRef, useState } from 'react';
import { historyWindowLimit, type BufferState, type ChatMessage } from '../../../shared/protocol-chat.js';
import type { Action, GatewayStatus } from '../app-types.js';
import { api } from '../client.js';
import { useAppSelector, useAppStore } from '../app-store.js';
import { readHistoryResponse } from '../history-response.js';

type UseSelectedBufferHistoryParams = {
  dispatch: (action: Action) => void;
  gatewayStatus: GatewayStatus;
  historyHasOlderByBufferId: Record<string, boolean>;
  historyHasNewerByBufferId: Record<string, boolean>;
  historyLoadedByBufferId: Record<string, true>;
  selectedBuffer: BufferState | null;
  selectedMessages: ChatMessage[];
};

type LoadSelectedBufferHistoryParams = {
  bufferId: string | null;
  gatewayStatus: GatewayStatus;
  hasLoadedHistory: boolean;
  dispatch: (action: Action) => void;
  loadHistory: typeof api.loadHistory;
  isCurrentRequest: () => boolean;
};

type LoadOlderBufferHistoryParams = {
  beforeMessageId: string | null;
  bufferId: string | null;
  gatewayStatus: GatewayStatus;
  dispatch: (action: Action) => void;
  loadHistory: typeof api.loadHistory;
  isCurrentRequest: () => boolean;
};

export type SelectedBufferHistoryControls = {
  canLoadOlderHistory: boolean;
  hasNewerHistory: boolean;
  liveHistoryLoaded: boolean;
  initialHistoryPending: boolean;
  isLoadingOlderHistory: boolean;
  loadOlderHistory: () => Promise<number>;
  loadNewerHistory?: () => Promise<number>;
};

export function useSelectedBufferHistory(params: UseSelectedBufferHistoryParams): SelectedBufferHistoryControls {
  const store = useAppStore();
  const loadPage = useCallback((signal: AbortSignal): typeof api.loadHistory => (bufferId, limit, before) =>
    readHistoryResponse({ bufferId, subscribeActions: store.subscribeActions, kind: 'page' },
      () => api.loadHistory(bufferId, limit, before, { signal })), [store]);
  const session = useAppSelector(state => state.transient.historySession);
  const isCurrentSession = useCallback(
    () => store.getState().transient.historySession === session,
    [store, session],
  );
  const pageRequest = useRef<AbortController | null>(null);
  const [initialHistoryRequest, setInitialHistoryRequest] = useState<{
    bufferId: string;
    pending: boolean;
  } | null>(null);
  const [loadingOlderHistory, setLoadingOlderHistory] = useState(false);
  const selectedBufferId = params.selectedBuffer?.id ?? null;
  const oldestSelectedMessageId = params.selectedMessages[0]?.id ?? null;
  const hasLoadedHistory = selectedBufferId
    ? params.historyLoadedByBufferId[selectedBufferId] === true
    : false;
  const hasOlderHistory = selectedBufferId
    ? params.historyHasOlderByBufferId[selectedBufferId] === true
    : false;
  const hasNewerHistory = selectedBufferId
    ? params.historyHasNewerByBufferId[selectedBufferId] === true
    : false;
  const shouldLoadInitialHistory =
    !!selectedBufferId
    && params.gatewayStatus === 'connected'
    && !hasLoadedHistory;
  const initialHistoryPending =
    shouldLoadInitialHistory
    && (
      initialHistoryRequest?.bufferId !== selectedBufferId
      || initialHistoryRequest.pending
    );

  useEffect(() => {
    const controller = new AbortController();
    setLoadingOlderHistory(false);
    if (!shouldLoadInitialHistory) {
      setInitialHistoryRequest(null);
    } else if (selectedBufferId) {
      setInitialHistoryRequest({ bufferId: selectedBufferId, pending: true });
    }
    void loadSelectedBufferHistory({
      bufferId: selectedBufferId,
      gatewayStatus: params.gatewayStatus,
      hasLoadedHistory,
      dispatch: params.dispatch,
      loadHistory: loadPage(controller.signal),
      isCurrentRequest: () => !controller.signal.aborted && isCurrentSession()
        && !!selectedBufferId && !store.getState().transient.historyLoadedByBufferId[selectedBufferId],
    }).finally(() => {
      if (!controller.signal.aborted && isCurrentSession() && selectedBufferId) {
        setInitialHistoryRequest({ bufferId: selectedBufferId, pending: false });
      }
    });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
      pageRequest.current = null;
    };
  }, [
    params.dispatch,
    params.gatewayStatus,
    hasLoadedHistory,
    selectedBufferId,
    shouldLoadInitialHistory,
    loadPage,
    isCurrentSession,
    store,
  ]);

  const loadMore = useCallback(async (read: (signal: AbortSignal) => Promise<number>) => {
    if (pageRequest.current || !isCurrentSession()) return 0;
    const controller = new AbortController();
    pageRequest.current = controller;
    setLoadingOlderHistory(true);
    try {
      return await read(controller.signal);
    } finally {
      if (pageRequest.current === controller) {
        pageRequest.current = null;
        setLoadingOlderHistory(false);
      }
    }
  }, [isCurrentSession]);

  const loadOlderHistory = useCallback(() => loadMore(signal => loadOlderBufferHistory({
    beforeMessageId: oldestSelectedMessageId,
    bufferId: selectedBufferId,
    gatewayStatus: params.gatewayStatus,
    dispatch: params.dispatch,
    loadHistory: loadPage(signal),
    isCurrentRequest: () => !signal.aborted && isCurrentSession(),
  })), [oldestSelectedMessageId, params.dispatch, params.gatewayStatus, selectedBufferId, isCurrentSession, loadPage, loadMore]);

  const newestSelectedMessageId = params.selectedMessages.at(-1)?.id;
  const loadNewerHistory = useCallback(() => loadMore(async signal => {
    if (!selectedBufferId || !newestSelectedMessageId
      || params.gatewayStatus !== 'connected' || !hasNewerHistory) return 0;
    try {
      const payload = await readHistoryResponse({
        bufferId: selectedBufferId, subscribeActions: store.subscribeActions, kind: 'window',
      }, () => api.loadMessageHistoryWindow(selectedBufferId, newestSelectedMessageId, { signal }));
      if (signal.aborted || !isCurrentSession()) return 0;
      const cursorIndex = payload.messages.findIndex(({ id }) => id === newestSelectedMessageId);
      if (cursorIndex < 0) return 0;
      const messages = payload.messages.slice(cursorIndex + 1);
      params.dispatch({ type: 'page-message-window', bufferId: selectedBufferId,
        cursor: newestSelectedMessageId, direction: 'newer', messages, hasMore: payload.hasNewer });
      return messages.length;
    } catch {
      if (!signal.aborted && isCurrentSession()) params.dispatch({ type: 'set-banner',
        banner: { kind: 'error', message: 'Failed to load newer history' } });
      return 0;
    }
  }), [selectedBufferId, newestSelectedMessageId, params.gatewayStatus, hasNewerHistory, params.dispatch, isCurrentSession, store, loadMore]);

  return {
    canLoadOlderHistory:
      !!selectedBufferId
      && params.selectedBuffer?.kind !== 'server'
      && params.selectedMessages.length > 0
      && hasOlderHistory,
    hasNewerHistory,
    liveHistoryLoaded: params.gatewayStatus === 'connected' && hasLoadedHistory && !hasNewerHistory,
    initialHistoryPending,
    isLoadingOlderHistory: loadingOlderHistory,
    loadOlderHistory,
    loadNewerHistory: hasNewerHistory ? loadNewerHistory : undefined,
  };
}

export async function loadSelectedBufferHistory({
  bufferId,
  gatewayStatus,
  hasLoadedHistory,
  dispatch,
  loadHistory,
  isCurrentRequest,
}: LoadSelectedBufferHistoryParams) {
  if (!bufferId || gatewayStatus !== 'connected' || hasLoadedHistory) {
    return 0;
  }
  try {
    const payload = await loadHistory(bufferId);
    if (!isCurrentRequest()) {
      return 0;
    }
    dispatch({ type: 'append-messages', messages: payload.messages });
    dispatch({ type: 'history-buffer-loaded', bufferId, hasOlder: payload.hasMore, hasNewer: false });
    return payload.messages.length;
  } catch {
    if (!isCurrentRequest()) {
      return 0;
    }
    dispatch({ type: 'set-banner', banner: { kind: 'error', message: 'Failed to load history' } });
    return 0;
  }
}

export async function loadOlderBufferHistory({
  beforeMessageId,
  bufferId,
  gatewayStatus,
  dispatch,
  loadHistory,
  isCurrentRequest,
}: LoadOlderBufferHistoryParams) {
  if (!bufferId || !beforeMessageId || gatewayStatus !== 'connected') {
    return 0;
  }
  try {
    const payload = await loadHistory(bufferId, historyWindowLimit, beforeMessageId);
    if (!isCurrentRequest()) {
      return 0;
    }
    dispatch({ type: 'page-message-window', bufferId, cursor: beforeMessageId,
      direction: 'older', messages: payload.messages, hasMore: payload.hasMore });
    return payload.messages.length;
  } catch {
    if (!isCurrentRequest()) {
      return 0;
    }
    dispatch({ type: 'set-banner', banner: { kind: 'error', message: 'Failed to load older history' } });
    return 0;
  }
}
