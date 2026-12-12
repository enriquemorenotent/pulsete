import type { Action, AppTransientState, Banner, NetworkManagerState } from './app-types.js';
import { reduceChannelListState } from './app-state-channel-list.js';
import { createBanner } from './banner.js';
import { gatewayReconnectBannerOptions } from './gateway.js';

export const initialNetworkManagerState: NetworkManagerState = {
  mode: 'closed',
  managedNetworkId: null,
  showFavoritesOnly: false,
  editor: null,
};

export const reduceTransientAction = (
  transient: AppTransientState,
  action: Action
): AppTransientState | null => {
  const channelList = reduceChannelListState(transient.channelList, action);
  const withChannelList = (patch: Omit<Partial<AppTransientState>, 'channelList'> = {}) =>
    channelList === transient.channelList
      ? { ...transient, ...patch }
      : { ...transient, channelList, ...patch };

  switch (action.type) {
    case 'select':
      return withChannelList({ banner: null, messageFocusRequest: null });
    case 'set-banner':
      return withChannelList({ banner: action.banner ? createBanner(action.banner.kind, action.banner.message, action.banner) : null });
    case 'gateway-connected':
      return withChannelList({ banner: clearReconnectBanner(transient.banner) });
    case 'gateway-disconnected':
      return withChannelList({
        historyLoadedByBufferId: {},
        historyHasOlderByBufferId: {},
        historyHasNewerByBufferId: {},
        pinnedMessagesLoadedByBufferId: {},
        messageFocusRequest: null,
      });
    case 'open-network-manager':
      return {
        ...transient,
        networkManager: {
          ...transient.networkManager,
          mode: 'manager',
          editor: null,
        },
      };
    case 'close-network-manager':
      return {
        ...transient,
        networkManager: {
          ...transient.networkManager,
          mode: 'closed',
          editor: null,
        },
      };
    case 'set-network-manager-favorites':
      return {
        ...transient,
        networkManager: {
          ...transient.networkManager,
          showFavoritesOnly: action.value,
        },
      };
    case 'set-managed-network':
      return {
        ...transient,
        networkManager: {
          ...transient.networkManager,
          managedNetworkId: action.networkId,
        },
      };
    case 'open-network-editor':
      return {
        ...transient,
        networkManager: {
          ...transient.networkManager,
          mode: 'editor',
          managedNetworkId: action.managedNetworkId,
          editor: action.editor,
        },
      };
    case 'close-network-editor':
      return {
        ...transient,
        networkManager: {
          ...transient.networkManager,
          mode: transient.networkManager.editor?.returnMode ?? 'manager',
          editor: null,
        },
      };
    case 'set-network-editor-tab':
      if (!transient.networkManager.editor) {
        return transient;
      }
      return {
        ...transient,
        networkManager: {
          ...transient.networkManager,
          editor: {
            ...transient.networkManager.editor,
            tab: action.tab,
          },
        },
      };
    case 'update-network-editor-form':
      if (!transient.networkManager.editor) {
        return transient;
      }
      return {
        ...transient,
        networkManager: {
          ...transient.networkManager,
          editor: {
            ...transient.networkManager.editor,
            form: {
              ...transient.networkManager.editor.form,
              ...action.form,
            },
          },
        },
      };
    case 'history-buffer-loaded':
      return {
        ...transient,
        historyLoadedByBufferId: {
          ...transient.historyLoadedByBufferId,
          [action.bufferId]: true,
        },
        historyHasOlderByBufferId: {
          ...transient.historyHasOlderByBufferId,
          [action.bufferId]: action.hasOlder,
        },
        historyHasNewerByBufferId: action.hasNewer === undefined
          ? transient.historyHasNewerByBufferId
          : {
              ...transient.historyHasNewerByBufferId,
              [action.bufferId]: action.hasNewer,
            },
      };
    case 'set-pinned-messages':
      return {
        ...transient,
        pinnedMessagesLoadedByBufferId: {
          ...transient.pinnedMessagesLoadedByBufferId,
          [action.bufferId]: true,
        },
      };
    case 'replace-message-window':
      return {
        ...transient,
        historyLoadedByBufferId: {
          ...transient.historyLoadedByBufferId,
          [action.bufferId]: true,
        },
        historyHasOlderByBufferId: {
          ...transient.historyHasOlderByBufferId,
          [action.bufferId]: action.hasOlder,
        },
        historyHasNewerByBufferId: {
          ...transient.historyHasNewerByBufferId,
          [action.bufferId]: action.hasNewer,
        },
        messageFocusRequest: action.focusMessageId && action.focusRequestId !== undefined
          ? {
              bufferId: action.bufferId,
              messageId: action.focusMessageId,
              requestId: action.focusRequestId,
            }
          : null,
      };
    case 'remove-messages':
      if (action.cleared && action.bufferId) {
        const id = action.bufferId;
        return withChannelList({
          historyLoadedByBufferId: { ...transient.historyLoadedByBufferId, [id]: true },
          historyHasOlderByBufferId: { ...transient.historyHasOlderByBufferId, [id]: false },
          historyHasNewerByBufferId: { ...transient.historyHasNewerByBufferId, [id]: false },
          pinnedMessagesLoadedByBufferId: { ...transient.pinnedMessagesLoadedByBufferId, [id]: true },
          messageFocusRequest: transient.messageFocusRequest?.bufferId === id ? null : transient.messageFocusRequest,
        });
      }
      return transient.messageFocusRequest
        && action.messageIds.includes(transient.messageFocusRequest.messageId)
        ? { ...withChannelList(), messageFocusRequest: null }
        : withChannelList();
    case 'remove-buffer':
      return {
        ...withChannelList(),
        historyLoadedByBufferId: omitHistoryBuffer(transient.historyLoadedByBufferId, action.bufferId),
        historyHasOlderByBufferId: omitHistoryBuffer(transient.historyHasOlderByBufferId, action.bufferId),
        historyHasNewerByBufferId: omitHistoryBuffer(transient.historyHasNewerByBufferId, action.bufferId),
        pinnedMessagesLoadedByBufferId: omitHistoryBuffer(
          transient.pinnedMessagesLoadedByBufferId,
          action.bufferId,
        ),
        messageFocusRequest: transient.messageFocusRequest?.bufferId === action.bufferId
          ? null
          : transient.messageFocusRequest,
      };
    case 'remove-network':
      if (channelList === transient.channelList) {
        return {
          ...transient,
          historyLoadedByBufferId: {},
          historyHasOlderByBufferId: {},
          historyHasNewerByBufferId: {},
          pinnedMessagesLoadedByBufferId: {},
          messageFocusRequest: null,
        };
      }
      return withChannelList({
        historyLoadedByBufferId: {},
        historyHasOlderByBufferId: {},
        historyHasNewerByBufferId: {},
        pinnedMessagesLoadedByBufferId: {},
        messageFocusRequest: null,
      });
    default:
      return channelList === transient.channelList ? null : withChannelList();
  }
};

const clearReconnectBanner = (banner: Banner) =>
  banner?.id === gatewayReconnectBannerOptions.id ? null : banner;

const omitHistoryBuffer = <T extends Record<string, unknown>>(map: T, bufferId: string) => {
  if (!(bufferId in map)) {
    return map;
  }
  const next = { ...map };
  delete next[bufferId];
  return next;
};
