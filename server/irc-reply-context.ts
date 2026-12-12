import { canRetainLateReply } from './irc-reply-context-types.js';
import { chatPayload } from './irc-message-text.js';
import {
  createChannelListReplyContext,
  createChannelReplyContext,
  createFriendPresenceIsonReplyContext,
  createIsonReplyContext,
  createMessageReplyContext,
  createNickReplyContext,
  createRawListReplyContext,
  createRawTargetReplyContext,
  createReplyContextFromRaw,
  createWhoisReplyContext,
  createWhoReplyContext,
} from './irc-reply-context-create.js';
import {
  getReplyPriority,
  prefersFifoReplyOrder,
  refreshReplyContextAfterMatch,
  resolveReplyContext,
  type ReplyMatch,
} from './irc-reply-context-resolve.js';
import {
  getExactDuplicateReplyIndexes,
  isAmbiguousReplyMatch,
  selectReplyContext,
  shouldDiscardUntargetedRawModeMatches,
} from './irc-reply-context-select.js';
import type { PendingReplyContext } from './irc-reply-context-types.js';
import { isChannelTarget, isSameIrcIdentifier } from './irc-parser.js';

export type { PendingReplyContext } from './irc-reply-context-types.js';
export {
  createChannelListReplyContext,
  createChannelReplyContext,
  createFriendPresenceIsonReplyContext,
  createIsonReplyContext,
  createMessageReplyContext,
  createNickReplyContext,
  createRawListReplyContext,
  createRawTargetReplyContext,
  createReplyContextFromRaw,
  createWhoisReplyContext,
  createWhoReplyContext,
};

export const consumeReplyTarget = (
  contexts: PendingReplyContext[],
  command: string,
  params: string[],
  nick: string | null,
  rawTarget?: string,
  label?: string | null
) => {
  const context = consumeReplyContext(contexts, command, params, nick, rawTarget, label);
  if (!context || !('sourceTarget' in context)) {
    return null;
  }
  return context.sourceTarget;
};

export const consumeReplyContext = (
  contexts: PendingReplyContext[],
  command: string,
  params: string[],
  nick: string | null,
  rawTarget?: string,
  label?: string | null
) => {
  const now = Date.now();

  // Only live messages from our own nick enter this path. Without a label,
  // consume one matching send in wire order, never just the latest target.
  if (!label && command === 'PRIVMSG' && rawTarget) {
    const index = contexts.findIndex(context => {
      if (context.kind !== 'message' || !context.pendingMessage || context.label) return false;
      const { kind, body } = context.pendingMessage;
      return isSameIrcIdentifier(rawTarget, context.target, context.rules?.caseMapping)
        && params[1] === chatPayload(body, kind === 'action');
    });
    if (index < 0) return null;
    const context = contexts.splice(index, 1)[0]!;
    context.action?.finish('confirmed');
    return context;
  }

  for (let index = contexts.length - 1; index >= 0; index -= 1) {
    const context = contexts[index]!;
    if (context.expiresAt < now && !canRetainLateReply(context)) {
      contexts.splice(index, 1);
    }
  }

  const candidateIndexes = label
    ? contexts
      .map((context, index) => (context?.label === label ? index : -1))
      .filter((index) => index !== -1)
    : contexts.map((_context, index) => index);

  const matches: ReplyMatch[] = [];
  for (const index of candidateIndexes) {
    const context = contexts[index];
    if (!context || ((context.expiresAt < now || context.action?.state === 'unknown') && (!label || context.label !== label))) {
      continue;
    }
    if (label && context.label === label) {
      const labeledResolution = resolveLabeledReplyContext(context, command, params, nick);
      if (labeledResolution.matched) {
        matches.push({ index, context, resolution: labeledResolution });
        continue;
      }
    }
    const messageAwayResolution = resolveMessageAwayReplyContext(context, command, params);
    if (messageAwayResolution.matched) {
      matches.push({ index, context, resolution: messageAwayResolution });
      continue;
    }
    const resolution = resolveReplyContext(context, command, params, nick);
    if (!resolution.matched) {
      continue;
    }
    matches.push({ index, context, resolution });
  }

  if (matches.length === 0) {
    return null;
  }

  const highestPriority = Math.max(...matches.map((match) => getReplyPriority(match.context)));
  const prioritized = matches.filter((match) => getReplyPriority(match.context) === highestPriority);
  // An unlabeled error for a busy target cannot identify which text was
  // rejected. Keep all candidates available for actual echoes or timeout.
  if (!label && prioritized.length > 1 && (command === 'FAIL' || /^\d{3}$/.test(command) && command !== '301')
    && prioritized.every(({ context }) => context.kind === 'message' && context.pendingMessage)) return null;
  if (isAmbiguousReplyMatch(prioritized, command) || shouldDiscardUntargetedRawModeMatches(prioritized, command)) {
    for (const match of prioritized) match.context.action?.finish('unknown');
    discardReplyContexts(contexts, prioritized);
    return null;
  }

  const selected = selectReplyContext(prioritized, prefersFifoReplyOrder(command, params));
  if (selected.resolution.done) {
    const failed = command === 'FAIL' || /^[45]\d{2}$/.test(command) || ['263', '716', '717'].includes(command);
    const messageConfirmation = !!label && (command === 'ACK' || (
      ['PRIVMSG', 'NOTICE', 'TAGMSG'].includes(command)
      && selected.context.kind === 'message'
      && (!selected.context.pendingMessage || command === selected.context.outboundCommand)
      && isSameIrcIdentifier(params[0] ?? '', selected.context.target, selected.context.rules?.caseMapping)
    ));
    const outcome = failed ? 'failed'
      : command === 'WARN' || command === 'NOTE' || (selected.context.kind === 'message' && !messageConfirmation)
        ? 'unknown' : 'confirmed';
    // Informational replies can precede the echo or a rejection.
    if (outcome === 'unknown' && selected.context.kind === 'message' && (label || selected.context.pendingMessage)) {
      retargetMessageAwayContext(selected.context, command);
      return selected.context;
    }
    selected.context.action?.finish(outcome);
    const exactDuplicateIndexes = getExactDuplicateReplyIndexes(prioritized, selected);
    if (exactDuplicateIndexes.length > 0) {
      for (const index of exactDuplicateIndexes) contexts[index]?.action?.finish(outcome);
      discardReplyIndexes(contexts, exactDuplicateIndexes);
    } else {
      contexts.splice(selected.index, 1);
    }
  } else {
    refreshReplyContextAfterMatch(selected.context, nick);
    selected.context.action?.refresh(selected.context.expiresAt);
  }
  retargetMessageAwayContext(selected.context, command);
  return selected.context;
};

const resolveMessageAwayReplyContext = (
  context: PendingReplyContext,
  command: string,
  params: string[],
) => (
  context.kind === 'message'
  && command === '301'
  && isSameIrcIdentifier(params[1] ?? '', context.target, context.rules?.caseMapping)
    ? { matched: true, done: true }
    : { matched: false, done: false }
);

const retargetMessageAwayContext = (context: PendingReplyContext, command: string) => {
  if (context.kind === 'message' && command === '301') {
    context.sourceTarget = context.target;
  }
};

const resolveLabeledReplyContext = (
  context: PendingReplyContext,
  command: string,
  params: string[],
  nick: string | null,
) => {
  if (command === 'ACK' || command === 'FAIL' || command === 'WARN' || command === 'NOTE') {
    return { matched: true, done: true };
  }
  if (
    (command === 'PRIVMSG' || command === 'NOTICE' || command === 'TAGMSG')
    && context.kind === 'message'
  ) {
    const rawTarget = params[0] ?? '';
    const matchesDirectTarget = !isChannelTarget(context.target, context.rules) && isSameIrcIdentifier(rawTarget, context.target, context.rules?.caseMapping);
    const matchesSelfEcho = isChannelTarget(context.target, context.rules) && isSameIrcIdentifier(rawTarget, context.target, context.rules?.caseMapping);
    if ((matchesDirectTarget || matchesSelfEcho) && (nick || rawTarget)) {
      return { matched: true, done: true };
    }
  }
  return resolveReplyContext(context, command, params, nick);
};
const discardReplyContexts = (contexts: PendingReplyContext[], matches: ReplyMatch[]) => {
  const discardIndexes = matches
    .filter((match) => match.resolution.done)
    .map((match) => match.index);
  discardReplyIndexes(contexts, discardIndexes);
};

const discardReplyIndexes = (contexts: PendingReplyContext[], indexes: number[]) => {
  const discardIndexes = indexes.slice().sort((left, right) => right - left);
  for (const index of discardIndexes) {
    contexts.splice(index, 1);
  }
};
