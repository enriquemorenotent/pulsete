import type { BufferState, ChatMessage } from '../../../shared/protocol-chat.js';
import { getVisibleIrcText } from '../../../shared/irc-format.js';
import type { NotificationOwner } from './notification-owner.js';

declare global {
  interface Window { focusPulseteWindow?: () => void }
}

export const focusNotificationWindow = () => {
  if (typeof window === 'undefined') return;
  if (window.focusPulseteWindow) window.focusPulseteWindow();
  else window.focus();
};

export type ContactSystemNotificationHandle = {
  close: () => void;
  onclick: ((event: Event) => void) | null;
  onclose: ((event: Event) => void) | null;
};

export type ContactSystemNotificationConstructor = new (
  title: string,
  options?: NotificationOptions,
) => ContactSystemNotificationHandle;

type NotificationMessage = Pick<ChatMessage, 'body' | 'nick'>;
const channelPreviewLimit = 120;

type ContactSystemNotificationInput = {
  avatarIconUrl?: string | null;
  buffer: BufferState;
  focusWindow?: () => void;
  iconsEnabled?: boolean;
  latestMessage?: NotificationMessage | null;
  messageCount?: number;
  silent?: boolean;
  networkName: string;
  notificationConstructor?: ContactSystemNotificationConstructor;
  onRelease?: (notification: ContactSystemNotificationHandle) => void;
  onSelectBuffer: (buffer: BufferState) => void;
};

type ContactSystemNotificationDispatchInput = {
  arrivalCount?: number;
  avatarIconUrl?: string | null;
  buffer: BufferState;
  iconsEnabled?: boolean;
  latestMessage?: NotificationMessage | null;
  networkNamesById: ReadonlyMap<string, string>;
  notificationOwner: NotificationOwner<string, ContactSystemNotificationHandle>;
  notificationConstructor?: ContactSystemNotificationConstructor;
  onSelectBuffer: (buffer: BufferState) => void;
};

export const clearContactSystemNotificationHandlers = (
  notification: ContactSystemNotificationHandle,
) => {
  notification.onclick = null;
  notification.onclose = null;
};

export const closeContactSystemNotification = (
  notification: ContactSystemNotificationHandle,
) => {
  clearContactSystemNotificationHandlers(notification);
  try {
    notification.close();
  } catch {
    // Handlers are already cleared; a close failure should not retain the callback closure.
  }
};

export const createContactSystemNotification = (
  input: ContactSystemNotificationInput,
) => {
  const NotificationClass =
    input.notificationConstructor ?? resolveNotificationConstructor();
  if (!NotificationClass) {
    return null;
  }
  const icon = input.iconsEnabled === false
    ? null
    : input.avatarIconUrl ?? null;
  const count = input.messageCount ?? 1;
  const title = count > 1 ? `${input.buffer.target} · ${count} messages` : input.buffer.target;
  const notification = new NotificationClass(title, {
    body: resolveContactSystemNotificationBody(
      input.buffer,
      input.networkName,
      input.latestMessage,
    ),
    ...(icon ? { icon } : {}),
    ...(input.silent ? { silent: true } : {}),
    tag: resolveContactSystemNotificationTag(input.buffer),
  });
  let released = false;
  const cleanup = () => {
    if (released) {
      return;
    }
    released = true;
    clearContactSystemNotificationHandlers(notification);
    input.onRelease?.(notification);
  };
  notification.onclick = () => {
    try {
      input.onSelectBuffer(input.buffer);
      (input.focusWindow ?? focusNotificationWindow)();
    } finally {
      cleanup();
      notification.close();
    }
  };
  notification.onclose = cleanup;
  return notification;
};

export const showContactSystemNotification = (
  input: ContactSystemNotificationDispatchInput,
) => {
  try {
    const networkName =
      input.networkNamesById.get(input.buffer.networkId) ?? input.buffer.networkId;
    const previousCount = input.notificationOwner.count(input.buffer.id);
    const messageCount = previousCount + (input.arrivalCount ?? 1);
    const notification = createContactSystemNotification({
      avatarIconUrl: input.avatarIconUrl,
      buffer: input.buffer,
      iconsEnabled: input.iconsEnabled,
      latestMessage: input.latestMessage,
      messageCount,
      silent: previousCount > 0,
      networkName,
      notificationConstructor: input.notificationConstructor,
      onRelease: (releasedNotification) => {
        input.notificationOwner.release(input.buffer.id, releasedNotification);
      },
      onSelectBuffer: input.onSelectBuffer,
    });
    if (notification) {
      input.notificationOwner.track(input.buffer.id, notification, messageCount);
    }
  } catch {
    // Browser notification delivery can still fail despite granted permission.
  }
};

export const resolveNotificationConstructor = () => {
  if (typeof window === 'undefined' || typeof window.Notification === 'undefined') {
    return null;
  }
  return window.Notification;
};

const resolveContactSystemNotificationBody = (
  buffer: BufferState,
  networkName: string,
  latestMessage?: NotificationMessage | null,
) => {
  if (buffer.kind === 'channel') {
    const nick = latestMessage?.nick?.trim();
    const singleLine = latestMessage
      ? getVisibleIrcText(latestMessage.body.replace(/[\t\r\n]+/g, ' '))
        .replace(/\s+/g, ' ')
        .trim()
      : '';
    if (singleLine) {
      const characters = Array.from(singleLine);
      const preview = characters.length > channelPreviewLimit
        ? `${characters.slice(0, channelPreviewLimit).join('')}…`
        : singleLine;
      return nick ? `${nick}: ${preview}` : preview;
    }
    return nick ? `New message from ${nick}` : `New message on ${networkName}`;
  }

  const messageBody = buffer.kind === 'query' && latestMessage
    ? getVisibleIrcText(latestMessage.body).trim()
    : '';
  return messageBody || `New private message on ${networkName}`;
};

const resolveContactSystemNotificationTag = (buffer: BufferState) =>
  buffer.kind === 'channel'
    ? `pulsete-channel:${buffer.id}`
    : `pulsete-dm:${buffer.id}`;
