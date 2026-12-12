import { defaultIrcServerRules, type IrcServerRules } from '../shared/irc-server-rules.js';
import { isChannelTarget } from './irc-parser.js';
import { type ChannelReplyOperation, type PendingReplyContext, replyContextTtlMs } from './irc-reply-context-types.js';

export const createMessageReplyContext = (
  sourceTarget: string,
  target: string,
  optimisticMessageId?: string,
  outboundCommand: 'PRIVMSG' | 'NOTICE' = 'PRIVMSG',
  commandLike = false,
  retryDraft?: string,
): Extract<PendingReplyContext, { kind: 'message' }> => {
  const expiresAt = Date.now() + replyContextTtlMs;
  const completion = commandLike ? 'burst' : 'single';
  return {
    kind: 'message',
    sourceTarget,
    target,
    outboundCommand,
    commandLike,
    completion,
    maxExpiresAt: completion === 'burst' ? expiresAt : undefined,
    replyNick: null,
    optimisticMessageId,
    retryDraft,
    expiresAt,
  };
};

export const createWhoReplyContext = (sourceTarget: string, target: string, background = false): PendingReplyContext => ({
  kind: 'who', sourceTarget, target, background, expiresAt: Date.now() + replyContextTtlMs,
});

export const createWhoisReplyContext = (sourceTarget: string, nick: string): PendingReplyContext => ({
  kind: 'whois',
  sourceTarget,
  nick,
  expiresAt: Date.now() + replyContextTtlMs,
});

export const createRawTargetReplyContext = (
  sourceTarget: string,
  command: 'MODE',
  target: string
): PendingReplyContext => ({
  kind: 'raw-target',
  sourceTarget,
  command,
  target,
  expiresAt: Date.now() + replyContextTtlMs,
});

export const createRawListReplyContext = (sourceTarget: string): PendingReplyContext => ({
  kind: 'raw-list',
  sourceTarget,
  expiresAt: Date.now() + replyContextTtlMs,
});

export const createChannelListReplyContext = (requestId: string): PendingReplyContext => ({
  kind: 'channel-list',
  requestId,
  expiresAt: Number.POSITIVE_INFINITY,
});

export const createChannelReplyContext = (
  sourceTarget: string,
  channel: string,
  operation: ChannelReplyOperation,
  options: { failedJoinBufferId?: string; requestedTopic?: string; background?: boolean } = {}
): PendingReplyContext => ({
  kind: 'channel',
  sourceTarget,
  channel,
  operation,
  failedJoinBufferId: options.failedJoinBufferId,
  requestedTopic: options.requestedTopic,
  background: options.background,
  expiresAt: Date.now() + replyContextTtlMs,
});

export const createNickReplyContext = (sourceTarget: string, requestedNick: string): PendingReplyContext => ({
  kind: 'nick',
  sourceTarget,
  requestedNick,
  expiresAt: Date.now() + replyContextTtlMs,
});

export const createIsonReplyContext = (sourceTarget: string): PendingReplyContext => ({
  kind: 'ison',
  sourceTarget,
  expiresAt: Date.now() + replyContextTtlMs,
});

export const createFriendPresenceIsonReplyContext = (
  snapshotId: number,
): PendingReplyContext => ({
  kind: 'friend-presence-ison',
  snapshotId,
  expiresAt: Date.now() + replyContextTtlMs,
});

export const createReplyContextFromRaw = (sourceTarget: string, raw: string, rules: IrcServerRules = defaultIrcServerRules): PendingReplyContext | null => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const [commandToken = '', ...rest] = trimmed.split(/\s+/);
  const command = commandToken.toUpperCase();
  if ((command === 'PRIVMSG' || command === 'NOTICE') && rest[0]) {
    const messageText = rest.slice(1).join(' ').replace(/^:/, '').trim();
    return createMessageReplyContext(sourceTarget, rest[0], undefined, command, messageText.startsWith('!'));
  }
  if (command === 'WHO') {
    return createWhoReplyContext('server', rest[0] ?? '0');
  }
  if (command === 'WHOIS') {
    return rest.at(-1) ? createWhoisReplyContext(sourceTarget, rest.at(-1) as string) : null;
  }
  if (command === 'ISON') {
    return createIsonReplyContext(sourceTarget);
  }
  if (command === 'LIST') {
    return createRawListReplyContext(sourceTarget);
  }
  if (command === 'TOPIC' && rest[0]) {
    return createChannelReplyContext(
      rest.length === 1 ? 'server' : sourceTarget,
      rest[0],
      rest.length === 1 ? 'topic-query' : 'topic-set',
      rest.length === 1 ? {} : { requestedTopic: rest.slice(1).join(' ').replace(/^:/, '') }
    );
  }
  if ((command === 'JOIN' || command === 'PART') && rest[0]) {
    return createChannelReplyContext(sourceTarget, rest[0], command.toLowerCase() as 'join' | 'part');
  }
  if (command === 'MODE' && rest[0] && !isChannelTarget(rest[0], rules)) {
    return createRawTargetReplyContext('server', 'MODE', rest[0]);
  }
  if (command === 'NAMES' && rest[0] && isChannelTarget(rest[0], rules)) {
    return createChannelReplyContext('server', rest[0], 'names');
  }
  if (command === 'NICK' && rest[0]) {
    return createNickReplyContext(sourceTarget, rest[0]);
  }
  return null;
};
