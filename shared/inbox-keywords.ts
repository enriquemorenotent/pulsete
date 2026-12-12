import { getVisibleIrcText } from './irc-format.js';
import { normalizeInboxKeyword } from './protocol-inbox.js';

export const inboxMessageText = (body: string) => normalizeInboxKeyword(getVisibleIrcText(body));

// The index and preview use identical word boundaries and literal punctuation.
// Prefer a full phrase when a shorter keyword starts at the same position.
export const inboxKeywordPattern = (keywords: readonly string[]) => {
  if (!keywords.length) return null;
  const alternatives = [...keywords].sort((a, b) => b.length - a.length)
    .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const word = '[\\p{L}\\p{M}\\p{N}_]';
  return new RegExp(`(?<!${word})(?:${alternatives.join('|')})(?!${word})`, 'giu');
};
