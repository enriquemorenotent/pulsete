import {
  createConversationNavigationHistory,
} from '../../web/src/conversation-navigation-history.js';
import type { AppStoreApi } from '../../web/src/app-store.js';
import type { State } from '../../web/src/app-types.js';
import type { SelectedBuffer } from '../../web/src/workspace-types.js';
import { makeBuffer, makeNetwork, makeState } from './app-state-test-helpers.js';

export class FakeHistory {
  entries: unknown[] = [null];
  index = 0;
  onPopState: ((state: unknown) => void) | null = null;

  get state() {
    return this.entries[this.index] ?? null;
  }

  get canGoBack() {
    return this.index > 0;
  }

  get canGoForward() {
    return this.index + 1 < this.entries.length;
  }

  back() {
    if (!this.canGoBack) {
      return;
    }
    this.index -= 1;
    this.onPopState?.(this.state);
  }

  forward() {
    if (!this.canGoForward) {
      return;
    }
    this.index += 1;
    this.onPopState?.(this.state);
  }

  pushState(data: unknown, _unused: string) {
    this.entries.splice(this.index + 1, Infinity, data);
    this.index += 1;
  }

  replaceState(data: unknown, _unused: string) {
    this.entries[this.index] = data;
  }
}

export class DeferredPopStateHistory extends FakeHistory {
  pendingIndex: number | null = null;

  back() {
    if (!this.canGoBack || this.pendingIndex !== null) {
      return;
    }
    this.pendingIndex = this.index - 1;
  }

  flushPopState() {
    if (this.pendingIndex === null) {
      return false;
    }
    this.index = this.pendingIndex;
    this.pendingIndex = null;
    this.onPopState?.(this.state);
    return true;
  }
}

export const selection = (bufferId: string): SelectedBuffer => ({
  kind: 'buffer',
  bufferId,
});

export const makeReadyState = (overrides: {
  buffers?: State['domain']['buffers'];
  networks?: State['domain']['networks'];
  pendingChannels?: State['domain']['pendingChannels'];
  selection?: SelectedBuffer | null;
} = {}) => {
  const network = makeNetwork({ workspaceOpen: true });
  const server = makeBuffer();
  return makeState({
    domain: {
      phase: 'ready',
      networks: overrides.networks ?? [network],
      buffers: overrides.buffers ?? [server],
      pendingChannels: overrides.pendingChannels ?? [],
    },
    transient: {
      selection: overrides.selection === undefined
        ? selection(server.id)
        : overrides.selection,
    },
  });
};

export const attachHistory = (
  store: AppStoreApi,
  history = new FakeHistory(),
  schedule: (callback: () => void) => void = callback => callback(),
) => {
  const controller = createConversationNavigationHistory({
    history,
    navigation: history,
    schedule,
    store,
  });
  const unsubscribe = store.subscribeActions(controller.handleStoreAction);
  history.onPopState = controller.handlePopState;
  controller.initialize(store.getState());
  return {
    controller,
    history,
    dispose() {
      unsubscribe();
      controller.dispose();
    },
  };
};
