import { memo, useCallback, useReducer, type ReactNode } from 'react';
import type { BufferState, ChatMessage, MutedNickState, NetworkProfile, NickEmojiState } from '../../shared/protocol-chat.js';
import type { NetworkUserIdentity } from '../../shared/user-identity.js';
import type { ChannelListState } from './app-types.js';
import { ChannelListDialog } from './ChannelListDialog.js';
import { ChatPaneComposer, type DraftNavigation } from './ChatPaneComposer.js';
import { ChatPaneHeader } from './ChatPaneHeader.js';
import { ChatPaneMessageList } from './ChatPaneMessageList.js';
import type { ReadMarkerRef } from './transcript/read-receipt.js';
import { ChatPaneStatusBanner } from './ChatPaneStatusBanner.js';
import { OutgoingMessages, type OutgoingMessagesProps } from './OutgoingMessages.js';
import { DeleteHistoryDialog } from './DeleteHistoryDialog.js';
import type { ContactRuleHandlers, ContactRuleState } from './contact-notifications/contact-rules.js';
import { HistorySearchDialog } from './HistorySearchDialog.js';
import type { QueryProfileAvatarUser } from './QueryProfileAvatarBanner.js';
import type { InlineImageRenderingMode } from './FormattedMessageText.js';
import type { SearchBufferHistory } from './history-search-request.js';
import { defaultMessageDisplayMode } from './message-display-mode.js';
import { useChatPaneDialogs } from './useChatPaneDialogs.js';
import type { WorkspaceView } from './workspace.js';

export type ChatPaneProps = {
  workspace: WorkspaceView;
  mutedNicks: MutedNickState[];
  nickEmojis: NickEmojiState[];
  onSaveNickEmoji?: (
    networkId: string,
    nick: string,
    emoji: string | null,
    identity?: NetworkUserIdentity | null,
  ) => Promise<boolean>;
  selectedQueryIdentity?: NetworkUserIdentity | null;
  selectedQueryUser?: QueryProfileAvatarUser | null;
  selectedMessages: ChatMessage[];
  draft: string;
  draftNavigation?: DraftNavigation;
  replySuggestion?: string | null;
  sendFile?: ReactNode;
  fileTransferStatus?: ReactNode;
  outgoingMessages?: OutgoingMessagesProps;
  onDismissReplySuggestion?: () => void;
  onTakeReplySuggestion?: (displayed: string) => boolean;
  focusContextKey?: string | null;
  completionEnabled?: boolean;
  completionContextKey?: string | null;
  completionCandidates?: string[];
  completionCommandCandidates?: string[];
  jumpToLatestRequestId?: number;
  messageFocusRequest?: {
    bufferId: string;
    messageId: string;
    requestId: number;
  } | null;
  onDraftChange: (value: string) => void;
  onRecallOlderDraft: () => void;
  onRecallNewerDraft: () => void;
  onSend: () => Promise<boolean>;
  contactRuleHandlers: ContactRuleHandlers;
  showMedia?: boolean;
  externalAvatarsEnabled?: boolean;
  selectedQueryContactRule?: ContactRuleState | null;
  selectedChannelNotificationsEnabled?: boolean;
  onToggleSelectedChannelNotifications?: () => void;
  mutedQueryNick?: string | null;
  onWhoisSelectedQuery?: () => void;
  showChannelAutoJoin: boolean;
  channelAutoJoinActive: boolean;
  onToggleChannelAutoJoin: () => Promise<boolean>;
  canDownloadHistory?: boolean;
  onDownloadHistory?: () => Promise<boolean>;
  canDeleteHistory?: boolean;
  onDeleteHistory?: (buffer: BufferState) => Promise<boolean>;
  canSearchHistory?: boolean;
  onSearchHistory?: SearchBufferHistory;
  canLoadOlderHistory?: boolean;
  readMarkerRef?: ReadMarkerRef;
  initialHistoryPending?: boolean;
  loadingOlderHistory?: boolean;
  onLoadOlderHistory?: () => Promise<number>;
  onLoadNewerHistory?: () => Promise<number>;
  hasNewerHistory?: boolean;
  onReturnToLatest?: () => Promise<boolean>;
  canPinMessages?: boolean;
  onSetMessagePinned?: (bufferId: string, messageId: string, pinned: boolean) => Promise<boolean>;
  onCloseChannel: (networkId: string, channel: string) => void;
  onCloseBuffer: (buffer: BufferState) => void;
  channelList: ChannelListState;
  channelListNetwork: NetworkProfile | null;
  onCloseChannelList: () => void;
  onJoinChannelFromList: (channel: string) => Promise<void>;
  onOpenMentionedChannel: (channel: string) => void;
  onOpenParticipantQuery?: (nick: string, identity?: NetworkUserIdentity | null) => void;
  onOpenChannelList: () => void;
  onReconnectNetwork?: () => Promise<boolean>;
  onStopReconnect?: () => Promise<boolean>;
};

export const ChatPane = memo(function ChatPane(props: ChatPaneProps) {
  const [followOutputRequestId, requestFollowOutput] = useReducer(
    (value: number) => value + 1,
    0,
  );
  const [returnToLatestRequestId, requestReturnToLatest] = useReducer(
    (value: number) => value + 1,
    0,
  );
  const isServerBuffer =
    props.workspace.mode === 'server-connected' ||
    props.workspace.mode === 'server-connecting' ||
    props.workspace.mode === 'server-offline';
  const searchableBuffer = props.canSearchHistory ? props.workspace.selectedBuffer : null;
  const dialogs = useChatPaneDialogs({
    canDeleteHistory: props.canDeleteHistory,
    onDeleteHistory: props.onDeleteHistory,
    selectedBuffer: props.workspace.selectedBuffer,
  });
  const showMedia = props.showMedia !== false;
  const inlineImageRendering: InlineImageRenderingMode =
    showMedia ? 'preview' : 'link';
  const handleSend = useCallback(async () => {
    const submitted = await props.onSend();
    if (submitted) {
      if (props.hasNewerHistory && props.onReturnToLatest) {
        const returned = await props.onReturnToLatest();
        if (!returned) {
          return submitted;
        }
        requestReturnToLatest();
        return submitted;
      }
      requestFollowOutput();
    }
    return submitted;
  }, [props.hasNewerHistory, props.onReturnToLatest, props.onSend]);
  const handleReturnToLatest = useCallback(async () => {
    const returned = await props.onReturnToLatest?.();
    if (returned) {
      requestReturnToLatest();
    }
    return returned ?? false;
  }, [props.onReturnToLatest]);
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <ChatPaneHeader
        workspace={props.workspace}
        nickEmojis={props.nickEmojis}
        onSaveNickEmoji={props.onSaveNickEmoji}
        selectedQueryIdentity={props.selectedQueryIdentity}
        selectedQueryUser={props.selectedQueryUser}
        contactRuleHandlers={props.contactRuleHandlers}
        selectedQueryContactRule={props.selectedQueryContactRule}
        selectedChannelNotificationsEnabled={props.selectedChannelNotificationsEnabled}
        onToggleSelectedChannelNotifications={props.onToggleSelectedChannelNotifications}
        onOpenMentionedChannel={props.onOpenMentionedChannel}
        onWhoisSelectedQuery={props.onWhoisSelectedQuery}
        showChannelAutoJoin={props.showChannelAutoJoin}
        channelAutoJoinActive={props.channelAutoJoinActive}
        onToggleChannelAutoJoin={props.onToggleChannelAutoJoin}
        canDownloadHistory={props.canDownloadHistory}
        onDownloadHistory={props.onDownloadHistory}
        canDeleteHistory={Boolean(dialogs.clearableBuffer && props.onDeleteHistory)}
        onDeleteHistory={dialogs.clearableBuffer ? dialogs.openDeleteHistory : undefined}
        canSearchHistory={props.canSearchHistory}
        onOpenHistorySearch={dialogs.openHistorySearch}
        onCloseChannel={props.onCloseChannel}
        onCloseBuffer={props.onCloseBuffer}
        onOpenChannelList={props.onOpenChannelList}
        inlineImageRendering={inlineImageRendering}
        externalAvatarsEnabled={props.externalAvatarsEnabled}
        profileImagesVisible={showMedia}
      />
      <ChatPaneStatusBanner
        workspace={props.workspace}
        mutedQueryNick={props.mutedQueryNick}
        onReconnectNetwork={props.onReconnectNetwork}
        onStopReconnect={props.onStopReconnect}
        onRejoinChannel={props.onOpenMentionedChannel}
      />
      <ChatPaneMessageList
        selectedBuffer={props.workspace.selectedBuffer}
        channelUsers={props.workspace.selectedChannel?.users ?? []}
        nickEmojis={props.nickEmojis}
        followOutputRequestId={followOutputRequestId}
        jumpToLatestRequestId={(props.jumpToLatestRequestId ?? 0) + returnToLatestRequestId}
        messageFocusRequest={props.messageFocusRequest}
        messages={props.selectedMessages}
        outgoing={props.outgoingMessages?.messages}
        selfNick={props.workspace.selectedRuntime?.nick ?? props.workspace.selectedNetwork?.nick}
        mutedNicks={props.mutedNicks}
        emptyBody={props.workspace.emptyBody}
        mode={defaultMessageDisplayMode}
        inlineImageRendering={inlineImageRendering}
        listKind={isServerBuffer ? 'server' : 'chat'}
        canLoadOlderHistory={props.canLoadOlderHistory}
        readMarkerRef={props.readMarkerRef}
        initialHistoryPending={props.initialHistoryPending}
        loadingOlderHistory={props.loadingOlderHistory}
        onOpenChannel={props.onOpenMentionedChannel}
        onOpenParticipantQuery={props.onOpenParticipantQuery}
        onLoadNewerHistory={props.onLoadNewerHistory}
        onLoadOlderHistory={props.onLoadOlderHistory}
        hasNewerHistory={props.hasNewerHistory}
        onReturnToLatest={props.onReturnToLatest ? handleReturnToLatest : undefined}
        canPinMessages={props.canPinMessages}
        onSetMessagePinned={props.onSetMessagePinned}
      />
      {props.fileTransferStatus}
      {props.outgoingMessages && <OutgoingMessages key={props.outgoingMessages.buffer.id} {...props.outgoingMessages} />}
      {props.workspace.composerMode !== 'hidden' ? (
        <ChatPaneComposer
          draft={props.draft}
          draftNavigation={props.draftNavigation}
          replySuggestion={props.replySuggestion}
          sendFile={props.sendFile}
          onDismissReplySuggestion={props.onDismissReplySuggestion}
          onTakeReplySuggestion={props.onTakeReplySuggestion}
          mode={props.workspace.composerMode}
          disabled={props.workspace.composerDisabled === true}
          placeholder={props.workspace.composerPlaceholder}
          disabledPlaceholder={props.workspace.selectedRuntime?.phase === 'connected'
            ? 'Join this channel to send messages'
            : props.workspace.selectedRuntime?.reconnectAt !== undefined
              ? 'Waiting to reconnect…'
            : props.workspace.selectedRuntime?.phase === 'connecting'
              ? 'Connecting… Your history stays available'
              : isServerBuffer ? 'Reconnect to run commands' : 'Reconnect to send messages'}
          focusContextKey={props.focusContextKey}
          completionEnabled={props.completionEnabled}
          completionContextKey={props.completionContextKey}
          completionCandidates={props.completionCandidates}
          completionCommandCandidates={props.completionCommandCandidates}
          focusRequestId={props.jumpToLatestRequestId ?? 0}
          onDraftChange={props.onDraftChange}
          onRecallOlderDraft={props.onRecallOlderDraft}
          onRecallNewerDraft={props.onRecallNewerDraft}
          onSend={handleSend}
        />
      ) : null}
      <ChannelListDialog
        network={props.channelListNetwork}
        state={props.channelList}
        onClose={props.onCloseChannelList}
        onJoin={props.onJoinChannelFromList}
      />
      <HistorySearchDialog
        open={dialogs.historySearchOpen && Boolean(searchableBuffer && props.onSearchHistory)}
        buffer={searchableBuffer}
        mode={defaultMessageDisplayMode}
        inlineImageRendering={inlineImageRendering}
        onOpenChange={dialogs.setHistorySearchOpen}
        onOpenChannel={props.onOpenMentionedChannel}
        onSearch={props.onSearchHistory}
      />
      <DeleteHistoryDialog
        buffer={dialogs.deleteHistoryBuffer}
        pending={dialogs.deleteHistoryPending}
        onCancel={dialogs.closeDeleteHistory}
        onConfirm={dialogs.confirmDeleteHistory}
      />
    </section>
  );
});
