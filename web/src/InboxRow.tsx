import { useState, type ReactNode } from 'react';
import { AtSign, Check, Highlighter, LoaderCircle, MessageSquare, Pin } from 'lucide-react';
import { inboxMessageText } from '../../shared/inbox-keywords.js';
import type { InboxItem } from '../../shared/protocol-inbox.js';
import { cn } from '@/lib/utils.js';
import { Button } from '@/components/ui/button.js';
import { isPinnableChatMessage } from './ChatMessagePinButton.js';
import { formatDayDividerLabel, formatMessageTime, formatMessageTimestampDateTime, formatMessageTimestampTitle } from './chat-pane-message-utils.js';
import type { AppActions } from './useAppActions.js';

const reasons = {
  direct: { icon: MessageSquare, label: 'Private message', style: 'bg-teal-400/10 text-teal-300' },
  mention: { icon: AtSign, label: 'Mention', style: 'bg-sky-400/10 text-sky-300' },
  keyword: { icon: Highlighter, label: 'Keyword', style: 'bg-amber-400/10 text-amber-300' },
  saved: { icon: Pin, label: 'Saved', style: 'bg-white/5 text-muted-foreground' },
};

export function InboxRow({ item, actions, opening, onOpen, onError, pattern }: {
  item: InboxItem;
  pattern: RegExp | null;
  actions: Pick<AppActions, 'setMessagePinned' | 'markMessageRead'>;
  opening: boolean;
  onOpen: () => void;
  onError: (message: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const { message, keyword } = item;
  const pinned = message.pinnedAt != null;
  const pinLabel = pinned ? 'Unpin message' : 'Pin for later';
  const unread = item.direct || item.mention || Boolean(keyword);
  const speaker = message.self ? 'You' : message.speakerNick ?? message.nick ?? message.target;
  const target = item.conversation === 'query' && speaker === message.target ? 'Private' : message.target;
  const day = formatDayDividerLabel(message.ts);
  const reason = item.direct ? reasons.direct : item.mention ? reasons.mention : keyword ? reasons.keyword : reasons.saved;
  const Icon = reason.icon;
  const mutate = async (action: 'read' | 'pin') => {
    if (pending) return;
    setPending(true);
    onError('');
    try {
      const success = action === 'read'
        ? await actions.markMessageRead(message.bufferId, message.id)
        : await actions.setMessagePinned(message.bufferId, message.id, !pinned);
      if (!success) onError('Could not update this message. Please try again.');
    } finally {
      setPending(false);
    }
  };

  return (
    <li className="group flex items-center gap-2 border-b border-white/[0.065] pl-5 pr-4 last:border-b-0 hover:bg-white/[0.035] focus-within:bg-white/[0.035]">
      <button type="button" data-inbox-action="open" onClick={onOpen} disabled={opening}
        className="flex min-w-0 flex-1 items-start gap-3 rounded-sm py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <span title={reason.label} className={cn('mt-0.5 grid size-9 shrink-0 place-items-center rounded-full', reason.style)}>
          {opening ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Icon aria-hidden className="size-4" />}
          <span className="sr-only">{reason.label}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="mb-1 flex min-w-0 items-center gap-2">
            <span className={cn('max-w-[35%] truncate text-sm font-semibold', !unread && 'font-medium text-foreground/80')}>{speaker}</span>
            <span className="truncate text-xs text-muted-foreground" title={`${message.target} · ${item.networkName}`}>
              {target} <span aria-hidden className="px-0.5 text-muted-foreground/60">·</span> {item.networkName}
            </span>
            <time className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground"
              dateTime={formatMessageTimestampDateTime(message.ts)} title={formatMessageTimestampTitle(message.ts)}>
              {day === 'Today' ? formatMessageTime(message.ts) : day}
            </time>
          </span>
          <span className={cn('line-clamp-2 break-words text-[13px] leading-5 text-foreground/85', message.kind === 'action' && 'italic')}>
            <Preview body={message.body} pattern={keyword ? pattern : null} />
          </span>
        </span>
      </button>
      <div className={cn('flex w-16 shrink-0 justify-end', pending && 'opacity-50')}>
        {unread && (
          <Button type="button" variant="ghost" size="icon" data-inbox-action="read" aria-label="Mark as read" title="Mark as read"
            className="text-muted-foreground/70 hover:text-primary" aria-disabled={pending} onClick={() => void mutate('read')}>
            <Check aria-hidden className="size-4" />
          </Button>
        )}
        {isPinnableChatMessage(message) && (
          <Button type="button" variant="ghost" size="icon" data-inbox-action="pin" aria-label={pinLabel} title={pinLabel}
            aria-pressed={pinned} className={pinned ? 'text-primary hover:text-primary' : 'text-muted-foreground/70'}
            aria-disabled={pending} onClick={() => void mutate('pin')}>
            <Pin aria-hidden className={cn('size-3.5', pinned && 'fill-current')} />
          </Button>
        )}
      </div>
    </li>
  );
}

function Preview({ body, pattern }: { body: string; pattern: RegExp | null }) {
  const text = inboxMessageText(body);
  if (!pattern) return text;
  const parts: ReactNode[] = [];
  let cursor = 0;
  let end = text.length;
  for (const match of text.matchAll(pattern)) {
    if (!parts.length) {
      cursor = match.index > 48 ? match.index - 32 : 0;
      if (cursor) parts.push('…');
      end = cursor + 240;
    }
    if (match.index >= end) break;
    parts.push(text.slice(cursor, match.index),
      <mark key={match.index} className="rounded-sm bg-amber-300/15 text-amber-200">{match[0]}</mark>);
    cursor = match.index + match[0].length;
  }
  return <>{parts}{text.slice(cursor, end)}{end < text.length && '…'}</>;
}
