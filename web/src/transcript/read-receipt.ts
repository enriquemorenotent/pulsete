import { useCallback } from 'react';
import type { BufferState } from '../../../shared/protocol-chat.js';
import type { ServerMessage } from '../../../shared/protocol-messages.js';
import type { ApplyServerMessages } from '../app-actions-types.js';
import { api } from '../client.js';
import { shouldMarkSelectedBufferRead } from './unread-state.js';

type MarkBufferRead = (
  bufferId: string,
  init?: Pick<RequestInit, 'signal'>,
) => Promise<{ buffer: BufferState; messages: ServerMessage[] }>;

type MarkSelectedBufferReadParams = {
  bufferId: string;
  applyServerMessages: ApplyServerMessages;
  markBufferRead: MarkBufferRead;
  signal: AbortSignal;
  isCurrentRequest: () => boolean;
  onSettled?: () => void;
};

type UseSelectedBufferReadReceiptParams = {
  applyServerMessages: ApplyServerMessages;
  documentVisible: boolean;
  selectedBuffer: BufferState | null;
  windowFocused: boolean;
  liveHistoryLoaded: boolean;
};

export function useSelectedBufferReadReceipt(params: UseSelectedBufferReadReceiptParams) {
  const { applyServerMessages, selectedBuffer, liveHistoryLoaded } = params;
  const bufferId = selectedBuffer?.id;
  const unread = selectedBuffer?.unread;
  const firstUnreadMessageId = selectedBuffer?.firstUnreadMessageId;
  // Virtuoso mounts overscan rows. Only acknowledge the live end when it
  // actually intersects the visible transcript, including after scrolling.
  const observe = useCallback((marker: HTMLSpanElement | null) => {
    if (!marker || !bufferId || unread === undefined) return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (!entries.at(-1)?.isIntersecting || controller.signal.aborted) return;
      observer.disconnect();
      void markSelectedBufferRead({
        bufferId,
        applyServerMessages,
        markBufferRead: (id, init) => api.markBufferRead(id, init, { unread, firstUnreadMessageId }),
        signal: controller.signal,
        isCurrentRequest: () => !controller.signal.aborted,
      });
    });
    observer.observe(marker);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [applyServerMessages, bufferId, unread, firstUnreadMessageId]);
  return liveHistoryLoaded && shouldMarkSelectedBufferRead(params) ? observe : undefined;
}

export async function markSelectedBufferRead({
  bufferId,
  applyServerMessages,
  markBufferRead,
  signal,
  isCurrentRequest,
  onSettled,
}: MarkSelectedBufferReadParams) {
  try {
    const payload = await markBufferRead(bufferId, { signal });
    if (isCurrentRequest()) {
      applyServerMessages(payload.messages);
    }
  } catch {
    // Read receipts are opportunistic; connection failures are reflected by the gateway state.
  } finally {
    if (isCurrentRequest()) {
      onSettled?.();
    }
  }
}
