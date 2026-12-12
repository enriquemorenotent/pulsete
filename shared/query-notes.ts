import type { BufferState } from './protocol-chat.js';

type Notes = Pick<BufferState, 'notes' | 'target'>;

const recoveredNotes = (candidate: Notes) =>
  `\n\n---\nRecovered notes from ${candidate.target}:\n\n${candidate.notes}`;

export const mergeQueryNotes = (source: Pick<Notes, 'notes'>, candidate: Notes) => {
  if (!source.notes || source.notes === candidate.notes) return candidate.notes;
  if (!candidate.notes) return source.notes;
  return source.notes + recoveredNotes(candidate);
};

// The server merged the persisted notes before announcing the replacement.
// Substitute the pending edit for the old copy, keeping the survivor's notes.
export const rebaseQueryNotes = (merged: Notes, candidate: Notes, pending: string) => {
  if (merged.notes === candidate.notes || merged.notes === pending) return pending;
  const suffix = recoveredNotes(candidate);
  const notes = candidate.notes && merged.notes?.endsWith(suffix)
    ? merged.notes.slice(0, -suffix.length)
    : merged.notes;
  return mergeQueryNotes({ notes }, { target: candidate.target, notes: pending }) ?? '';
};
