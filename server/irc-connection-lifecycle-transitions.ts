import {
  applyOfflineLifecycleState,
  resetRuntimeSessionState,
} from './irc-connection-lifecycle-state.js';
import type { IrcConnectContext, IrcLifecycleContext } from './irc-contexts.js';
import { clearConnectDeadlineTimer, clearReconnectTimer } from './irc-connection-lifecycle-retry.js';
import { clearIrcHeartbeat } from './irc-connection-heartbeat.js';

export const formatConnectionFailure = (connection: IrcLifecycleContext, detail: string) =>
  `Unable to connect to ${connection.profile.host}:${connection.profile.port} (${detail})`;

export const prepareConnectAttempt = (connection: IrcConnectContext, resetBackoff: boolean) => {
  clearReconnectTimer(connection);
  clearIrcHeartbeat(connection);
  connection.lifecycle.manualDisconnect = false;
  if (resetBackoff) {
    connection.lifecycle.reconnectAttempts = 0;
    connection.lifecycle.reportedFailure = undefined;
  }
  connection.friendPresence.enabled = true;
  connection.lifecycle.lastFailureMessage = null;
};

export const applyOpenedSocketTransition = (
  connection: IrcLifecycleContext,
  socket: NonNullable<IrcLifecycleContext['lifecycle']['socket']>
) => {
  clearReconnectTimer(connection);
  clearIrcHeartbeat(connection);
  connection.lifecycle.manualDisconnect = false;
  connection.lifecycle.reconnectBlocked = false;
  connection.lifecycle.lastFailureMessage = null;
  connection.lifecycle.socket = socket;
};

export const applyRegisteredTransition = (
  connection: IrcLifecycleContext,
  serverName: string | null,
  nick: string | null
) => {
  const lifecycle = connection.lifecycle;
  lifecycle.connected = true;
  clearConnectDeadlineTimer(connection);
  lifecycle.serverName = serverName ?? connection.profile.host;
  lifecycle.reconnectAttempts = 0;
  lifecycle.reportedFailure = undefined;
  lifecycle.reconnectBlocked = false;
  lifecycle.currentNick = nick ?? connection.profile.nick;
};

export const applyOfflineTransition = (
  connection: IrcLifecycleContext,
  options: {
    manualDisconnect: boolean;
    reconnectAttempts: number;
    clearPendingNick?: boolean;
  }
) => {
  // Invalidate callbacks before shutting down a transport that can emit close synchronously.
  connection.lifecycle.socket = null;
  connection.lifecycle.stopAccountMedia?.();
  connection.lifecycle.stopAccountMedia = undefined;
  connection.lifecycle.stopVpnTunnel?.();
  connection.lifecycle.stopVpnTunnel = undefined;
  connection.lifecycle.vpnServer = undefined;
  clearConnectDeadlineTimer(connection);
  clearReconnectTimer(connection);
  clearIrcHeartbeat(connection);
  resetRuntimeSessionState(connection);
  applyOfflineLifecycleState(connection);
  connection.lifecycle.manualDisconnect = options.manualDisconnect;
  connection.lifecycle.reconnectAttempts = options.reconnectAttempts;
  if (options.manualDisconnect || options.clearPendingNick) connection.lifecycle.reportedFailure = undefined;
  if (options.clearPendingNick) {
    connection.replyTracker.setPendingNick(null);
  }
};
