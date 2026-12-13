import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { InboxItem } from '../../shared/protocol-inbox.js';
import type { MessageArrival } from '../../shared/protocol-messages.js';
import { useAppStore } from './app-store.js';
import type { AppActions } from './useAppActions.js';
import type { AppTransientUiState } from './useAppUiState.js';

export type MessageTarget = Pick<InboxItem, 'message' | 'conversation'>;
export type MessageJump = ReturnType<typeof useMessageJump>;

// Inbox rows and desktop alerts share one destination. A later click must
// also cancel a pending live jump when its own target is in the archive.
export function useMessageJump(actions: Pick<AppActions, 'openInboxMessage'>, ui: AppTransientUiState) {
  const store = useAppStore();
  const [openingId, setOpeningId] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const cancel = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setOpeningId(null);
  }, []);
  const open = useCallback(async (target: MessageTarget, onError: () => void) => {
    cancel();
    const { message } = target;
    const { domain, transient } = store.getState();
    if (!domain.buffers.some(buffer => buffer.id === message.bufferId && buffer.networkId === message.networkId)) {
      ui.setInboxOpen(false);
      ui.openLogInspectorAt(target);
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setOpeningId(message.id);
    const opened = await actions.openInboxMessage(message, controller.signal);
    if (controller.signal.aborted) return;
    pending.current = null;
    setOpeningId(null);
    if (opened) {
      ui.setInboxOpen(false);
      ui.closeLogInspector();
    } else if (store.getState().transient.historySession === transient.historySession) {
      onError();
    }
  }, [actions, cancel, store, ui]);

  const openNotification = useCallback(({ buffer, message }: MessageArrival) => {
    if (buffer.kind === 'server') return;
    ui.closeCommandPalette();
    ui.setInboxOpen(false);
    void open({ message, conversation: buffer.kind }, () => {
      store.dispatch({ type: 'set-banner', banner: { kind: 'error', message: 'Could not open this message.' } });
    });
  }, [open, store, ui]);

  return useMemo(() => ({ cancel, open, openingId, openNotification }), [cancel, open, openingId, openNotification]);
}
