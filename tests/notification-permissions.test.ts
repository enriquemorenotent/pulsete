import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { BrowserWindow, Session } from 'electron';
import { focusNotificationWindowChannel } from '../shared/desktop-notifications.js';
import {
  configureNotificationPermissions,
  hasSameOrigin,
  isTrustedNotificationPermission,
} from '../desktop/notification-permissions.js';

test('only the main app frame can bring a minimized notification target forward', () => {
  const origin = 'http://127.0.0.1:18487';
  const ipc = new EventEmitter();
  const mainFrame = { url: origin };
  const calls: string[] = [];
  const window = {
    webContents: { ipc, mainFrame },
    isMinimized: () => true,
    isVisible: () => false,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
  } as unknown as BrowserWindow;
  const session = { setPermissionCheckHandler() {}, setPermissionRequestHandler() {} } as unknown as Session;
  configureNotificationPermissions(session, window, origin);
  ipc.emit(focusNotificationWindowChannel, { senderFrame: null });
  ipc.emit(focusNotificationWindowChannel, { senderFrame: { url: origin } });
  mainFrame.url = 'http://127.0.0.1:9999';
  ipc.emit(focusNotificationWindowChannel, { senderFrame: mainFrame });
  assert.deepEqual(calls, []);
  mainFrame.url = origin + '/';
  ipc.emit(focusNotificationWindowChannel, { senderFrame: mainFrame });
  assert.deepEqual(calls, ['restore', 'show', 'focus']);
});

test('desktop grants notifications only to the main Pulsete origin', () => {
  const trustedOrigin = 'http://127.0.0.1:18487';
  assert.equal(isTrustedNotificationPermission({
    isMainFrame: true,
    isMainWindow: true,
    permission: 'notifications',
    requestingUrl: `${trustedOrigin}/settings`,
    trustedOrigin,
  }), true);
  assert.equal(isTrustedNotificationPermission({
    isMainFrame: true,
    isMainWindow: false,
    permission: 'notifications',
    requestingUrl: trustedOrigin,
    trustedOrigin,
  }), false);
  assert.equal(isTrustedNotificationPermission({
    isMainFrame: true,
    isMainWindow: true,
    permission: 'media',
    requestingUrl: trustedOrigin,
    trustedOrigin,
  }), false);
  assert.equal(isTrustedNotificationPermission({
    isMainFrame: true,
    isMainWindow: true,
    permission: 'notifications',
    requestingUrl: 'http://127.0.0.1:9999',
    trustedOrigin,
  }), false);
  assert.equal(isTrustedNotificationPermission({
    isMainFrame: false,
    isMainWindow: true,
    permission: 'notifications',
    requestingUrl: trustedOrigin,
    trustedOrigin,
  }), false);
});

test('desktop origin checks reject malformed URLs and port changes', () => {
  assert.equal(hasSameOrigin('not a url', 'http://127.0.0.1:18487'), false);
  assert.equal(
    hasSameOrigin('http://127.0.0.1:18487/chat', 'http://127.0.0.1:18487'),
    true,
  );
  assert.equal(
    hasSameOrigin('http://127.0.0.1:18488', 'http://127.0.0.1:18487'),
    false,
  );
});
