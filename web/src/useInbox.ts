import { useEffect, useState } from 'react';
import { inboxPageSize, type InboxCursor, type InboxFilter, type InboxPage } from '../../shared/protocol-inbox.js';
import { useAppSelector, useAppStore, type AppStoreActionEvent } from './app-store.js';
import { api } from './client.js';
import { LatestRequest } from './latest-request.js';

const affectsInbox = ({ action, previousState }: AppStoreActionEvent) => {
  switch (action.type) {
    case 'snapshot':
    case 'remove-messages':
    case 'remove-network':
    case 'upsert-muted-nick':
    case 'remove-muted-nick':
    case 'message-pin-updated':
    case 'upsert-network':
    case 'remove-buffer':
      return true;
    case 'inbox-unread':
      return action.count !== previousState.domain.inboxUnread;
    case 'update-preferences':
      return JSON.stringify(previousState.domain.preferences.inboxKeywords)
        !== JSON.stringify(action.preferences.inboxKeywords);
    case 'upsert-buffer': {
      const buffer = action.buffer;
      if (buffer.kind === 'server') return false;
      const previous = previousState.domain.buffers.find(item => item.id === buffer.id);
      return !previous || previous.priorityUnread !== buffer.priorityUnread || previous.target !== buffer.target;
    }
    default:
      return false;
  }
};

type Location = { filter: InboxFilter; cursors: InboxCursor[] };
const firstPage: Location = { filter: 'all', cursors: [] };

export function useInbox(open: boolean) {
  const store = useAppStore();
  const [location, setLocation] = useState(firstPage);
  const count = useAppSelector(state => state.domain.inboxUnread);
  const [response, setResponse] = useState<{ location: Location; page: InboxPage | null } | null>(null);

  useEffect(() => {
    if (!open) {
      setResponse(null);
      return;
    }
    const request = new LatestRequest();
    const query = { filter: location.filter, before: location.cursors.at(-1), limit: inboxPageSize };
    // Let a slow read finish even when updates arrive continuously. One
    // trailing refresh covers all events received during that read.
    let timer: number | undefined;
    let changed = false;
    const schedule = () => {
      if (timer !== undefined || request.pending) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        changed = false;
        void load();
      }, 140);
    };
    const load = () => request.run({
      load: signal => api.loadInbox(query, signal),
      onLoaded: page => setResponse({ location, page }),
      onError: () => setResponse({ location, page: null }),
      onSettled: () => { if (changed) schedule(); },
    });
    void load();
    const unsubscribe = store.subscribeActions(event => {
      if (changed || !affectsInbox(event)) return;
      changed = true;
      schedule();
    });
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
      request.cancel();
    };
  }, [store, location, open]);

  const page = response?.location === location ? response.page : undefined;
  const retry = () => setLocation({ ...location });
  const setFilter = (filter: InboxFilter) => setLocation({ filter, cursors: [] });
  const previous = () => setLocation({ ...location, cursors: location.cursors.slice(0, -1) });
  const next = () => {
    if (page?.next) setLocation({ ...location, cursors: [...location.cursors, page.next] });
  };
  return {
    unreadCount: count ?? page?.unreadCount ?? null, filter: location.filter, setFilter, page, retry,
    pageNumber: location.cursors.length + 1, previous, next,
  };
}
