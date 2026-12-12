export const flushEditsChannel = 'pulsete:flush-edits';
export const editsFlushedChannel = 'pulsete:edits-flushed';

export type DesktopEdits = {
  onFlush: (flush: () => Promise<boolean>) => () => void;
};
