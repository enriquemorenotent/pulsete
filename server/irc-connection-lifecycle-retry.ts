import type { IrcLifecycleContext } from './irc-contexts.js';
import { probeIrcHeartbeat } from './irc-connection-heartbeat.js';
import { emitStatus } from './irc-emit.js';

const retryDelaysMs = [3_000, 6_000, 12_000, 24_000, 48_000, 60_000];

export const setConnectDeadlineTimer = (connection: IrcLifecycleContext, timer: ReturnType<typeof setTimeout>) => {
  clearConnectDeadlineTimer(connection);
  connection.lifecycle.connectDeadlineTimer = timer;
};

export const clearReconnectTimer = (connection: IrcLifecycleContext) => {
  connection.lifecycle.reconnectAt = undefined;
  const reconnectTimer = connection.lifecycle.reconnectTimer;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    connection.lifecycle.reconnectTimer = null;
  }
};

export const clearConnectDeadlineTimer = (connection: IrcLifecycleContext) => {
  const deadlineTimer = connection.lifecycle.connectDeadlineTimer;
  if (deadlineTimer) {
    clearTimeout(deadlineTimer);
    connection.lifecycle.connectDeadlineTimer = null;
  }
};

export const scheduleReconnect = (connection: IrcLifecycleContext) => {
  const lifecycle = connection.lifecycle;
  if (lifecycle.manualDisconnect || lifecycle.reconnectBlocked || lifecycle.socket || lifecycle.reconnectTimer) {
    return;
  }
  const delay = retryDelaysMs[Math.min(lifecycle.reconnectAttempts, retryDelaysMs.length - 1)];
  lifecycle.reconnectAttempts++;
  lifecycle.reconnectAt = Date.now() + delay;
  const timer = setTimeout(() => {
    if (lifecycle.reconnectTimer === timer) retryPendingConnection(connection);
  }, delay);
  timer.unref?.();
  lifecycle.reconnectTimer = timer;
};

const retryPendingConnection = (connection: IrcLifecycleContext) => {
  const { lifecycle } = connection;
  clearReconnectTimer(connection);
  if (lifecycle.manualDisconnect || lifecycle.reconnectBlocked || lifecycle.socket) return;
  if (lifecycle.reconnectAttempts === 1) emitStatus(connection, 'Reconnecting automatically', 'notice');
  connection.connect(false);
};

export const networkAvailable = (connection: IrcLifecycleContext) => {
  const { lifecycle } = connection;
  if (lifecycle.manualDisconnect) return;
  if (lifecycle.reconnectTimer) retryPendingConnection(connection);
  else if (lifecycle.connected) probeIrcHeartbeat(connection);
};
