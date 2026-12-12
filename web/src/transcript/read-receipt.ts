import { useCallback, useRef } from 'react';
import type { BufferState } from '../../../shared/protocol-chat.js';
import type { ServerMessage } from '../../../shared/protocol-messages.js';
import type { ApplyServerMessages } from '../app-actions-types.js';
import { api } from '../client.js';
import { shouldMarkSelectedBufferRead } from './unread-state.js';

type MarkBufferRead = (
  bufferId: string,
  init?: Pick<RequestInit, 'signal'>,
) => Promise<{ buffer: BufferState; messages: ServerMessage[] }>;

export type ReadMarkerRef = (marker: HTMLSpanElement | null, jumpTarget?: string) => void | (() => void);

function fullyVisibleInTranscript(marker: HTMLElement, messageId: string) {
  const scroller = marker.closest('[data-virtuoso-scroller]');
  const message = scroller?.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
  if (!scroller || !message) return false;
  const bounds = scroller.getBoundingClientRect();
  const row = message.getBoundingClientRect();
  return row.height > 0 && row.top >= bounds.top && row.bottom <= bounds.bottom;
}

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
  const lastSingleRead = useRef<string | null>(null);
  // Virtuoso mounts overscan rows. Only acknowledge the live end when it
  // actually intersects the visible transcript, including after scrolling.
  const observe = useCallback<ReadMarkerRef>((marker, jumpTarget) => {
    if (!marker || !bufferId || unread === undefined) return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (!entries.at(-1)?.isIntersecting || controller.signal.aborted) return;
      observer.disconnect();
      // Landing near the end is different from scrolling through the chat.
      // Avoid clearing earlier messages that the jump skipped over.
      if (jumpTarget && !fullyVisibleInTranscript(marker, jumpTarget)) return;
      const single = jumpTarget && (!firstUnreadMessageId || !fullyVisibleInTranscript(marker, firstUnreadMessageId))
        ? jumpTarget : null;
      if (single && lastSingleRead.current === single) return;
      void markSelectedBufferRead({
        bufferId,
        applyServerMessages,
        markBufferRead: async (id, init) => {
          if (!single) return api.markBufferRead(id, init, { unread, firstUnreadMessageId });
          // The socket update may remount the marker before the HTTP reply.
          lastSingleRead.current = single;
          try {
            return await api.markMessageRead(id, single);
          } catch (error) {
            if (lastSingleRead.current === single) lastSingleRead.current = null;
            throw error;
          }
        },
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
