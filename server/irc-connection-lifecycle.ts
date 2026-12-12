import { connectSocket } from './irc-connect.js';
import { IrcHistorySession } from './irc-history-session.js';
import { createLoginSaslState, resolveDeferredNickservAutoJoinTarget } from './irc-auth.js';
import {
  clearConnectDeadlineTimer,
  scheduleReconnect,
} from './irc-connection-lifecycle-retry.js';
import {
  applyOfflineTransition,
  applyOpenedSocketTransition,
  applyRegisteredTransition,
  formatConnectionFailure,
  prepareConnectAttempt,
} from './irc-connection-lifecycle-transitions.js';
import { startIrcHeartbeat } from './irc-connection-heartbeat.js';
import { resetRuntimeSessionState } from './irc-connection-lifecycle-state.js';
import type { IrcConnectContext, IrcLifecycleContext } from './irc-contexts.js';
import { emitState, emitStatus } from './irc-emit.js';
import { discardPendingNickReplyContexts } from './irc-reply-state.js';

export {
  clearConnectDeadlineTimer,
  clearReconnectTimer,
  networkAvailable,
  setConnectDeadlineTimer,
} from './irc-connection-lifecycle-retry.js';
export {
  applyNickFallback,
  clearPendingNick,
  confirmNick,
  updateProfile,
} from './irc-connection-lifecycle-profile.js';

export const openSocket = (
  connection: IrcLifecycleContext,
  socket: NonNullable<IrcLifecycleContext['lifecycle']['socket']>
) => {
  if (connection.lifecycle.socket === socket) {
    return;
  }
  applyOpenedSocketTransition(connection, socket);
  emitState(connection);
};

export const beginLogin = (connection: IrcLifecycleContext) => {
  connection.lifecycle.serverSupport.reset();
  connection.lifecycle.lastFailureMessage = null;
  connection.lifecycle.sasl = createLoginSaslState(connection.profile);
  connection.lifecycle.pendingNickservAutoJoinTarget = resolveDeferredNickservAutoJoinTarget(
    connection.profile,
    connection.listReconnectChannels(),
  );
};

const reportFailure = (connection: IrcLifecycleContext, message: string) => {
  if (connection.lifecycle.reportedFailure === message) return;
  connection.lifecycle.reportedFailure = message;
  emitStatus(connection, message, 'error');
};

export const markConnectionFailure = (connection: IrcLifecycleContext, detail: string) => {
  const message = formatConnectionFailure(connection, detail);
  connection.lifecycle.lastFailureMessage = message;
  reportFailure(connection, message);
};

export const handleSocketClosed = (
  connection: IrcLifecycleContext,
  socket: NonNullable<IrcLifecycleContext['lifecycle']['socket']>
) => {
  const lifecycle = connection.lifecycle;
  if (lifecycle.socket !== socket) {
    return;
  }
  const wasConnected = lifecycle.connected;
  const failureMessage = lifecycle.lastFailureMessage;
  applyOfflineTransition(connection, {
    manualDisconnect: lifecycle.manualDisconnect,
    reconnectAttempts: lifecycle.reconnectAttempts,
  });
  scheduleReconnect(connection);
  emitState(connection);
  if (lifecycle.manualDisconnect) return;
  if (wasConnected) {
    emitStatus(connection, 'Disconnected from server');
  } else if (!failureMessage) {
    reportFailure(connection, formatConnectionFailure(connection, 'Connection closed'));
  }
};

export const markRegistered = (connection: IrcLifecycleContext, serverName: string | null, nick: string | null) => {
  applyRegisteredTransition(connection, serverName, nick);
  if (connection.handlers.history && !connection.history.session) {
    connection.history.session = new IrcHistorySession(connection, connection.handlers.history);
  }
  startIrcHeartbeat(connection);
  discardPendingNickReplyContexts(connection);
  emitState(connection);
};

export const connect = (connection: IrcConnectContext, resetBackoff = true) => {
  if (connection.lifecycle.socket) return;
  prepareConnectAttempt(connection, resetBackoff);
  connectSocket(connection);
};

export const disconnect = (connection: IrcLifecycleContext, raw = 'QUIT :Client disconnecting') => {
  const lifecycle = connection.lifecycle;
  const socket = lifecycle.socket;
  const wasConnected = lifecycle.connected;
  const wasActive = wasConnected || socket !== null || lifecycle.serverName !== null || !!lifecycle.reconnectTimer;
  lifecycle.manualDisconnect = true;
  if (socket && wasConnected) connection.sendRaw(raw);
  applyOfflineTransition(connection, {
    manualDisconnect: true,
    reconnectAttempts: 0,
  });
  if (wasConnected) socket?.end();
  else socket?.destroy();
  if (wasActive) {
    emitState(connection);
  }
};

export const dispose = (connection: IrcLifecycleContext) => {
  const socket = connection.lifecycle.socket;
  applyOfflineTransition(connection, {
    manualDisconnect: true,
    reconnectAttempts: 0,
  });
  socket?.destroy();
};

export const resetTransientState = (connection: IrcLifecycleContext) => {
  clearConnectDeadlineTimer(connection);
  resetRuntimeSessionState(connection);
  connection.lifecycle.serverSupport.reset();
};
