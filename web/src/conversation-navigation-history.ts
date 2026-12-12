import { useEffect } from 'react';
import {
  useAppStore,
  type AppStoreActionEvent,
  type AppStoreApi,
} from './app-store.js';
import type { State } from './app-types.js';
import {
  createHistorySelectionResolver,
  readConversationHistoryEntry,
  sameSelection,
  targetFromState,
  withConversationHistoryEntry,
  HISTORY_STATE_VERSION,
  type ConversationHistoryEntry,
  type HistoryTarget,
} from './conversation-navigation-history-state.js';

type NavigationHistory = Pick<
  History,
  'back' | 'forward' | 'pushState' | 'replaceState' | 'state'
>;

// Chromium exposes these live flags on window.navigation, including after reload.
type NavigationAvailability = {
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
};

type NavigationStore = Pick<AppStoreApi, 'dispatch' | 'getState'>;

type NavigationKeyEvent = {
  altKey: boolean;
  code?: string;
  ctrlKey: boolean;
  defaultPrevented: boolean;
  isComposing?: boolean;
  key: string;
  metaKey: boolean;
  shiftKey: boolean;
};

export type ConversationNavigationDirection = 'back' | 'forward';

export const getConversationNavigationKeyDirection = (
  event: NavigationKeyEvent,
  isMac: boolean,
): ConversationNavigationDirection | null => {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.shiftKey) {
    return null;
  }
  if (
    !isMac
    && event.altKey
    && !event.metaKey
    && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
  ) {
    return event.key === 'ArrowLeft' ? 'back' : 'forward';
  }
  if (
    isMac
    && event.metaKey
    && !event.altKey
    && (
      event.key === '['
      || event.key === ']'
      || event.code === 'BracketLeft'
      || event.code === 'BracketRight'
    )
  ) {
    return event.key === '[' || event.code === 'BracketLeft' ? 'back' : 'forward';
  }
  return null;
};

export const createConversationNavigationHistory = (input: {
  history: NavigationHistory;
  navigation?: NavigationAvailability;
  schedule?: (callback: () => void) => void;
  store: NavigationStore;
}) => {
  const schedule = input.schedule ?? queueMicrotask;
  const selections = createHistorySelectionResolver();
  let current: ConversationHistoryEntry | null = null;
  let replaying = false;
  let restorePending = false;

  // Pulsete may start after other pages, and the browser may evict old visits.
  const canGoBack = () => (current?.index ?? 0) > 0 && input.navigation?.canGoBack !== false;

  const writeCurrentSelection = (
    mode: 'push' | 'replace',
    backTarget: HistoryTarget | null = current?.backTarget ?? null,
  ) => {
    const entry: ConversationHistoryEntry = {
      backTarget,
      index: (current?.index ?? 0) + (mode === 'push' ? 1 : 0),
      target: targetFromState(input.store.getState()),
      version: HISTORY_STATE_VERSION,
    };
    const nextHistoryState = withConversationHistoryEntry(input.history.state, entry);
    const method = mode === 'push' ? 'pushState' : 'replaceState';
    try {
      input.history[method](nextHistoryState, '');
      current = entry;
    } catch {
      // Keep tab selection working if the browser rejects a history write.
    }
  };

  const restoreSelection = (target: HistoryTarget) => {
    const state = input.store.getState();
    const selection = selections.resolve(state, target);
    if (sameSelection(selection, state.transient.selection)) {
      return;
    }
    replaying = true;
    try {
      input.store.dispatch({ type: 'select', selection });
    } finally {
      replaying = false;
    }
  };

  const initialize = (state: State) => {
    if (current || state.domain.phase !== 'ready') {
      return;
    }
    const entry = readConversationHistoryEntry(input.history.state);
    current = entry;
    if (!entry || sameSelection(selections.resolve(state, entry.target), state.transient.selection)) {
      writeCurrentSelection('replace');
      return;
    }
    restorePending = true;
    schedule(() => {
      if (restorePending) {
        restorePending = false;
        restoreSelection(entry.target);
        writeCurrentSelection('replace');
      }
    });
  };

  const handleStoreAction = (event: AppStoreActionEvent) => {
    selections.observe(event);
    if (!current) {
      initialize(event.state);
      return;
    }
    if (replaying || event.state.domain.phase !== 'ready') {
      return;
    }
    const previousSelection = event.previousState.transient.selection;
    if (
      event.action.type === 'remove-buffer'
      && !event.action.replacementBufferId
      && previousSelection?.kind === 'buffer'
      && previousSelection.bufferId === event.action.bufferId
      && canGoBack()
    ) {
      restorePending = false;
      // Avoid flashing the server log while the browser queues popstate.
      if (current.backTarget) {
        restoreSelection(current.backTarget);
      }
      input.history.back();
      return;
    }
    if (sameSelection(previousSelection, event.state.transient.selection)) {
      return;
    }
    // User choices create visits. Server updates only reconcile the current one.
    if (event.action.type === 'select' || event.action.type === 'switch-network') {
      restorePending = false;
      writeCurrentSelection('push', current.target);
      return;
    }
    writeCurrentSelection('replace');
  };

  const handlePopState = (historyState: unknown) => {
    const entry = readConversationHistoryEntry(historyState);
    if (!current || !entry) {
      return;
    }
    restorePending = false;
    const backTarget = entry.index === current.index + 1 ? current.target : entry.backTarget;
    current = entry;
    restoreSelection(entry.target);
    writeCurrentSelection('replace', backTarget);
  };

  return {
    dispose() {
      restorePending = false;
    },
    handlePopState,
    handleStoreAction,
    initialize,
    navigate(direction: ConversationNavigationDirection) {
      if (
        !current
        || (direction === 'back' && !canGoBack())
        || (direction === 'forward' && input.navigation?.canGoForward === false)
      ) {
        return false;
      }
      input.history[direction]();
      return true;
    },
  };
};

export function useConversationNavigationHistory() {
  const store = useAppStore();

  useEffect(() => {
    const controller = createConversationNavigationHistory({
      history: window.history,
      navigation: (window as Window & { navigation?: NavigationAvailability }).navigation,
      store,
    });
    const isMac = /Mac|iPhone|iPad|iPod/.test(
      window.navigator.platform || window.navigator.userAgent,
    );
    const handlePopState = (event: PopStateEvent) => {
      controller.handlePopState(event.state);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      const direction = getConversationNavigationKeyDirection(event, isMac);
      if (!direction) {
        return;
      }
      event.preventDefault();
      controller.navigate(direction);
    };
    const unsubscribe = store.subscribeActions(controller.handleStoreAction);
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('keydown', handleKeyDown);
    controller.initialize(store.getState());

    return () => {
      controller.dispose();
      unsubscribe();
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [store]);
}
