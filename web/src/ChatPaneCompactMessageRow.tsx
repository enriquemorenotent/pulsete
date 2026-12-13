import { useEffect, useMemo, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { TranscriptMessage } from './transcript/model.js';
import type { NetworkUserIdentity } from '../../shared/user-identity.js';
import { cn } from '@/lib/utils.js';
import type { MessageParticipantPresentation } from './message-participant-presentation.js';
import { ParticipantNickLabel } from './ParticipantNickLabel.js';
import {
  FormattedMessageInlinePreviews,
  FormattedMessageText,
  hasVisibleFormattedMessageText,
  type InlineImageRenderingMode,
  parseFormattedMessageContent,
} from './FormattedMessageText.js';
import type { MessageDisplayMode } from './message-display-mode.js';
import { ChatMessagePinButton, isPinnableChatMessage } from './ChatMessagePinButton.js';
import { useFocusedMessageScroll } from './useFocusedMessageScroll.js';
import {
  formatMessageTime,
  formatMessageTimestampDateTime,
  formatMessageTimestampTitle,
  getLifecycleEventLabel,
  getLifecycleEventSummary,
  getLifecycleEventTone,
  isActionMessage,
  messageDeliveryTone,
  messageTone,
  resolveMessageInlineImageRendering,
} from './chat-pane-message-utils.js';
import { formatTranscriptMessageForCopy } from './transcript/copy.js';

type ChatPaneCompactMessageRowProps = {
  message: TranscriptMessage;
  participant: MessageParticipantPresentation;
  hideTimestamp?: boolean;
  inlineImageRendering?: InlineImageRenderingMode;
  mode: MessageDisplayMode;
  onOpenChannel: (channel: string) => void;
  onOpenParticipantQuery?: (nick: string, identity?: NetworkUserIdentity | null) => void;
  highlighted?: boolean;
  canPinMessages?: boolean;
  onSetMessagePinned?: (bufferId: string, messageId: string, pinned: boolean) => Promise<boolean>;
};

export function ChatPaneCompactMessageRow(props: ChatPaneCompactMessageRowProps) {
  const { message } = props;
  const rowRef = useFocusedMessageScroll(props.highlighted);
  const showPinControl =
    !message.sending
    && props.canPinMessages
    && !!props.onSetMessagePinned
    && isPinnableChatMessage(message);
  const isAction = isActionMessage(message);
  const lifecycleEventSummary = getLifecycleEventSummary(message);
  const displayText = lifecycleEventSummary ?? message.body;
  const parsedContent = useMemo(
    () => parseFormattedMessageContent(displayText, props.mode),
    [displayText, props.mode]
  );
  const inlineImageRendering = resolveMessageInlineImageRendering(
    message,
    message.sending ? 'link' : props.inlineImageRendering,
  );
  const hasVisibleText = hasVisibleFormattedMessageText(parsedContent, {
    inlineImageRendering,
  });
  const lifecycleEventLabel = getLifecycleEventLabel(message);
  const bodyClassName = cn(isAction && 'italic');
  const timeLabel = (
    props.hideTimestamp
      ? (
        <span
          aria-hidden
          className="invisible shrink-0 font-sans tabular-nums text-[11px] leading-5 text-[var(--transcript-meta)]"
        >
          00:00
        </span>
      )
      : (
        <time
          className="shrink-0 font-sans tabular-nums text-[11px] leading-5 text-[var(--transcript-meta)]"
          dateTime={formatMessageTimestampDateTime(message.ts)}
          title={formatMessageTimestampTitle(message.ts)}
        >
          {formatMessageTime(message.ts)}
        </time>
      )
  );
  const metadata = (
    <>
      {props.participant.label ? (
        <ParticipantNickLabel
          nick={props.participant.label}
          identity={message.senderIdentity}
          emoji={props.participant.emoji}
          clickable={props.participant.clickable}
          onOpenParticipantQuery={props.onOpenParticipantQuery}
          className={cn('mr-2 font-sans font-medium', props.participant.toneClassName)}
        />
      ) : null}
      {props.participant.kindBadgeLabel ? (
        <span className="mr-2 text-[11px] uppercase tracking-[0.08em] text-muted-foreground/65">
          {props.participant.kindBadgeLabel}
        </span>
      ) : null}
      {lifecycleEventLabel ? (
        <span
          className={cn(
            'mr-2 inline-flex h-4 min-w-10 items-center justify-center rounded-sm border px-1 font-mono text-[10px] font-semibold uppercase tracking-[0.08em]',
            getLifecycleEventTone(message),
          )}
        >
          {lifecycleEventLabel}
        </span>
      ) : null}
    </>
  );

  return (
    <article
      ref={rowRef}
      className={cn(
        'px-1 py-0.5',
        showPinControl && 'group/message relative pr-9',
        message.sending && 'pr-9 opacity-80',
        props.highlighted && 'rounded-sm bg-primary/10 ring-1 ring-inset ring-primary/35',
        messageTone(message),
        messageDeliveryTone(message),
      )}
      data-message-delivery={message.sending ? 'sending' : message.delivery === 'server-history' ? message.delivery : undefined}
      data-message-id={message.id}
      data-message-pinned={message.pinnedAt != null ? 'true' : undefined}
      data-transcript-copy-text={formatTranscriptMessageForCopy(
        message,
        props.participant.label,
        displayText,
      )}
    >
      {showPinControl && props.onSetMessagePinned ? (
        <ChatMessagePinButton message={message} onSetMessagePinned={props.onSetMessagePinned} />
      ) : null}
      <div className="grid items-baseline grid-cols-[max-content_minmax(0,1fr)] gap-x-2 gap-y-1 font-sans">
        {timeLabel}
        <div className="min-w-0">
          <p className="min-w-0 break-words font-sans text-[15px] leading-6 text-inherit">
            {metadata}
            {hasVisibleText ? (
              <span className={bodyClassName}>
                <FormattedMessageText
                  text={displayText}
                  inlineImageRendering={inlineImageRendering === 'link' ? 'link' : 'hidden'}
                  mode={props.mode}
                  onOpenChannel={props.onOpenChannel}
                  parsedContent={parsedContent}
                  renderInlinePreviews={false}
                  renderPagePreviewStatus={inlineImageRendering === 'preview'}
                />
              </span>
            ) : null}
            {message.sending?.latest && (
              <SendingIndicator key={message.sending.since} since={message.sending.since} count={message.sending.count} />
            )}
          </p>
          {inlineImageRendering === 'preview' ? (
            <FormattedMessageInlinePreviews
              media={parsedContent.inlineMedia}
              pageHrefs={parsedContent.pagePreviewHrefs}
            />
          ) : null}
        </div>
      </div>
    </article>
  );
}

const spinnerDelay = 300;

function SendingIndicator({ since, count }: { since: number; count: number }) {
  const [visible, setVisible] = useState(() => Date.now() - since >= spinnerDelay);
  useEffect(() => {
    if (visible) return;
    const remaining = Math.min(spinnerDelay, since + spinnerDelay - Date.now());
    const timer = window.setTimeout(() => setVisible(true), remaining);
    return () => window.clearTimeout(timer);
  }, [since, visible]);
  if (!visible) return null;
  const label = count === 1 ? 'Sending' : `Sending ${count} messages`;
  return (
    <span className="relative">
      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-sky-300" role="status" aria-label={label} title={label}>
        <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
        <span className="sr-only">{label}</span>
      </span>
    </span>
  );
}
