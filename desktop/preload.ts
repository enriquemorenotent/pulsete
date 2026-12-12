import { contextBridge, ipcRenderer } from 'electron';
import { editsFlushedChannel, flushEditsChannel, type DesktopEdits } from '../shared/desktop-edits.js';

let flushEdits: (() => Promise<boolean>) | undefined;

contextBridge.exposeInMainWorld('pulseteEdits', {
  onFlush(flush) {
    flushEdits = flush;
    return () => {
      if (flushEdits === flush) flushEdits = undefined;
    };
  },
} satisfies DesktopEdits);

ipcRenderer.on(flushEditsChannel, async (_event, requestId: string) => {
  let saved: boolean;
  try {
    saved = flushEdits ? await flushEdits() : true;
  } catch {
    saved = false;
  }
  ipcRenderer.send(editsFlushedChannel, requestId, saved);
});
