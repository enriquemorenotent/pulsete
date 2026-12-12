import { useMemo, useSyncExternalStore } from 'react';
import { resolveCurrentChannelAutoJoinState } from './channel-autojoin.js';
import { buildComposerCompletionModel } from './composer-completion.js';
import {
  useComposerDraft,
  type ComposerStoreApi,
} from './composer-store.js';
import {
  resolveContactRuleState,
  type ContactRuleHandlers,
} from './contact-notifications/contact-rules.js';
import type { ContactNotificationsController } from './contact-notifications/controller.js';
import {
  isContactNotificationChannelAllowed,
  type ContactNotificationChannel,
} from './contact-notifications/settings.js';
import type { ChatPaneProps } from './ChatPane.js';
import type { State } from './app-types.js';
import { resolveUserAvatarCandidate } from './user-avatars/irccloud.js';
import type { ChatActionSet } from './useAppActions.js';
import type { SelectedBufferHistoryControls } from './transcript/history.js';
import type { WorkspaceView } from './workspace-types.js';

export type DesktopChatModelParams = {
  actions: ChatActionSet;
  composer: ComposerStoreApi;
  contactNotifications: Pick<
    ContactNotificationsController,
    'addChannel' | 'prime' | 'removeChannel' | 'settings'
  >;
  contactRuleHandlers: ContactRuleHandlers;
  channels: State['domain']['channels'];
  friends: State['domain']['friends'];
  externalAvatarsEnabled?: boolean;
  showMedia: boolean;
  mutedNicks: State['domain']['mutedNicks'];
  nickEmojis: State['domain']['nickEmojis'];
  networks: State['domain']['networks'];
  channelList: State['transient']['channelList'];
  channelListNetwork: ChatPaneProps['channelListNetwork'];
  messageFocusRequest: State['transient']['messageFocusRequest'];
  selectedBufferHistory: SelectedBufferHistoryControls;
  selectedMessages: ChatPaneProps['selectedMessages'];
  workspace: WorkspaceView;
};

export function useDesktopChatModel({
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
}: DesktopChatModelParams): ChatPaneProps {
  const channelAutoJoin = resolveCurrentChannelAutoJoinState(networks, workspace);
  const composerContextKey = workspace.selectedBuffer?.id ?? null;
  const draft = useComposerDraft(composer, composerContextKey);
  const recoveries = useSyncExternalStore(composer.subscribe,
    () => composer.getRecoveries(composerContextKey), () => undefined);
  const composerCompletion = useMemo(() => buildComposerCompletionModel(workspace), [workspace]);
  const canUseBufferHistoryTools =
    workspace.selectedBuffer?.kind === 'channel'
    || workspace.selectedBuffer?.kind === 'query';
  const selectedBufferId = canUseBufferHistoryTools ? workspace.selectedBuffer?.id ?? null : null;
  const selectedQueryBuffer = workspace.selectedBuffer?.kind === 'query'
    ? workspace.selectedBuffer
    : null;
  const selectedQueryUser = useMemo(() => {
    const selectedBuffer = workspace.selectedBuffer;
    return selectedBuffer?.kind === 'query'
      ? resolveUserAvatarCandidate(
          channels,
          selectedBuffer.networkId,
          selectedBuffer.target,
          selectedBuffer.ircCloudAvatarId,
        )
      : null;
  }, [channels, workspace.selectedBuffer]);
  const selectedQueryIdentity = workspace.selectedBuffer?.kind === 'query'
    ? selectedQueryUser?.identity ?? workspace.selectedBuffer.peerIdentity
    : null;
  const selectedQueryContactRule = workspace.selectedBuffer?.kind === 'query'
    ? resolveContactRuleState({
        networkId: workspace.selectedBuffer.networkId,
        nick: workspace.selectedBuffer.target,
        identity: selectedQueryIdentity,
        friends,
        mutedNicks,
        contactNotifications: contactNotifications.settings,
      })
    : null;
  const selectedChannelNotificationTarget: ContactNotificationChannel | null =
    workspace.selectedBuffer?.kind === 'channel'
      ? {
          channel: workspace.selectedBuffer.target,
          networkId: workspace.selectedBuffer.networkId,
        }
      : null;
  const selectedChannelNotificationsEnabled = selectedChannelNotificationTarget
    ? isContactNotificationChannelAllowed(
        contactNotifications.settings,
        selectedChannelNotificationTarget,
      )
    : false;
  const participantQueryNetwork = workspace.selectedBuffer?.kind === 'channel'
    ? workspace.selectedNetwork
    : null;
  const selectedNetwork = workspace.selectedNetwork;

  return useMemo(
    () => ({
      workspace,
      nickEmojis,
      onSaveNickEmoji: actions.saveNickEmoji,
      selectedQueryIdentity,
      selectedQueryUser,
      externalAvatarsEnabled,
      selectedMessages,
      messageFocusRequest,
      mutedNicks,
      contactRuleHandlers,
      showMedia,
      draft,
      draftNavigation: recoveries ? {
        count: recoveries.entries.length,
        selectedId: recoveries.selectedId,
        position: recoveries.selectedId
          ? recoveries.entries.length - recoveries.entries.findIndex(entry => entry.id === recoveries.selectedId)
          : 0,
      } : undefined,
      focusContextKey: composerContextKey,
      completionEnabled: composerCompletion.enabled,
      completionContextKey: composerCompletion.contextKey,
      completionCandidates: composerCompletion.candidates,
      completionCommandCandidates: composerCompletion.commandCandidates,
      onDraftChange: (value) => composer.setDraft(composerContextKey, value),
      onRecallOlderDraft: () => composer.recallOlderDraft(composerContextKey),
      onRecallNewerDraft: () => composer.recallNewerDraft(composerContextKey),
      onSend: actions.sendComposer,
      selectedQueryContactRule,
      selectedChannelNotificationsEnabled,
      onToggleSelectedChannelNotifications: selectedChannelNotificationTarget
        ? () => {
            if (selectedChannelNotificationsEnabled) {
              contactNotifications.removeChannel(selectedChannelNotificationTarget);
              return;
            }
            contactNotifications.addChannel(selectedChannelNotificationTarget);
            if (contactNotifications.settings.enabled) {
              contactNotifications.prime();
            }
          }
        : undefined,
      mutedQueryNick: selectedQueryContactRule?.mutedNick?.nick ?? null,
      onWhoisSelectedQuery: selectedQueryContactRule
        ? () =>
            actions.requestWhois(
              selectedQueryContactRule.contact.networkId,
              selectedQueryContactRule.contact.nick,
              workspace.selectedBuffer?.id,
            )
        : undefined,
      showChannelAutoJoin: channelAutoJoin.available,
      channelAutoJoinActive: channelAutoJoin.active,
      onToggleChannelAutoJoin: actions.toggleCurrentChannelAutoJoin,
      canDownloadHistory: canUseBufferHistoryTools,
      onDownloadHistory: selectedBufferId ? () => actions.downloadBufferHistory(selectedBufferId) : undefined,
      canDeleteHistory: Boolean(selectedQueryBuffer),
      onDeleteHistory: selectedQueryBuffer ? actions.clearBufferHistory : undefined,
      canSearchHistory: canUseBufferHistoryTools,
      onSearchHistory: selectedBufferId
        ? (bufferId, query, init) => actions.searchBufferHistory(bufferId, query, init)
        : undefined,
      canLoadOlderHistory: selectedBufferHistory.canLoadOlderHistory,
      initialHistoryPending: selectedBufferHistory.initialHistoryPending,
      loadingOlderHistory: selectedBufferHistory.isLoadingOlderHistory,
      onLoadOlderHistory: selectedBufferHistory.loadOlderHistory,
      onLoadNewerHistory: selectedBufferHistory.loadNewerHistory,
      hasNewerHistory: selectedBufferHistory.hasNewerHistory,
      onReturnToLatest: selectedBufferId
        ? () => actions.returnBufferToLatest(selectedBufferId)
        : undefined,
      canPinMessages: canUseBufferHistoryTools,
      onSetMessagePinned: actions.setMessagePinned,
      channelList,
      channelListNetwork,
      onCloseChannelList: actions.closeChannelList,
      onJoinChannelFromList: actions.joinChannelFromList,
      onOpenMentionedChannel: actions.openMentionedChannel,
      onOpenParticipantQuery: participantQueryNetwork
        ? (nick, identity) => void actions.selectPrivateBuffer(participantQueryNetwork, nick, identity)
        : undefined,
      onOpenChannelList: actions.openChannelList,
      onReconnectNetwork: selectedNetwork ? () => actions.reconnectNetwork(selectedNetwork) : undefined,
      onStopReconnect: selectedNetwork ? () => actions.disconnectNetwork(selectedNetwork.id) : undefined,
      onCloseChannel: actions.closeChannel,
      onCloseBuffer: actions.closeBuffer,
    }),
    [
      actions,
      channelAutoJoin,
      channelList,
      channelListNetwork,
      contactRuleHandlers,
      composer,
      composerCompletion,
      composerContextKey,
      contactNotifications.addChannel,
      contactNotifications.prime,
      contactNotifications.removeChannel,
      contactNotifications.settings,
      draft,
      recoveries,
      friends,
      externalAvatarsEnabled,
      showMedia,
      messageFocusRequest,
      mutedNicks,
      nickEmojis,
      participantQueryNetwork,
      selectedQueryContactRule,
      selectedQueryIdentity,
      selectedChannelNotificationTarget,
      selectedChannelNotificationsEnabled,
      selectedQueryBuffer,
      selectedBufferHistory,
      selectedBufferId,
      selectedMessages,
      selectedNetwork,
      selectedQueryUser,
      workspace,
    ],
  );
}
