import { mergeQueryNotes, rebaseQueryNotes } from '../../shared/query-notes.js';
import type { AppStoreApi } from './app-store.js';
import type { AutosaveQueue } from './autosave-queue.js';
import type { ComposerStoreApi } from './composer-store.js';
import type { ConversationActions } from './app-actions-types.js';

type Options = {
  composer: Pick<ComposerStoreApi, 'getDraft' | 'setDraft' | 'recoverRejectedDraft'>;
  drafts: AutosaveQueue;
  notes: AutosaveQueue;
  saveBufferNotes: ConversationActions['saveBufferNotes'];
};

// Listen synchronously. React prunes the old editor as soon as the new
// buffer list is rendered, possibly before either debounce timer has fired.
export const followConversationEdits = (store: AppStoreApi, {
  composer, drafts, notes, saveBufferNotes,
}: Options) => store.subscribeActions(({ action, previousState, state }) => {
  if (action.type === 'remove-network') {
    for (const buffer of previousState.domain.buffers) {
      if (buffer.networkId !== action.networkId) continue;
      drafts.take(buffer.id);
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

  const body = drafts.take(action.bufferId);
  if (body !== undefined) {
    const existing = drafts.getSnapshot(to.id)?.value
      ?? (composer.getDraft(to.id) || state.domain.drafts.find(d => d.bufferId === to.id)?.body);
    const old = previousState.domain.drafts.find(d => d.bufferId === action.bufferId)?.body;
    if (!existing || existing === old || existing === body) {
      composer.setDraft(to.id, body);
    } else if (body) {
      if (!composer.getDraft(to.id)) composer.setDraft(to.id, existing);
      composer.recoverRejectedDraft(to.id, body);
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
