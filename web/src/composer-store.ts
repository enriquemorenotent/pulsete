import { useSyncExternalStore } from 'react';
import { ComposerRecoveries } from './composer-recoveries.js';
import {
  appendRejectedComposerHistoryEntry,
  initialComposerDraftState,
  type ComposerController,
  type ComposerDraftState,
  pruneComposerDraftContexts,
  pushComposerHistoryEntryForContext,
  readComposerDraft,
  setComposerDraftForContext,
  stepComposerHistoryForContext,
} from './composer-history.js';
import type { BufferDraft } from '../../shared/protocol-preferences.js';

type Listener = () => void;
type DraftListener = (bufferId: string, body: string, recoveryId?: string) => void;

export type ComposerStoreApi = ComposerController & {
  recoverRejectedDraft: (bufferId: string, body: string) => 'restored' | 'history';
  getState: () => ComposerDraftState;
  subscribe: (listener: Listener) => () => void;
  subscribeDrafts: (listener: DraftListener) => () => void;
  getPrimaryDraft: ComposerController['getDraft'];
  setPrimaryDraft: (bufferId: string, body: string) => void;
  setRecoveredDraft: (bufferId: string, body: string, id: string) => void;
  requestDraftEdit: (bufferId: string, id: string) => void;
  getRecoveries: ComposerRecoveries['get'];
  applyServerDrafts: (drafts: readonly BufferDraft[]) => void;
};

const notifyListeners = (listeners: Set<Listener>) => {
  for (const listener of listeners) {
    listener();
  }
};

// While browsing sent messages the editor displays a history entry. The
// primary draft is the text that Down will restore after leaving history.
const syncPrimaryDraft = (state: ComposerDraftState, key: string, body: string) => {
  const context = state[key];
  if (context?.history.index == null) return setComposerDraftForContext(state, key, body);
  if (context.history.draftBeforeNavigation === body) return state;
  return {
    ...state,
    [key]: { ...context, history: { ...context.history, draftBeforeNavigation: body } },
  };
};

export const createComposerStore = (
  initialState: ComposerDraftState = initialComposerDraftState,
): ComposerStoreApi => {
  let state = initialState;
  const listeners = new Set<Listener>();
  const draftListeners = new Set<DraftListener>();
  const recoveries = new ComposerRecoveries();
  const requestedEdits = new Map<string, string>();
  let serverDraftBufferIds = new Set<string>();
  const dirtyDrafts = new Map<string, string>();

  const update = (
    updater: (current: ComposerDraftState) => ComposerDraftState,
    recoveriesChanged = false,
  ) => {
    const nextState = updater(state);
    if (nextState === state && !recoveriesChanged) {
      return;
    }
    state = nextState;
    notifyListeners(listeners);
  };

  const inHistory = (key: string | null) => !!key && state[key]?.history.index != null;
  const getDraft = (key: string | null) =>
    (!inHistory(key) ? recoveries.selected(key)?.body : undefined) ?? readComposerDraft(state, key);
  const setPrimaryDraft = (bufferId: string, body: string, editVisible = false) => {
    dirtyDrafts.set(bufferId, body);
    const set = editVisible ? setComposerDraftForContext : syncPrimaryDraft;
    update(current => set(current, bufferId, body));
    for (const listener of draftListeners) listener(bufferId, body);
  };
  const setRecoveredDraft = (bufferId: string, body: string, id: string) => {
    recoveries.edit(bufferId, id, body);
    notifyListeners(listeners);
    for (const listener of draftListeners) listener(bufferId, body, id);
  };
  const step = (key: string | null, direction: 'older' | 'newer') => {
    if (!inHistory(key) && recoveries.step(key, direction)) notifyListeners(listeners);
    else update(current => stepComposerHistoryForContext(current, key, direction));
  };

  return {
    getDraft,
    setPrimaryDraft,
    setRecoveredDraft,
    requestDraftEdit: (bufferId, id) => requestedEdits.set(bufferId, id),
    getPrimaryDraft: key => key && inHistory(key) ? state[key].history.draftBeforeNavigation : readComposerDraft(state, key),
    getRecoveries: key => inHistory(key) ? undefined : recoveries.get(key),
    recoverRejectedDraft: (bufferId, body) => {
      if (getDraft(bufferId) || inHistory(bufferId)) {
        update((current) => appendRejectedComposerHistoryEntry(current, bufferId, body));
        return 'history';
      }
      setPrimaryDraft(bufferId, body);
      return 'restored';
    },
    applyServerDrafts: (drafts) => {
      let recoveriesChanged = recoveries.apply(drafts);
      // Only select the new draft in the window that asked to edit it, and
      // only once the server has durably moved it out of the outbox.
      const selectedEdits = new Set<string>();
      for (const [bufferId, id] of requestedEdits) {
        if (recoveries.select(bufferId, id)) {
          selectedEdits.add(bufferId);
          recoveriesChanged = true;
        } else if (drafts.some(d => d.bufferId === bufferId && d.outgoing?.some(item => item.id === id))) continue;
        requestedEdits.delete(bufferId);
      }
      const incoming = new Map(drafts.map((draft) => [draft.bufferId, draft.body]));
      const nextServerDraftBufferIds = new Set(incoming.keys());
      update((current) => {
        let next = current;
        for (const bufferId of new Set([...serverDraftBufferIds, ...nextServerDraftBufferIds])) {
          const body = incoming.get(bufferId) ?? '';
          const dirty = dirtyDrafts.get(bufferId);
          if (dirty === body) dirtyDrafts.delete(bufferId);
          const context = next[bufferId];
          if (selectedEdits.has(bufferId) && context?.history.index != null) {
            next = { ...next, [bufferId]: {
              draft: context.history.draftBeforeNavigation,
              history: { ...context.history, index: null, draftBeforeNavigation: '' },
            } };
          }
          next = syncPrimaryDraft(next, bufferId, dirty ?? body);
        }
        return next;
      }, recoveriesChanged);
      serverDraftBufferIds = nextServerDraftBufferIds;
    },
    getState: () => state,
    hasDraft: key => Boolean(getDraft(key).trim() || recoveries.get(key)),
    pruneContexts: (contextKeys) => {
      const active = new Set(contextKeys);
      for (const id of requestedEdits.keys()) if (!active.has(id)) requestedEdits.delete(id);
      const recoveriesChanged = recoveries.prune(active);
      for (const id of dirtyDrafts.keys()) {
        if (!active.has(id)) dirtyDrafts.delete(id);
      }
      update((current) => pruneComposerDraftContexts(current, active), recoveriesChanged);
    },
    recordComposerEntry: (contextKey, entry) => {
      update((current) => pushComposerHistoryEntryForContext(current, contextKey, entry));
    },
    recallNewerDraft: key => step(key, 'newer'),
    recallOlderDraft: key => step(key, 'older'),
    setDraft: (contextKey, value) => {
      if (!contextKey) return;
      const selected = !inHistory(contextKey) && recoveries.selected(contextKey);
      if (selected) setRecoveredDraft(contextKey, value, selected.id);
      else setPrimaryDraft(contextKey, value, true);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeDrafts(listener) {
      draftListeners.add(listener);
      return () => {
        draftListeners.delete(listener);
      };
    },
  };
};

export const useComposerDraft = (
  composer: ComposerStoreApi,
  contextKey: string | null,
) =>
  useSyncExternalStore(
    composer.subscribe,
    () => composer.getDraft(contextKey),
    () => composer.getDraft(contextKey),
  );
