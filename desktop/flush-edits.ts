import { randomUUID } from 'node:crypto';
import { dialog, ipcMain, type BrowserWindow, type IpcMainEvent } from 'electron';
import { editsFlushedChannel, flushEditsChannel } from '../shared/desktop-edits.js';

function requestSave(window: BrowserWindow) {
  const contents = window.webContents;
  const id = randomUUID();
  return new Promise<boolean>((resolve) => {
    const finish = (saved: boolean) => {
      clearTimeout(timeout);
      ipcMain.off(editsFlushedChannel, onReply);
      resolve(saved);
    };
    const onReply = (event: IpcMainEvent, requestId: string, saved: boolean) => {
      if (requestId === id && event.sender === contents && event.senderFrame === contents.mainFrame) {
        finish(saved === true);
      }
    };
    const timeout = setTimeout(() => finish(false), 10_000);
    ipcMain.on(editsFlushedChannel, onReply);
    try { contents.send(flushEditsChannel, id); }
    catch { finish(false); }
  });
}

export async function confirmEditsSaved(window: BrowserWindow) {
  if (!window.webContents.getURL() || window.webContents.isCrashed()) return true;
  window.setEnabled(false);
  while (!window.isDestroyed()) {
    if (await requestSave(window) || window.isDestroyed()) return true;
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      message: 'Some drafts or notes could not be saved.',
      detail: 'Keep Pulsete open to check your edits, or try saving again.',
      buttons: ['Keep open', 'Retry', 'Quit without saving'],
      defaultId: 0,
      cancelId: 0,
    });
    if (response === 2) return true;
    if (response !== 1) {
      if (!window.isDestroyed()) window.setEnabled(true);
      return false;
    }
  }
  return true;
}
