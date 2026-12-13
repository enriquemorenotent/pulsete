import {
  createContext,
  forwardRef,
  memo,
  useCallback,
  useContext,
  useMemo,
  type ComponentPropsWithoutRef,
} from 'react';
import { Virtuoso } from 'react-virtuoso';
import type { ChannelUserMode } from '../../shared/protocol-chat.js';
import type { NetworkUserIdentity } from '../../shared/user-identity.js';
import { Button } from '@/components/ui/button.js';
import { TranscriptEmptyState } from './ChatPaneTranscriptDecorations.js';
import type { ChatTranscriptModel, ChatTranscriptRow as TranscriptRow } from './transcript/model.js';
import { ChatTranscriptRow } from './ChatTranscriptRow.js';
import type { MessageDisplayMode } from './message-display-mode.js';
import type { ParticipantHighlightMode } from './message-participant-presentation.js';
import type { InlineImageRenderingMode } from './FormattedMessageText.js';
import {
  useTranscriptViewport,
  type TranscriptInitialScrollTarget,
} from './transcript/viewport.js';
import { handleTranscriptCopy } from './transcript/copy.js';
import type { ReadMarkerRef } from './transcript/read-receipt.js';

type ChatTranscriptVirtuosoProps = {
  bufferId: string | null;
  channelUserModesByNick: ReadonlyMap<string, ChannelUserMode>;
  emptyBody: string;
  expandedMutedGroupKeys: ReadonlySet<string>;
  nickEmojiByNetworkNick: ReadonlyMap<string, string>;
  followOutputRequestId: number;
  focusRequestId: number;
  focusMessageId?: string;
  focusRowIndex: number | null;
  highlightedMessageId?: string | null;
  readMarkerRef?: ReadMarkerRef;
  readMarkerRowKey?: string;
  initialHistoryPending?: boolean;
  initialScrollTarget: TranscriptInitialScrollTarget;
  inlineImageRendering?: InlineImageRenderingMode;
  jumpToLatestRequestId: number;
  listKind: 'chat' | 'server';
  loadingOlderHistory?: boolean;
  mode: MessageDisplayMode;
  model: ChatTranscriptModel;
  onOpenChannel: (channel: string) => void;
  onOpenParticipantQuery?: (nick: string, identity?: NetworkUserIdentity | null) => void;
  onLoadOlderHistory?: () => Promise<number>;
  onLoadNewerHistory?: () => Promise<number>;
  onToggleMutedGroup: (key: string) => void;
  canPinMessages?: boolean;
  onSetMessagePinned?: (bufferId: string, messageId: string, pinned: boolean) => Promise<boolean>;
  hasNewerHistory?: boolean;
  onReturnToLatest?: () => Promise<boolean>;
  participantHighlightMode: ParticipantHighlightMode;
};

// Virtuoso hides the list while it measures and positions it. Intersection
// observers still report those rows, so attach the read marker only afterwards.
const TranscriptPositioned = createContext(false);

const TranscriptList = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<'div'>>(
  function TranscriptList(props, ref) {
    return (
      <TranscriptPositioned.Provider value={props.style?.visibility !== 'hidden'}>
        <div {...props} ref={ref} className="box-border px-4 py-4 pt-0" />
      </TranscriptPositioned.Provider>
    );
  },
);

function ReadMarker({ observe, jumpTarget }: { observe: ReadMarkerRef; jumpTarget?: string }) {
  const ready = useContext(TranscriptPositioned);
  const ref = useCallback((marker: HTMLSpanElement | null) => observe(marker, jumpTarget), [observe, jumpTarget]);
  return <span aria-hidden className="pointer-events-none -mt-px block h-px" ref={ready ? ref : undefined} />;
}

export const resolveTranscriptVirtuosoItemKey = (
  index: number,
  model: Pick<ChatTranscriptModel, 'flatRows'>,
  firstItemIndex: number,
) => {
  return model.flatRows[index - firstItemIndex]?.key ?? `transcript:${index}`;
};

export const resolveTranscriptVirtuosoRow = (
  itemIndex: number,
  model: Pick<ChatTranscriptModel, 'flatRows'>,
  firstItemIndex: number,
) => model.flatRows[itemIndex - firstItemIndex] ?? null;

export const ChatTranscriptVirtuoso = memo(function ChatTranscriptVirtuoso(
  props: ChatTranscriptVirtuosoProps,
) {
  // Unmount the viewport with its measurements and pending scroll requests.
  if (props.model.flatRows.length === 0) {
    return (
      <div className="chat-transcript-scrollbar h-full overflow-y-auto px-4 py-4 pt-0">
        <TranscriptEmptyState body={props.emptyBody} />
      </div>
    );
  }
  return <TranscriptViewport {...props} />;
});

function TranscriptViewport(props: ChatTranscriptVirtuosoProps) {
  const rowKeys = useMemo(
    () => props.model.flatRows.map((row) => row.key),
    [props.model.flatRows],
  );
  const viewport = useTranscriptViewport({
    bufferId: props.bufferId,
    followOutputRequestId: props.followOutputRequestId,
    focusRequestId: props.focusRequestId,
    focusRowIndex: props.focusRowIndex,
    initialHistoryPending: props.initialHistoryPending ?? false,
    initialScrollTarget: props.initialScrollTarget,
    jumpToLatestRequestId: props.jumpToLatestRequestId,
    loadingOlderHistory: props.loadingOlderHistory ?? false,
    onLoadOlderHistory: props.onLoadOlderHistory,
    onLoadNewerHistory: props.onLoadNewerHistory,
    hasNewerHistory: props.hasNewerHistory,
    rowKeys,
    totalItemCount: props.model.flatRows.length,
    unreadRowIndex: props.model.unreadRowIndex,
  });
  const { windowAnchor, initialScrollLocation } = viewport;
  const components = useMemo(
    () => ({
      Header: props.onLoadOlderHistory
        ? () => (
            <div className="mb-2 flex justify-center">
              <Button
                variant="outline"
                size="sm"
                disabled={props.loadingOlderHistory}
                onClick={() => void viewport.handleLoadOlderHistory()}
              >
                {props.loadingOlderHistory ? 'Loading older...' : 'Load older'}
              </Button>
            </div>
          )
        : undefined,
      Footer: props.onLoadNewerHistory
        ? () => <div className="flex justify-center py-2 pb-14">
            <Button variant="outline" size="sm" disabled={props.loadingOlderHistory}
              onClick={() => void props.onLoadNewerHistory?.()}>Load newer</Button>
          </div>
        : undefined,
      List: TranscriptList,
    }),
    [
      props.loadingOlderHistory,
      props.onLoadOlderHistory,
      props.onLoadNewerHistory,
      viewport.handleLoadOlderHistory,
    ],
  );
  const computeItemKey = useCallback((_index: number, row: TranscriptRow) => row.key, []);
  const lastRowKey = props.readMarkerRowKey;
  const jumpTarget = viewport.followOutput === 'auto' ? undefined : props.focusMessageId;
  const renderItemContent = useCallback(
    (_index: number, row: TranscriptRow) => {
      return (
        <div data-transcript-row-key={row.key}>
          <ChatTranscriptRow
            row={row}
            channelUserModesByNick={props.channelUserModesByNick}
            expandedMutedGroupKeys={props.expandedMutedGroupKeys}
            highlightedMessageId={props.highlightedMessageId}
            canPinMessages={props.canPinMessages}
            onSetMessagePinned={props.onSetMessagePinned}
            inlineImageRendering={props.inlineImageRendering}
            nickEmojiByNetworkNick={props.nickEmojiByNetworkNick}
            listKind={props.listKind}
            mode={props.mode}
            onOpenChannel={props.onOpenChannel}
            onOpenParticipantQuery={props.onOpenParticipantQuery}
            onToggleMutedGroup={props.onToggleMutedGroup}
            participantHighlightMode={props.participantHighlightMode}
          />
          {props.readMarkerRef && row.key === lastRowKey && (
            <ReadMarker observe={props.readMarkerRef} jumpTarget={jumpTarget} />
          )}
        </div>
      );
    },
    [
      lastRowKey,
      props.readMarkerRef,
      jumpTarget,
      props.channelUserModesByNick,
      props.expandedMutedGroupKeys,
      props.highlightedMessageId,
      props.canPinMessages,
      props.inlineImageRendering,
      props.nickEmojiByNetworkNick,
      props.listKind,
      props.mode,
      props.onOpenChannel,
      props.onOpenParticipantQuery,
      props.onSetMessagePinned,
      props.onToggleMutedGroup,
      props.participantHighlightMode,
    ],
  );

  return (
    <div ref={windowAnchor.containerRef} className="relative min-h-0 flex-1" onCopy={handleTranscriptCopy}>
      <Virtuoso
        key={windowAnchor.key}
        initialTopMostItemIndex={windowAnchor.initialTopMostItemIndex ?? initialScrollLocation}
        ref={viewport.virtuosoRef}
        className="chat-transcript-scrollbar"
        style={{ height: '100%' }}
        alignToBottom
        atBottomThreshold={viewport.atBottomThreshold}
        totalListHeightChanged={viewport.handleLayoutChange}
        components={components}
        computeItemKey={computeItemKey}
        firstItemIndex={viewport.firstItemIndex}
        followOutput={viewport.followOutput}
        increaseViewportBy={{ bottom: 320, top: 160 }}
        itemContent={renderItemContent}
        itemsRendered={() => windowAnchor.restore(viewport.virtuosoRef.current)}
        scrollerRef={viewport.scrollerRef}
        data={props.model.flatRows}
      />
      {props.hasNewerHistory && props.onReturnToLatest ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center">
          <Button
            variant="secondary"
            size="sm"
            className="pointer-events-auto shadow-lg"
            onClick={() => void props.onReturnToLatest?.()}
          >
            Return to latest
          </Button>
        </div>
      ) : null}
    </div>
  );
}
