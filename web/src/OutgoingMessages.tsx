import { CircleAlert, LoaderCircle, RotateCw, X } from 'lucide-react';
import type { BufferState } from '../../shared/protocol-chat.js';
import { useAppSelector } from './app-store.js';
import { formatDayDividerLabel, formatMessageTime, formatMessageTimestampTitle } from './chat-pane-message-utils.js';
import { Button } from './components/ui/button.js';
import type { AppActions } from './useAppActions.js';

type Props = {
  buffer: BufferState;
  connected: boolean;
  canRetry: boolean;
  onResolve: AppActions['resolveOutgoing'];
  onEdit: (bufferId: string, id: string) => void;
};

export function OutgoingMessages({ buffer, connected, canRetry, onResolve, onEdit }: Props) {
  const outgoing = useAppSelector(state => state.domain.drafts.find(draft => draft.bufferId === buffer.id)?.outgoing);
  if (!outgoing?.length) return null;
  return (
    <div aria-label="Outgoing messages" role="region" aria-live="polite"
      className="max-h-44 shrink-0 divide-y divide-white/5 overflow-y-auto border-t border-border bg-[#171c25]">
      {outgoing.map(({ id, target, body, kind, state, createdAt }) => {
        const uncertain = state === 'unconfirmed';
        const day = formatDayDividerLabel(createdAt);
        const text = (target === buffer.target ? '' : `To ${target} · `) + (kind === 'action' ? '/me ' : '') + body;
        return (
          <div key={id} className="flex items-center gap-3 px-5 py-2.5">
            {uncertain
              ? <CircleAlert aria-hidden className="size-4 shrink-0 text-amber-300" />
              : <LoaderCircle aria-hidden className="size-4 shrink-0 text-sky-300 motion-safe:animate-spin" />}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                {uncertain ? (
                  <>
                    <span className="font-semibold text-amber-300">Send unconfirmed</span>
                    <time className="tabular-nums text-muted-foreground" dateTime={new Date(createdAt).toISOString()}
                      title={formatMessageTimestampTitle(createdAt)}>
                      {day !== 'Today' && day + ' '}{formatMessageTime(createdAt)}
                    </time>
                    <span className="text-muted-foreground">It may have gone through.</span>
                  </>
                ) : <span className="font-medium text-sky-300">Sending</span>}
              </div>
              <div className="line-clamp-2 whitespace-pre-wrap break-words text-sm text-foreground" title={text}>{text}</div>
            </div>
            {uncertain && (
              <div className="flex shrink-0 items-center gap-1">
                <Button variant="ghost" size="sm" disabled={!connected} onClick={() => {
                  if (onResolve(buffer.id, id, 'edit')) onEdit(buffer.id, id);
                }}>Edit</Button>
                <Button variant="outline" size="sm" disabled={!connected || !canRetry}
                  onClick={() => onResolve(buffer.id, id, 'retry')}>
                  <RotateCw aria-hidden /> Retry
                </Button>
                <Button variant="ghost" size="icon" aria-label="Dismiss unconfirmed message"
                  title="Dismiss without sending" disabled={!connected} onClick={() => onResolve(buffer.id, id, 'dismiss')}>
                  <X aria-hidden />
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
