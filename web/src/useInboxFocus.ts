import { useLayoutEffect, useRef, type FocusEvent } from 'react';
import type { InboxPage } from '../../shared/protocol-inbox.js';

type RowFocus = {
  button: HTMLButtonElement;
  row: Element;
  next: Element | null;
  previous: Element | null;
};

// Keep the same action within reach as the live list changes. Prefer the
// actual neighbor over a numeric index, since new arrivals can shift rows.
export function useInboxFocus(open: boolean, page: InboxPage | undefined | null) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const focused = useRef<RowFocus | null>(null);
  const onFocusCapture = (event: FocusEvent<HTMLDivElement>) => {
    const button = event.target;
    if (button === event.currentTarget) return;
    const row = button.closest('li');
    focused.current = row && button instanceof HTMLButtonElement && button.dataset.inboxAction
      ? { button, row, next: row.nextElementSibling, previous: row.previousElementSibling }
      : null;
  };

  useLayoutEffect(() => {
    const current = focused.current;
    if (!open) {
      focused.current = null;
      return;
    }
    if (!current || page === undefined) return;
    const { button, row, next, previous } = current;
    if (button.isConnected) {
      current.next = row.nextElementSibling;
      current.previous = row.previousElementSibling;
      return;
    }
    focused.current = null;
    const dialog = dialogRef.current;
    if (!dialog || (document.activeElement !== document.body && document.activeElement !== dialog)) return;
    const selector = `[data-inbox-action="${button.dataset.inboxAction}"]`;
    const neighbors = [next, previous].filter(node => node?.isConnected);
    const target = neighbors.map(node => node?.querySelector<HTMLButtonElement>(selector)).find(Boolean)
      ?? (row.isConnected ? row.querySelector<HTMLButtonElement>('button') : null)
      ?? neighbors[0]?.querySelector<HTMLButtonElement>('button')
      ?? dialog.querySelector<HTMLButtonElement>(selector)
      ?? dialog.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [open, page]);

  return { dialogRef, onFocusCapture };
}
