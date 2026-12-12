import type { IrcConnectionData, IrcConnectionMethods } from './irc-types.js';

type IrcConnectionPick<
  TData extends keyof IrcConnectionData = never,
  TMethods extends keyof IrcConnectionMethods = never,
> = Pick<IrcConnectionData, TData> & Pick<IrcConnectionMethods, TMethods>;

export type IrcEventContext = IrcConnectionPick<'handlers' | 'profile'>;

export type IrcStateContext = IrcEventContext & IrcConnectionPick<'lifecycle'>;

export type IrcReplyStateContext = IrcConnectionPick<'channelList' | 'replyTracker', 'clearDrainingChannelList'>;

export type IrcChannelListContext = IrcEventContext & IrcConnectionPick<
  'channelList' | 'lifecycle' | 'replyTracker',
  'prunePendingReplyContexts' | 'sendRaw'
>;

export type IrcChannelStateContext = IrcEventContext & IrcConnectionPick<
  'channels' | 'replyTracker' | 'lifecycle' | 'history',
  'prunePendingReplyContexts'
>;

export type IrcChannelEventContext = IrcEventContext & IrcConnectionPick<
  'friendPresence' | 'history' | 'lifecycle' | 'replyTracker',
  | 'confirmNick'
  | 'discardPendingChannelReplyContexts'
  | 'forgetReconnectChannel'
  | 'getChannelSession'
  | 'getTrackedChannelUserEntries'
  | 'getTrackedChannelUsers'
  | 'handleSelfChannelDeparture'
  | 'join'
  | 'listReconnectChannels'
  | 'rememberReconnectChannel'
  | 'removeChannelSession'
  | 'resolveTrackedChannel'
  | 'setChannelSession'
  | 'setTrackedChannelUsers'
  | 'sendRaw'
  | 'updateChannelUsers'
>;

export type IrcFriendPresenceContext = IrcEventContext & IrcConnectionPick<
  'friendPresence' | 'lifecycle',
  'queueReplyContext' | 'sendRaw'
>;

export type IrcRawIoContext = IrcEventContext & IrcConnectionPick<'lifecycle'>;

export type IrcClientIoContext = IrcRawIoContext & IrcConnectionPick<
  never,
  | 'getChannelListRequestFailureMessage'
  | 'isChannelListPending'
  | 'join'
  | 'part'
  | 'prunePendingReplyContexts'
  | 'queueReplyContext'
  | 'startChannelList'
>;

export type IrcMessageEventContext = IrcEventContext & IrcConnectionPick<
  'history' | 'lifecycle' | 'replyTracker',
  'consumeReplyContext' | 'consumeReplyTarget' | 'join' | 'listReconnectChannels' | 'resolveTrackedChannel'
>;

export type IrcLifecycleContext = IrcEventContext & IrcConnectionPick<
  'channelList' | 'channels' | 'friendPresence' | 'history' | 'lifecycle' | 'replyTracker',
  | 'clearDrainingChannelList'
  | 'connect'
  | 'listReconnectChannels'
  | 'prunePendingReplyContexts'
  | 'queueReplyContext'
  | 'sendRaw'
>;

export type IrcConnectContext = IrcLifecycleContext & IrcConnectionPick<
  never,
  | 'beginLogin'
  | 'clearReconnectTimer'
  | 'consume'
  | 'handleSocketClosed'
  | 'markConnectionFailure'
  | 'openSocket'
  | 'setConnectDeadlineTimer'
  | 'setNick'
>;

export type IrcRegistrationContext = IrcEventContext & IrcConnectionPick<
  'lifecycle' | 'profile' | 'replyTracker' | 'friendPresence',
  | 'applyNickFallback'
  | 'clearPendingNick'
  | 'consumeReplyContext'
  | 'join'
  | 'listReconnectChannels'
  | 'markRegistered'
  | 'refreshFriendPresence'
  | 'setFriendPresenceMonitorSupport'
  | 'sendRaw'
>;
