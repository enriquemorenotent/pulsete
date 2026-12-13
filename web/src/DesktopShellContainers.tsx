import { AccountMediaProvider } from './account-media.js';
import { memo, useMemo, type ReactNode } from 'react';
import { ConnectionSidebar } from './ConnectionSidebar.js';
import { DccSendButton, DccSendStatus, DccUnavailableButton } from './DccTransfers.js';
import { ChatPane } from './ChatPane.js';
import { CommandPaletteDialog } from './CommandPaletteDialog.js';
import {
  selectChannels,
  selectChannelList,
  selectChannelListNetwork,
  selectFriendPresence,
  selectFriends,
  selectGatewayStatus,
  selectHistoryHasOlderByBufferId,
  selectHistoryHasNewerByBufferId,
  selectHistoryLoadedByBufferId,
  selectMessageFocusRequest,
  selectMutedNicks,
  selectNetworks,
  selectNickEmojis,
  selectQueryPresence,
  selectSelectedMessages,
  selectSidebarConnections,
  selectWorkspace,
} from './app-selectors.js';
import { useAppDispatch, useAppSelector, useAppStore } from './app-store.js';
import type { ApplyServerMessages } from './app-actions-types.js';
import type { ComposerStoreApi } from './composer-store.js';
import type { ContactRuleHandlers } from './contact-notifications/contact-rules.js';
import type { ContactNotificationsController } from './contact-notifications/controller.js';
import { useDesktopCommandPaletteModel } from './useDesktopCommandPaletteModel.js';
import { useDesktopChatModel } from './useDesktopChatModel.js';
import { useSelectedBufferHistory } from './transcript/history.js';
import { useSelectedBufferReadReceipt } from './transcript/read-receipt.js';
import type { AppActions } from './useAppActions.js';
import type { AppUiState } from './useAppUiState.js';
import { useDocumentActivityState } from './useDocumentActivityState.js';
import { selectReplySuggestionBuffer, useReplySuggestion } from './useReplySuggestion.js';

type SharedProps = {
  actions: AppActions;
  ui: AppUiState;
};

type SidebarContainerProps = SharedProps & {
  externalAvatarsEnabled: boolean;
  railBrand?: ReactNode;
  railPalette?: ReactNode;
  railMediaToggle?: ReactNode;
  railTools?: ReactNode;
  showMedia: boolean;
};

type ChatContainerProps = Pick<SharedProps, 'actions'> & {
  transcriptCovered: boolean;
  applyServerMessages: ApplyServerMessages;
  composer: ComposerStoreApi;
  contactNotifications: ContactNotificationsController;
  contactRuleHandlers: ContactRuleHandlers;
  externalAvatarsEnabled: boolean;
  showMedia: boolean;
  jumpToLatestRequestId: number;
  onOpenFileTransfers: () => void;
};

type CommandPaletteContainerProps = SharedProps & {
  externalAvatarsEnabled: boolean;
  showMedia: boolean;
};

export const ConnectionSidebarContainer = memo(function ConnectionSidebarContainer({
  actions,
  externalAvatarsEnabled,
  railBrand,
  railPalette,
  railMediaToggle,
  railTools,
  showMedia,
  ui,
}: SidebarContainerProps) {
  const friends = useAppSelector(selectFriends);
  const friendOnlineSince = useAppSelector(state => state.domain.friendOnlineSince);
  const friendPresence = useAppSelector(selectFriendPresence);
  const nickEmojis = useAppSelector(selectNickEmojis);
  const queryPresence = useAppSelector(selectQueryPresence);
  const sidebarConnections = useAppSelector(selectSidebarConnections);
  const model = useMemo(() => ({
    connections: sidebarConnections,
    externalAvatarsEnabled,
    railBrand,
    railPalette,
    railMediaToggle,
    railTools,
    friends,
    friendOnlineSince,
    friendPresence,
    hideOfflineFriends: ui.hideOfflineFriends,
    showMedia,
    nickEmojis,
    queryPresence,
    onAddFriend: actions.addFriend,
    onRemoveFriend: actions.removeFriend,
    onSelectFriend: actions.selectFriend,
    onToggleHideOfflineFriends: ui.toggleHideOfflineFriends,
    onSelectNetwork: actions.selectNetworkBuffer,
    onSwitchNetwork: actions.switchNetwork,
    onSelectBuffer: actions.selectTabBuffer,
    onSelectPendingChannel: actions.selectPendingTab,
    onReconnectNetwork: actions.reconnectNetwork,
    onDisconnectNetwork: actions.disconnectNetwork,
    onCloseConnection: actions.closeConnection,
    onCloseChannel: actions.closeChannel,
    onCloseBuffer: actions.closeBuffer,
  }), [
    actions,
    externalAvatarsEnabled,
    friendOnlineSince,
    friendPresence,
    friends,
    showMedia,
    nickEmojis,
    queryPresence,
    railBrand,
    railPalette,
    railMediaToggle,
    railTools,
    sidebarConnections,
    ui.hideOfflineFriends,
    ui.toggleHideOfflineFriends,
  ]);
  return <ConnectionSidebar {...model} />;
});

export const ChatPaneContainer = memo(function ChatPaneContainer({
  actions,
  transcriptCovered,
  applyServerMessages,
  composer,
  contactNotifications,
  contactRuleHandlers,
  externalAvatarsEnabled,
  showMedia,
  jumpToLatestRequestId,
  onOpenFileTransfers,
}: ChatContainerProps) {
  const channels = useAppSelector(selectChannels);
  const channelList = useAppSelector(selectChannelList);
  const channelListNetwork = useAppSelector(selectChannelListNetwork);
  const friends = useAppSelector(selectFriends);
  const nickEmojis = useAppSelector(selectNickEmojis);
  const gatewayStatus = useAppSelector(selectGatewayStatus);
  const historyHasOlderByBufferId = useAppSelector(selectHistoryHasOlderByBufferId);
  const historyHasNewerByBufferId = useAppSelector(selectHistoryHasNewerByBufferId);
  const historyLoadedByBufferId = useAppSelector(selectHistoryLoadedByBufferId);
  const messageFocusRequest = useAppSelector(selectMessageFocusRequest);
  const mutedNicks = useAppSelector(selectMutedNicks);
  const networks = useAppSelector(selectNetworks);
  const selectedMessages = useAppSelector(selectSelectedMessages);
  const workspace = useAppSelector(selectWorkspace);
  const outgoing = useAppSelector(state =>
    state.domain.drafts.find(draft => draft.bufferId === workspace.selectedBuffer?.id)?.outgoing);
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const suggestionBuffer = useAppSelector(selectReplySuggestionBuffer);
  const dccEnabled = useAppSelector(state => state.domain.dcc?.enabled === true);
  const directMessage = workspace.selectedBuffer?.kind === 'query' ? workspace.selectedBuffer : null;
  const routedConnection = Boolean(workspace.selectedNetwork?.nordVpnLocation || workspace.selectedRuntime?.vpnServer);
  const canSendFile = dccEnabled && gatewayStatus === 'connected'
    && workspace.selectedRuntime?.phase === 'connected'
    && workspace.composerMode === 'normal' && !workspace.composerDisabled;
  const { documentVisible, windowFocused } = useDocumentActivityState();

  const selectedBufferHistory = useSelectedBufferHistory({
    dispatch,
    gatewayStatus,
    historyHasOlderByBufferId,
    historyHasNewerByBufferId,
    historyLoadedByBufferId,
    selectedBuffer: workspace.selectedBuffer,
    selectedMessages,
  });
  const readMarkerRef = useSelectedBufferReadReceipt({
    applyServerMessages,
    documentVisible: documentVisible && !transcriptCovered,
    selectedBuffer: workspace.selectedBuffer,
    windowFocused,
    liveHistoryLoaded: selectedBufferHistory.liveHistoryLoaded,
  });
  const model = useDesktopChatModel({
    actions,
    composer,
    contactNotifications,
    contactRuleHandlers,
    channels,
    friends,
    externalAvatarsEnabled,
    showMedia,
    mutedNicks,
    nickEmojis,
    networks,
    channelList,
    channelListNetwork,
    messageFocusRequest,
    selectedBufferHistory,
    selectedMessages,
    workspace,
  });
  const { suggestion, dismiss, take } = useReplySuggestion({
    bufferId: suggestionBuffer,
    canSuggest: documentVisible && windowFocused && model.draft === '',
    composer,
    store,
  });
  return (
    <AccountMediaProvider network={workspace.selectedNetwork} runtime={workspace.selectedRuntime}>
      <ChatPane
        {...model}
        readMarkerRef={readMarkerRef}
        outgoingMessages={workspace.selectedBuffer && outgoing?.length ? {
          buffer: workspace.selectedBuffer,
          messages: outgoing,
          connected: gatewayStatus === 'connected',
          canRetry: !workspace.composerDisabled && workspace.selectedRuntime?.phase === 'connected',
          onResolve: actions.resolveOutgoing,
          onEdit: composer.requestDraftEdit,
        } : undefined}
        replySuggestion={suggestion}
        sendFile={canSendFile && directMessage && (routedConnection
          ? <DccUnavailableButton location={workspace.selectedNetwork?.nordVpnLocation} />
          : <DccSendButton key={directMessage.id} bufferId={directMessage.id} peer={directMessage.target} />)}
        fileTransferStatus={dccEnabled && directMessage && (
          <DccSendStatus bufferId={directMessage.id} onOpenTransfers={onOpenFileTransfers} />
        )}
        onDismissReplySuggestion={dismiss}
        onTakeReplySuggestion={take}
        jumpToLatestRequestId={jumpToLatestRequestId}
      />
    </AccountMediaProvider>
  );
});

export const CommandPaletteDialogContainer = memo(function CommandPaletteDialogContainer({
  actions,
  externalAvatarsEnabled,
  showMedia,
  ui,
}: CommandPaletteContainerProps) {
  const dispatch = useAppDispatch();
  const friends = useAppSelector(selectFriends);
  const nickEmojis = useAppSelector(selectNickEmojis);
  const networks = useAppSelector(selectNetworks);
  const sidebarConnections = useAppSelector(selectSidebarConnections);
  const workspace = useAppSelector(selectWorkspace);
  const model = useDesktopCommandPaletteModel({
    actions,
    dispatch,
    externalAvatarsEnabled,
    friends,
    showMedia,
    nickEmojis,
    networks,
    sidebarConnections,
    ui,
    workspace,
  });
  return <CommandPaletteDialog open={model.open} entries={model.entries} onClose={model.onClose} />;
});
