import { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, ChevronLeft, ChevronRight, Highlighter, Inbox as InboxIcon, MessageSquare, Pin, SlidersHorizontal, X } from 'lucide-react';
import { inboxTabs, type InboxTab, type InboxItem } from '../../shared/protocol-inbox.js';
import { inboxKeywordPattern } from '../../shared/inbox-keywords.js';
import { Button } from '@/components/ui/button.js';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs.js';
import { useAppSelector, useAppStore } from './app-store.js';
import { InboxKeywords } from './InboxKeywords.js';
import { InboxRow } from './InboxRow.js';
import { InboxRecoveryStatus } from './InboxRecoveryStatus.js';
import type { AppActions } from './useAppActions.js';
import { useInbox } from './useInbox.js';
import { useInboxFocus } from './useInboxFocus.js';

const filters = {
  unread: { name: 'Unread', icon: InboxIcon, empty: 'No unread messages', hint: 'New private messages, mentions and keyword matches appear here. Find your pins in Saved.' },
  direct: { name: 'Private', icon: MessageSquare, empty: 'No unread private messages', hint: 'New private messages from any network appear here.' },
  mentions: { name: 'Mentions', icon: AtSign, empty: 'No unread mentions', hint: 'Channel messages that mention one of your nicknames appear here.' },
  keywords: { name: 'Keywords', icon: Highlighter, empty: 'No unread keyword matches', hint: 'Add words or phrases to find them in unread messages.' },
  saved: { name: 'Saved', icon: Pin, empty: 'No saved messages', hint: 'Pin a message in a private chat or channel to keep it here after reading.' },
};

export function Inbox({ open, onOpenChange, actions, onOpenArchive }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: Pick<AppActions, 'openInboxMessage' | 'setMessagePinned' | 'markMessageRead' | 'updatePreferences'>;
  onOpenArchive: (item: InboxItem) => void;
}) {
  const store = useAppStore();
  const keywords = useAppSelector(state => state.domain.preferences.inboxKeywords);
  const pattern = useMemo(() => open ? inboxKeywordPattern(keywords) : null, [keywords, open]);
  const { unreadCount, counts, filter, setFilter, page, retry, pageNumber, previous, next } = useInbox(open);
  const focus = useInboxFocus(open, page);
  const [managing, setManaging] = useState(false);
  const [error, setError] = useState('');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const jump = useRef<AbortController | null>(null);
  const active = filters[filter];
  const EmptyIcon = active.icon;
  useEffect(() => () => jump.current?.abort(), []);

  const cancelJump = () => {
    jump.current?.abort();
    jump.current = null;
    setOpeningId(null);
    setError('');
  };
  const changeOpen = (value: boolean) => {
    cancelJump();
    setManaging(false);
    onOpenChange(value);
  };
  const openMessage = async (item: InboxItem) => {
    cancelJump();
    const { message } = item;
    const available = store.getState().domain.buffers.some(buffer =>
      buffer.id === message.bufferId && buffer.networkId === message.networkId);
    if (!available) {
      changeOpen(false);
      onOpenArchive(item);
      return;
    }
    const controller = new AbortController();
    jump.current = controller;
    setOpeningId(message.id);
    const opened = await actions.openInboxMessage(message, controller.signal);
    if (controller.signal.aborted) return;
    if (opened) changeOpen(false);
    else {
      setOpeningId(null);
      setError('Could not open this message. Refresh the inbox and try again.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" className="h-10" aria-label="Inbox"
          aria-description={unreadCount != null ? `${unreadCount} unread` : undefined}
          title={unreadCount ? `Inbox · ${unreadCount} unread` : 'Inbox'}>
          <InboxIcon aria-hidden />Inbox
          {unreadCount ? (
            <span className="min-w-5 rounded-full bg-primary px-1.5 text-center text-[11px] font-semibold tabular-nums leading-5 text-primary-foreground">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          ) : null}
        </Button>
      </DialogTrigger>
      <DialogContent ref={focus.dialogRef} onFocusCapture={focus.onFocusCapture}
        className="flex h-[min(42rem,calc(100dvh-4rem))] w-[46rem] flex-col gap-0 overflow-hidden p-0 xl:p-0"
        onOpenAutoFocus={event => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
        }}>
        <div className="flex shrink-0 items-center gap-3 px-6 pb-3 pt-5">
          <div className="mr-auto">
            <DialogTitle>Inbox</DialogTitle>
            <DialogDescription className="mt-0.5 text-xs">
              {unreadCount != null && `${unreadCount} unread · `}All networks
            </DialogDescription>
          </div>
          <Button type="button" variant={managing ? 'secondary' : 'outline'} size="sm"
            aria-expanded={managing} onClick={() => setManaging(value => !value)}>
            <SlidersHorizontal aria-hidden className="size-3.5" />Manage keywords
          </Button>
          <DialogClose asChild><Button type="button" variant="ghost" size="icon" aria-label="Close inbox"><X /></Button></DialogClose>
        </div>

        <Tabs value={filter} onValueChange={value => { cancelJump(); setFilter(value as InboxTab); }}
          className="flex min-h-0 flex-1 flex-col">
          <TabsList aria-label="Inbox filters" className="flex shrink-0 justify-start gap-1 rounded-none border-x-0 border-t-0 bg-transparent px-4 py-0">
            {inboxTabs.map(value => {
              const { icon: Icon, name } = filters[value];
              const count = value === 'unread' ? unreadCount : counts?.[value];
              const description = count != null ? `${count} ${value === 'saved' ? 'saved' : 'unread'}` : undefined;
              return (
                <TabsTrigger key={value} value={value} aria-description={description} title={description}
                  className="min-w-0 gap-1.5 rounded-none border-b-2 border-transparent px-2.5 py-3 focus-visible:ring-inset hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary">
                  <Icon aria-hidden className="size-3.5" />{name}
                  <span aria-hidden className="min-w-5 rounded-full bg-white/[0.065] px-1 text-[11px] tabular-nums leading-[18px]">
                    {count == null ? '–' : count > 999 ? '999+' : count}
                  </span>
                </TabsTrigger>
              );
            })}
          </TabsList>
          {filter !== 'saved' && <InboxRecoveryStatus />}
          {managing && <InboxKeywords keywords={keywords} updatePreferences={actions.updatePreferences} />}
          {error && (
            <div role="alert" className="flex items-center justify-between gap-3 border-b border-border bg-rose-400/5 px-6 py-2 text-xs text-rose-200">
              {error}
              <Button variant="ghost" size="sm" onClick={() => { cancelJump(); retry(); }}>Refresh</Button>
            </div>
          )}
          <TabsContent value={filter} className="m-0 flex min-h-0 flex-1 flex-col focus-visible:ring-inset">
            {page === undefined ? (
              <div role="status" className="m-auto text-sm text-muted-foreground">Loading inbox…</div>
            ) : page === null ? (
              <div role="alert" className="m-auto space-y-3 text-center text-sm">
                <p>Could not load the inbox.</p><Button variant="outline" onClick={retry}>Retry</Button>
              </div>
            ) : page.items.length ? (
              <ul key={`${filter}-${pageNumber}`} aria-label="Messages" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {page.items.map(item => (
                  <InboxRow key={item.message.id} item={item} pattern={pattern} actions={actions} opening={openingId === item.message.id}
                    onOpen={() => void openMessage(item)} onError={setError} />
                ))}
              </ul>
            ) : (
              <div className="m-auto max-w-sm space-y-2 px-4 text-center">
                <EmptyIcon aria-hidden className="mx-auto mb-4 size-8 text-muted-foreground/60" />
                <h3 className="text-sm font-semibold">{active.empty}</h3>
                <p className="text-[13px] leading-5 text-muted-foreground">{active.hint}</p>
                {filter === 'keywords' && !managing && (
                  <Button size="sm" variant="outline" onClick={() => setManaging(true)}>Edit keywords</Button>
                )}
              </div>
            )}
          </TabsContent>
          {(pageNumber > 1 || page?.next) && (
            <div className="flex shrink-0 items-center justify-between border-t border-border px-4 py-2">
              <Button size="sm" variant="ghost" disabled={pageNumber === 1} onClick={() => { cancelJump(); previous(); }}><ChevronLeft />Newer</Button>
              <span className="text-xs tabular-nums text-muted-foreground">Page {pageNumber}</span>
              <Button size="sm" variant="ghost" disabled={!page?.next} onClick={() => { cancelJump(); next(); }}>Older<ChevronRight /></Button>
            </div>
          )}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
