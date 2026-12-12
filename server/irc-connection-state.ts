import { IrcServerSupport } from '../shared/irc-server-rules.js';
import type { ChannelUserState, PresenceStatus } from '../shared/protocol-chat.js';
import { createIdleSaslState, resolveDeferredNickservAutoJoinTarget } from './irc-auth.js';
import { ReplyTracker } from './irc-reply-tracker.js';
import type {
  ChannelSessionState,
  IrcChannelListState,
  IrcChannelTrackingState,
  IrcFriendPresenceState,
  IrcHistoryState,
  IrcLifecycleState,
} from './irc-state-types.js';
import type { Handlers, IrcConnectionData } from './irc-types.js';
import type { RuntimeNetworkProfile } from './storage-types.js';
import { createIrcHeartbeatState } from './irc-connection-heartbeat.js';

const defaultChannelJoinTimeoutMs = 15_000;
const defaultChannelListTimeoutMs = 60_000;
const defaultChannelListDrainGraceMs = 15_000;

export type IrcConnectionOptions = {
  channelJoinTimeoutMs?: number;
  channelListTimeoutMs?: number;
  channelListDrainGraceMs?: number;
  heartbeatIdleMs?: number;
  heartbeatTimeoutMs?: number;
};

export const createIrcConnectionState = (
  profile: RuntimeNetworkProfile,
  handlers: Handlers,
  options: IrcConnectionOptions = {}
): IrcConnectionData => {
  const lifecycle: IrcLifecycleState = {
    serverSupport: new IrcServerSupport(),
    socket: null,
    buffer: '',
    connectDeadlineTimer: null,
    heartbeat: createIrcHeartbeatState({
      idleMs: options.heartbeatIdleMs,
      timeoutMs: options.heartbeatTimeoutMs,
    }),
    manualDisconnect: false,
    reconnectBlocked: false,
    reconnectAttempts: 0,
    reconnectTimer: null,
    connected: false,
    serverName: null,
    currentNick: profile.nick,
    profileNickSyncTarget: null,
    lastFailureMessage: null,
    sasl: createIdleSaslState(),
    capabilities: {
      offered: new Set<string>(),
      negotiated: new Set<string>(),
      pendingRequest: new Set<string>(),
      values: new Map<string, string>(),
      batchLabelById: new Map<string, string>(),
      nextLabelId: 0,
    },
    accountName: null,
    pendingNickservAutoJoinTarget: resolveDeferredNickservAutoJoinTarget(profile),
  };
  const channels: IrcChannelTrackingState = {
    users: new Map<string, ChannelUserState[]>(),
    sessions: new Map<string, ChannelSessionState>(),
    reconnectChannels: new Set<string>(),
    joinTimeoutMs: options.channelJoinTimeoutMs ?? defaultChannelJoinTimeoutMs,
  };
  const friendPresence: IrcFriendPresenceState = {
    nicks: [],
    presenceByKey: new Map<string, PresenceStatus>(),
    resolvedNicks: new Set<string>(),
    snapshotByKey: new Map<string, PresenceStatus>(),
    timer: null,
    pendingIsonSnapshot: null,
    nextSnapshotId: 0,
    enabled: true,
    monitorSupported: false,
    monitorLimit: null,
    activeTransport: null,
    registeredMonitorNicks: new Map<string, string>(),
  };
  const history: IrcHistoryState = {
    batchTargetById: new Map<string, string>(),
    pendingTargets: new Set<string>(),
  };
  const channelList: IrcChannelListState = {
    session: { phase: 'idle' },
    action: null,
    timeoutMs: options.channelListTimeoutMs ?? defaultChannelListTimeoutMs,
    drainGraceMs: options.channelListDrainGraceMs ?? defaultChannelListDrainGraceMs,
  };

  return {
    profile,
    handlers,
    lifecycle,
    channels,
    history,
    friendPresence,
    channelList,
    replyTracker: new ReplyTracker(() => lifecycle.serverSupport.rules),
  };
};
