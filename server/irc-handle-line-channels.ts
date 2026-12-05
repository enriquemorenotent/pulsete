import { createChannelReplyContext } from './irc-reply-context-create.js';
import { emitChannel, emitEvent, emitMessage, emitPeerNick, emitPeerQuit, emitStatus } from './irc-emit.js';
import { markTrackedNickOffline } from './irc-friend-presence-snapshots.js';
import {
  renameChannelUser,
  updateChannelUserDetails,
  updateChannelUserAway,
  upsertChannelUser,
} from '../shared/channel-users.js';
import { normalizeAccountName, parseWhoRealname } from './irc-channel-line-details.js';
import { isSameIrcIdentifier, parseChannelUserToken, parsePrefixIdentity } from './irc-parser.js';
import { createMessage, isSelfNick } from './irc-handle-line-helpers.js';
import { requestLatestChatHistory } from './irc-history.js';
import type { IrcChannelEventContext } from './irc-contexts.js';
export {
  handleAccount,
  handleAway,
  handleChghost,
  handleSetname,
} from './irc-handle-line-user-updates.js';

export const handleJoin = (connection: IrcChannelEventContext, params: string[], prefix: string | null) => {
  const { nick, username, host } = parsePrefixIdentity(prefix);
  const name = (params[0] ?? '').replace(/^:/, '');
  if (!name) {
    return;
  }
  const account = normalizeAccountName(params[1] ?? null);
  const realname = params[2] ?? null;
  const selfJoin = isSelfNick(connection, nick);
  const pendingSession = selfJoin ? connection.getChannelSession(name) : null;
  const trackedChannel = connection.resolveTrackedChannel(name);
  if (selfJoin) {
    connection.rememberReconnectChannel(trackedChannel ?? name);
    connection.discardPendingChannelReplyContexts(name, (context) => context.operation === 'join')
      .forEach(context => context.action?.finish('confirmed'));
    if (!pendingSession) {
      connection.setChannelSession(name, 'joined', { sourceTarget: 'server' });
    }
  }
  const channel = trackedChannel ?? connection.resolveTrackedChannel(name);
  if (!channel) {
    return;
  }
  const users = connection.updateChannelUsers(channel, nick, true, {
    account,
    username,
    host,
    realname,
  });
  emitMessage(connection, createMessage(connection, {
    target: channel,
    nick,
    body: `${nick ?? 'Someone'} joined ${channel}`,
    kind: 'join',
    self: selfJoin,
  }));
  emitChannel(connection, channel, { users });
  if (selfJoin && pendingSession) {
    connection.setChannelSession(channel, 'joined', { sourceTarget: pendingSession.sourceTarget });
  }
  if (selfJoin) {
    // JOIN includes a NAMES response before later user queries.
    connection.replyTracker.queue(createChannelReplyContext('server', channel, 'names', { background: true }));
    requestLatestChatHistory(connection, channel);
  }
};

export const handlePart = (connection: IrcChannelEventContext, params: string[], nick: string | null) => {
  const channel = connection.resolveTrackedChannel(params[0] ?? '');
  if (!channel) {
    return;
  }
  const reason = params[1] ?? 'left';
  const selfPart = isSelfNick(connection, nick);
  const session = selfPart ? connection.getChannelSession(channel) : null;
  if (selfPart) {
    if (session?.phase !== 'joining') {
      connection.forgetReconnectChannel(channel);
    }
    connection.discardPendingChannelReplyContexts(channel, (context) => context.operation !== 'join')
      .forEach(context => { if (context.operation === 'part') context.action?.finish('confirmed'); });
  }
  const users = selfPart ? [] : connection.updateChannelUsers(channel, nick, false);
  if (selfPart) {
    connection.handleSelfChannelDeparture(channel);
  }
  emitMessage(connection, createMessage(connection, {
    target: channel,
    nick,
    body: `${nick ?? 'Someone'} left ${channel}${reason ? ` (${reason})` : ''}`,
    kind: 'part',
    self: selfPart,
  }));
  if (!selfPart) {
    emitChannel(connection, channel, { users });
  }
};

export const handleKick = (connection: IrcChannelEventContext, params: string[], nick: string | null) => {
  const channel = connection.resolveTrackedChannel(params[0] ?? '');
  const kickedNick = params[1] ?? '';
  if (!channel || !kickedNick || !connection.resolveTrackedChannel(channel)) {
    return;
  }
  const selfKick = isSelfNick(connection, kickedNick);
  const reason = params[2] ?? 'kicked';
  const session = selfKick ? connection.getChannelSession(channel) : null;
  if (selfKick) {
    if (session?.phase !== 'joining') {
      connection.forgetReconnectChannel(channel);
    }
    connection.discardPendingChannelReplyContexts(channel, (context) => context.operation !== 'join');
  }
  const users = selfKick ? [] : connection.updateChannelUsers(channel, kickedNick, false);
  if (selfKick) {
    connection.handleSelfChannelDeparture(channel);
  }
  emitMessage(connection, createMessage(connection, {
    target: channel,
    nick: kickedNick,
    body: `${kickedNick} was kicked from ${channel} by ${nick ?? 'Someone'}${reason ? ` (${reason})` : ''}`,
    kind: 'part',
    self: selfKick,
  }));
  if (!selfKick) {
    emitChannel(connection, channel, { users });
  }
};

export const handleQuit = (connection: IrcChannelEventContext, params: string[], nick: string | null) => {
  const reason = params[0] ?? 'quit';
  if (!nick) {
    return;
  }
  const self = isSelfNick(connection, nick);
  const trackedNick = !self && markTrackedNickOffline(connection, nick);
  let sharedTrackedChannel = false;
  for (const [channel, users] of connection.getTrackedChannelUserEntries()) {
    const nextUsers = connection.updateChannelUsers(channel, nick, false);
    if (nextUsers.length !== users.length) {
      sharedTrackedChannel = true;
      emitMessage(connection, createMessage(connection, {
        target: channel,
        nick,
        body: `${nick} quit (${reason})`,
        kind: 'quit',
        self,
      }));
      emitChannel(connection, channel, { users: nextUsers });
    }
  }
  if (sharedTrackedChannel) {
    emitPeerQuit(connection, { nick, reason, self });
  } else if (trackedNick) {
    emitEvent(connection, { type: 'friend-nick-offline', networkId: connection.profile.id, nick });
  }
};

export const handleNick = (connection: IrcChannelEventContext, params: string[], nick: string | null) => {
  const newNick = params[0] ?? '';
  if (!newNick) {
    return;
  }
  const selfNick = isSelfNick(connection, nick);
  const previousNick = selfNick ? connection.lifecycle.currentNick : nick;
  for (const [channel, users] of connection.getTrackedChannelUserEntries()) {
    if (!previousNick) {
      continue;
    }
    const nextUsers = renameChannelUser(users, previousNick, newNick, connection.lifecycle.serverSupport.rules);
    if (nextUsers.length !== users.length || nextUsers.some((user, index) => user !== users[index])) {
      connection.setTrackedChannelUsers(channel, nextUsers);
      emitChannel(connection, channel, { users: nextUsers });
    }
  }
  if (selfNick) {
    connection.confirmNick(newNick);
  }
  if (previousNick) {
    emitPeerNick(connection, { oldNick: previousNick, newNick, self: selfNick });
  }
};

export const handleTopic = (connection: IrcChannelEventContext, params: string[], nick: string | null) => {
  const channel = connection.resolveTrackedChannel(params[0] ?? '');
  const topic = params[1] ?? '';
  if (!channel) {
    return;
  }
  if (isSelfNick(connection, nick)) {
    connection.discardPendingChannelReplyContexts(
      channel,
      (context) => context.operation === 'topic-set' && context.requestedTopic === topic
    ).forEach(context => context.action?.finish('confirmed'));
  }
  emitChannel(connection, channel, { topic });
  emitStatus(connection, `${nick ?? 'Someone'} changed the topic for ${channel}`, 'system', channel, true);
};

export const handleTopicNumeric = (connection: IrcChannelEventContext, params: string[]) => {
  const channel = connection.resolveTrackedChannel(params[1] ?? '');
  if (channel) {
    emitChannel(connection, channel, { topic: params[2] ?? '' });
  }
};

export const handleNamesNumeric = (connection: IrcChannelEventContext, params: string[]) => {
  const channel = connection.resolveTrackedChannel(params[2] ?? '');
  if (!channel) {
    return;
  }
  let knownUsers = connection.getTrackedChannelUsers(channel);
  for (const name of (params[3] ?? '').split(' ')) {
    const user = parseChannelUserToken(name, connection.lifecycle.serverSupport.rules);
    if (user) {
      const existing = knownUsers.find((candidate) => isSameIrcIdentifier(candidate.nick, user.nick, connection.lifecycle.serverSupport.rules.caseMapping));
      knownUsers = upsertChannelUser(knownUsers, existing ? {
        ...user,
        away: existing.away,
        account: user.account ?? existing.account ?? null,
        username: user.username ?? existing.username ?? null,
        host: user.host ?? existing.host ?? null,
        realname: user.realname ?? existing.realname ?? null,
      } : user, connection.lifecycle.serverSupport.rules);
    }
  }
  connection.setTrackedChannelUsers(channel, knownUsers);
  emitChannel(connection, channel, { users: knownUsers });
};

export const handleWhoNumeric = (connection: IrcChannelEventContext, params: string[]) => {
  const channel = connection.resolveTrackedChannel(params[1] ?? '');
  const username = params[2]?.trim() || null;
  const host = params[3]?.trim() || null;
  const nick = params[5] ?? '';
  const flags = params[6] ?? '';
  if (!channel || !nick || !flags) {
    return;
  }
  const currentUsers = connection.getTrackedChannelUsers(channel);
  const awayUsers = updateChannelUserAway(currentUsers, nick, flags.includes('G'), connection.lifecycle.serverSupport.rules);
  const users = updateChannelUserDetails(awayUsers, nick, {
    username,
    host,
    realname: parseWhoRealname(params[7] ?? null),
  }, connection.lifecycle.serverSupport.rules);
  if (users === currentUsers) {
    return;
  }
  connection.setTrackedChannelUsers(channel, users);
  emitChannel(connection, channel, { users });
};
