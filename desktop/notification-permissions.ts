import type { BrowserWindow, Session, WebContents } from 'electron';
import { focusNotificationWindowChannel } from '../shared/desktop-notifications.js';

export const configureNotificationPermissions = (
  session: Session,
  mainWindow: BrowserWindow,
  trustedOrigin: string,
) => {
  // window.focus() in the renderer cannot restore a minimized Electron window.
  const contents = mainWindow.webContents;
  contents.ipc.on(focusNotificationWindowChannel, event => {
    const frame = event.senderFrame;
    if (!frame || frame !== contents.mainFrame || !hasSameOrigin(frame.url, trustedOrigin)) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  });

  const isTrusted = (
    webContents: WebContents | null,
    permission: string,
    requestingUrl: string,
    isMainFrame: boolean,
  ) => isTrustedNotificationPermission({
    isMainFrame,
    isMainWindow: webContents === mainWindow.webContents,
    permission,
    requestingUrl,
    trustedOrigin,
  });

  session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) =>
    isTrusted(
      webContents,
      permission,
      details.requestingUrl ?? requestingOrigin,
      details.isMainFrame,
    )
  );
  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(isTrusted(
      webContents,
      permission,
      details.requestingUrl,
      details.isMainFrame,
    ));
  });
};

export const isTrustedNotificationPermission = (input: {
  isMainFrame: boolean;
  isMainWindow: boolean;
  permission: string;
  requestingUrl: string;
  trustedOrigin: string;
}) => input.permission === 'notifications'
  && input.isMainFrame
  && input.isMainWindow
  && hasSameOrigin(input.requestingUrl, input.trustedOrigin);

export const hasSameOrigin = (value: string, expected: string) => {
  try {
    return new URL(value).origin === new URL(expected).origin;
  } catch {
    return false;
  }
};
