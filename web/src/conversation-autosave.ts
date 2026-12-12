import { mergeQueryNotes, rebaseQueryNotes } from '../../shared/query-notes.js';
import type { AppStoreApi } from './app-store.js';
import type { AutosaveQueue, SaveResult } from './autosave-queue.js';
import type { ComposerStoreApi } from './composer-store.js';
import type { ConversationActions } from './app-actions-types.js';

type Options = {
  composer: Pick<ComposerStoreApi, 'getPrimaryDraft' | 'setPrimaryDraft' | 'setRecoveredDraft'>;
  drafts: AutosaveQueue;
  notes: AutosaveQueue;
  saveBufferNotes: ConversationActions['saveBufferNotes'];
};

const recoveryPrefix = (bufferId: string) => `recovery:${encodeURIComponent(bufferId)}:`;
type SaveDraft = (bufferId: string, body: string, signal: AbortSignal, recoveryId?: string) => Promise<SaveResult>;

// Pending writes may outlive their editor, including a cleared recovery
// that no longer appears in the UI. Retire them from the queue itself.
function takeRecoveries(drafts: AutosaveQueue, bufferId: string) {
  const prefix = recoveryPrefix(bufferId);
  const pending = new Map<string, string>();
  for (const key of drafts.keys()) {
    if (!key.startsWith(prefix)) continue;
    const body = drafts.take(key);
    if (body !== undefined) pending.set(key.slice(prefix.length), body);
  }
  return pending;
}

export const subscribeDraftSaves = (
  composer: ComposerStoreApi, drafts: AutosaveQueue, saveDraft: SaveDraft,
) => composer.subscribeDrafts((bufferId, body, recoveryId) => {
  if (!recoveryId) {
    drafts.enqueue(bufferId, body);
    return;
  }
  // Keep the writes independent, but drain them together on desktop quit.
  drafts.enqueue(recoveryPrefix(bufferId) + recoveryId, body, (_key, value, signal) =>
    saveDraft(bufferId, value, signal, recoveryId));
});

// Listen synchronously. React prunes the old editor as soon as the new
// buffer list is rendered, possibly before either debounce timer has fired.
export const followConversationEdits = (store: AppStoreApi, {
  composer, drafts, notes, saveBufferNotes,
}: Options) => store.subscribeActions(({ action, previousState, state }) => {
  if (action.type === 'remove-network') {
    for (const buffer of previousState.domain.buffers) {
      if (buffer.networkId !== action.networkId) continue;
      drafts.take(buffer.id);
      takeRecoveries(drafts, buffer.id);
      notes.take(`buffer:${buffer.id}`);
    }
    notes.take(`network:${action.networkId}`);
    return;
  }
  // Closing a chat keeps its saved draft. Only an explicit replacement
  // means that the old ID can no longer be written.
  if (action.type !== 'remove-buffer' || !action.replacementBufferId) return;
  const from = previousState.domain.buffers.find(b => b.id === action.bufferId);
  const to = state.domain.buffers.find(b => b.id === action.replacementBufferId);
  if (!to || to.networkId !== action.networkId || to.id === action.bufferId
    || (from && from.networkId !== to.networkId)) return;

  for (const [id, text] of takeRecoveries(drafts, action.bufferId)) {
    composer.setRecoveredDraft(to.id, text, id);
  }
  const pendingFrom = drafts.take(action.bufferId);
  const pendingTo = drafts.getSnapshot(to.id)?.value;
  const savedTo = state.domain.drafts.find(d => d.bufferId === to.id)?.body;
  // The server may just have transferred a saved draft into a locally edited,
  // previously empty destination. Its next autosave would erase that draft.
  const body = pendingFrom ?? (pendingTo !== undefined && !savedTo
    ? previousState.domain.drafts.find(d => d.bufferId === action.bufferId)?.body
    : undefined);
  if (body !== undefined) {
    const existing = pendingTo ?? (composer.getPrimaryDraft(to.id) || savedTo);
    if (!existing || existing === body) {
      composer.setPrimaryDraft(to.id, body);
    } else if (body) {
      if (!composer.getPrimaryDraft(to.id)) composer.setPrimaryDraft(to.id, existing);
      const recoveryId = crypto.randomUUID();
      composer.setRecoveredDraft(to.id, body, recoveryId);
      drafts.flush(recoveryPrefix(to.id) + recoveryId);
      drafts.flush(to.id);
      store.dispatch({ type: 'set-banner', banner: {
        kind: 'notice', message: `Two drafts were kept. Press Up in ${to.target} to recover the other draft.`,
      } });
    }
  }

  const pending = notes.take(`buffer:${action.bufferId}`);
  if (!from) return;
  const key = `buffer:${to.id}`;
  const current = notes.getSnapshot(key)?.value;
  let text: string;
  if (current !== undefined && (pending !== undefined || from.notes)) {
    text = mergeQueryNotes({ notes: current }, { ...from, notes: pending ?? from.notes }) ?? '';
  } else if (pending !== undefined) {
    text = rebaseQueryNotes(to, from, pending);
  } else {
    return;
  }
  notes.enqueue(key, text, async (_key, value, signal) => Boolean(await saveBufferNotes(to, value, signal)));
});
