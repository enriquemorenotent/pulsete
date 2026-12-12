import { removeChannelUser, upsertChannelUser } from '../shared/channel-users.js';
import type { ChannelUserState } from '../shared/protocol-chat.js';
import type { IrcChannelStateContext } from './irc-contexts.js';
import { emitPendingChannel, emitPendingChannelRemoved, emitStatus } from './irc-emit.js';
import { findIrcCaseMatch } from './irc-parser.js';
import type { PendingReplyContext } from './irc-reply-context-types.js';
import type { ChannelSessionPhase, ChannelSessionState } from './irc-state-types.js';

export const updateChannelUsers = (
  connection: IrcChannelStateContext,
  channel: string,
  nick: string | null,
  joined: boolean,
  details: Partial<ChannelUserState> = {}
) => {
  const channelKey = resolveTrackedChannelKey(connection, channel) ?? channel;
  const current = connection.channels.users.get(channelKey) ?? [];
  const nextUsers = !nick
    ? current
    : joined
      ? upsertChannelUser(current, {
          nick,
          mode: details.mode ?? 'normal',
          modes: details.modes,
          away: details.away ?? false,
          account: details.account ?? null,
          username: details.username ?? null,
          host: details.host ?? null,
          realname: details.realname ?? null,
        }, connection.lifecycle.serverSupport.rules)
      : removeChannelUser(current, nick, connection.lifecycle.serverSupport.rules);
  connection.channels.users.set(channelKey, nextUsers);
  return nextUsers;
};

export const getTrackedChannelUsers = (connection: IrcChannelStateContext, channel: string) => {
  const key = resolveTrackedChannel(connection, channel);
  return key ? connection.channels.users.get(key) ?? [] : [];
};

export const setTrackedChannelUsers = (
  connection: IrcChannelStateContext,
  channel: string,
  users: ChannelUserState[]
) => {
  const key = resolveTrackedChannelKey(connection, channel) ?? channel;
  connection.channels.users.set(key, users);
  return users;
};

export const getTrackedChannelUserEntries = (connection: IrcChannelStateContext) =>
  Array.from(connection.channels.users.entries(), ([channel, users]) => [channel, users] as [string, ChannelUserState[]]);

export const resolveTrackedChannel = (connection: IrcChannelStateContext, channel: string) =>
  resolveTrackedChannelKey(connection, channel, false);

export const clearExpiredChannelSessions = (connection: IrcChannelStateContext) => {
  connection.prunePendingReplyContexts();
};

export const getChannelSession = (connection: IrcChannelStateContext, channel: string) => {
  const key = resolveTrackedChannelKey(connection, channel, false);
  return key ? connection.channels.sessions.get(key) ?? null : null;
};

export const listPendingChannels = (connection: IrcChannelStateContext) =>
  Array.from(connection.channels.sessions.values())
    .filter((session) => session.phase === 'joining' && session.visiblePending)
    .map((session) => ({ networkId: connection.profile.id, channel: session.channel }));

export const trackChannel = (connection: IrcChannelStateContext, channel: string) =>
  rememberReconnectChannel(connection, setChannelSession(connection, channel, 'joined', { visiblePending: false }).channel);

export const untrackChannel = (connection: IrcChannelStateContext, channel: string) => {
  forgetReconnectChannel(connection, channel);
  removeChannelSession(connection, channel);
};

export const setReconnectChannels = (connection: IrcChannelStateContext, channels: string[]) => {
  connection.channels.reconnectChannels.clear();
  for (const channel of channels) {
    rememberReconnectChannel(connection, channel);
  }
};

export const listReconnectChannels = (connection: IrcChannelStateContext) =>
  Array.from(connection.channels.reconnectChannels);

export const rememberReconnectChannel = (connection: IrcChannelStateContext, channel: string) => {
  const existing = findIrcCaseMatch(connection.channels.reconnectChannels, channel, connection.lifecycle.serverSupport.rules.caseMapping);
  if (existing) {
    return existing;
  }
  connection.channels.reconnectChannels.add(channel);
  return channel;
};

export const forgetReconnectChannel = (connection: IrcChannelStateContext, channel: string) => {
  const existing = findIrcCaseMatch(connection.channels.reconnectChannels, channel, connection.lifecycle.serverSupport.rules.caseMapping);
  if (existing) {
    connection.channels.reconnectChannels.delete(existing);
  }
  return existing;
};

export const removeChannelSession = (connection: IrcChannelStateContext, channel: string) => {
  connection.history.session?.left(channel);
  const key = resolveTrackedChannelKey(connection, channel, false);
  if (!key) {
    return null;
  }
  const session = connection.channels.sessions.get(key) ?? null;
  connection.channels.users.delete(key);
  if (!session) {
    return null;
  }
  finishChannelJoinAction(session, 'cancelled');
  connection.channels.sessions.delete(key);
  hidePendingChannel(connection, session);
  return { ...session, joinAction: null };
};

export const handleSelfChannelDeparture = (connection: IrcChannelStateContext, channel: string) => {
  const session = getChannelSession(connection, channel);
  if (session?.phase === 'joining') {
    setTrackedChannelUsers(connection, channel, []);
    setChannelSession(connection, channel, 'joining', {
      sourceTarget: session.sourceTarget,
      visiblePending: session.visiblePending,
      previouslyJoined: false,
    });
    return;
  }
  removeChannelSession(connection, channel);
};

export const setChannelSession = (
  connection: IrcChannelStateContext,
  channel: string,
  phase: ChannelSessionPhase,
  options: { sourceTarget?: string; visiblePending?: boolean; previouslyJoined?: boolean } = {}
) => {
  const key = resolveTrackedChannelKey(connection, channel) ?? channel;
  const current = connection.channels.sessions.get(key) ?? null;
  const existingUsers = connection.channels.users.get(key) ?? [];
  if (current) {
    finishChannelJoinAction(current, phase === 'joined' ? 'confirmed' : 'cancelled');
  }
  const next: ChannelSessionState = {
    channel: current?.channel ?? channel,
    phase,
    sourceTarget: options.sourceTarget ?? current?.sourceTarget ?? 'server',
    visiblePending: options.visiblePending ?? current?.visiblePending ?? false,
    previouslyJoined: options.previouslyJoined ?? current?.previouslyJoined ?? false,
    joinAction: null,
  };
  if (phase === 'joining') {
    next.previouslyJoined = options.previouslyJoined ?? (
      current?.phase === 'joined' || current?.previouslyJoined === true || existingUsers.length > 0
    );
    next.joinAction = startChannelJoinAction(connection, next.channel);
  } else {
    next.visiblePending = false;
    next.previouslyJoined = false;
  }
  connection.channels.sessions.set(key, next);
  if (!current?.visiblePending && next.visiblePending) {
    emitPendingChannel(connection, next.channel);
  }
  if (current?.visiblePending && !next.visiblePending) {
    emitPendingChannelRemoved(connection, next.channel);
  }
  return next;
};

export const clearChannelSessions = (connection: IrcChannelStateContext) => {
  for (const session of connection.channels.sessions.values()) {
    finishChannelJoinAction(session, 'cancelled');
    hidePendingChannel(connection, session);
  }
  connection.channels.sessions.clear();
  connection.channels.users.clear();
};

export const discardPendingChannelReplyContexts = (
  connection: IrcChannelStateContext,
  channel: string,
  predicate?: (context: Extract<PendingReplyContext, { kind: 'channel' }>) => boolean
) => connection.replyTracker.discardPendingChannelReplyContexts(channel, predicate);

const resolveTrackedChannelKey = (connection: IrcChannelStateContext, channel: string, createIfMissing = true) =>
  findIrcCaseMatch(connection.channels.sessions.keys(), channel, connection.lifecycle.serverSupport.rules.caseMapping)
  ?? findIrcCaseMatch(connection.channels.users.keys(), channel, connection.lifecycle.serverSupport.rules.caseMapping)
  ?? (createIfMissing ? channel : null);

const hidePendingChannel = (connection: IrcChannelStateContext, session: ChannelSessionState) => {
  if (session.visiblePending) {
    emitPendingChannelRemoved(connection, session.channel);
  }
};

const finishChannelJoinAction = (session: ChannelSessionState, outcome: 'confirmed' | 'cancelled') => {
  if (!session.joinAction) {
    return;
  }
  session.joinAction.finish(outcome);
  session.joinAction = null;
};

const startChannelJoinAction = (connection: IrcChannelStateContext, channel: string) => {
  return connection.replyTracker.actions.start(
    connection.channels.joinTimeoutMs > 0 ? Date.now() + connection.channels.joinTimeoutMs : Infinity,
    () => handleChannelJoinTimeout(connection, channel),
  );
};

const handleChannelJoinTimeout = (connection: IrcChannelStateContext, channel: string) => {
  const session = getChannelSession(connection, channel);
  if (!session || session.phase !== 'joining') {
    return;
  }
  const sourceTarget = session.sourceTarget;
  session.joinAction = null;
  if (session.previouslyJoined) {
    setChannelSession(connection, channel, 'joined', { sourceTarget });
  } else {
    removeChannelSession(connection, channel);
  }
  emitStatus(connection, `Timed out joining ${channel}`, 'error', sourceTarget);
};
