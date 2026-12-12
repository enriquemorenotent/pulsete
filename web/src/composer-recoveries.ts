import type { BufferDraft, RecoveredDraft } from '../../shared/protocol-preferences.js';

type RecoveryState = {
  entries: RecoveredDraft[];
  selectedId?: string;
};

// Recovered drafts sit between the main draft and sent-message history.
// Stepping through them never changes which text is saved in another slot.
export class ComposerRecoveries {
  private readonly states = new Map<string, RecoveryState>();
  private readonly dirty = new Map<string, Map<string, string>>();

  get(bufferId: string | null) {
    return bufferId ? this.states.get(bufferId) : undefined;
  }

  selected(bufferId: string | null) {
    const state = this.get(bufferId);
    return state?.entries.find(entry => entry.id === state.selectedId);
  }

  select(bufferId: string, id: string) {
    const state = this.get(bufferId);
    if (!state?.entries.some(entry => entry.id === id)) return false;
    this.states.set(bufferId, { ...state, selectedId: id });
    return true;
  }

  step(bufferId: string | null, direction: 'older' | 'newer') {
    if (!bufferId) return false;
    const state = this.get(bufferId);
    if (!state) return false;
    const { entries, selectedId } = state;
    const current = selectedId ? entries.findIndex(entry => entry.id === selectedId) : entries.length;
    const next = current + (direction === 'older' ? -1 : 1);
    if (next < 0 || next > entries.length) return false;
    this.states.set(bufferId, { entries, selectedId: entries[next]?.id });
    return true;
  }

  edit(bufferId: string, id: string, body: string) {
    const edits = this.dirty.get(bufferId) ?? new Map<string, string>();
    edits.set(id, body);
    this.dirty.set(bufferId, edits);
    const entries = new Map(this.get(bufferId)?.entries.map(entry => [entry.id, entry.body]));
    if (body) entries.set(id, body);
    else entries.delete(id);
    this.replace(bufferId, entries);
  }

  apply(drafts: readonly BufferDraft[]) {
    let changed = false;
    const incoming = new Map(drafts.filter(draft => draft.recovered?.length)
      .map(draft => [draft.bufferId, draft.recovered]));
    for (const bufferId of new Set([...this.states.keys(), ...incoming.keys(), ...this.dirty.keys()])) {
      const entries = new Map(incoming.get(bufferId)?.map(entry => [entry.id, entry.body]));
      const edits = this.dirty.get(bufferId);
      if (edits) {
        for (const [id, body] of edits) {
          if ((entries.get(id) ?? '') === body) edits.delete(id);
          else if (body) entries.set(id, body);
          else entries.delete(id);
        }
        if (!edits.size) this.dirty.delete(bufferId);
      }
      if (this.replace(bufferId, entries)) changed = true;
    }
    return changed;
  }

  prune(active: Set<string>) {
    const before = this.states.size;
    for (const key of this.states.keys()) if (!active.has(key)) this.states.delete(key);
    for (const key of this.dirty.keys()) if (!active.has(key)) this.dirty.delete(key);
    return before !== this.states.size;
  }

  private replace(bufferId: string, entries: Map<string, string>) {
    if (!entries.size) return this.states.delete(bufferId);
    const previous = this.get(bufferId);
    const next = Array.from(entries, ([id, body]) => ({ id, body }));
    if (previous?.entries.length === next.length && previous.entries.every(({ id, body }, i) =>
      id === next[i]?.id && body === next[i]?.body)) return false;
    const selectedId = previous?.selectedId;
    this.states.set(bufferId, {
      entries: next,
      selectedId: selectedId && entries.has(selectedId) ? selectedId : undefined,
    });
    return true;
  }
}
