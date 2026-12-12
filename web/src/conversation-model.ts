import type { BufferState, NetworkProfile } from '../../shared/protocol-chat.js';
import { getWorkspaceNetworks } from './workspace-helpers.js';
import { buildConversationIndex, type ConversationIndex } from './conversation-selectors.js';
import type { SelectedBuffer } from './workspace-types.js';

type ConversationState = Parameters<typeof buildConversationIndex>[0];

export type ConversationModel = ConversationIndex & {
  fallbackSelection: (networks: NetworkProfile[], preferredNetworkId?: string | null) => SelectedBuffer | null;
  normalizeSelection: (
    networks: NetworkProfile[],
    selection: SelectedBuffer | null,
    preferredNetworkId?: string | null
  ) => SelectedBuffer | null;
  selectDefaultBuffer: (networks: NetworkProfile[]) => SelectedBuffer | null;
};

export const selectionFor = (buffer: BufferState | null): SelectedBuffer | null =>
  buffer ? { kind: 'buffer', bufferId: buffer.id } : null;

export const buildConversationModel = (state: ConversationState): ConversationModel => {
  const index = buildConversationIndex(state);

  const getSelectionNetworkId = (selection: SelectedBuffer | null) => {
    if (!selection) {
      return null;
    }
    if (selection.kind === 'pending-channel') {
      return selection.networkId;
    }
    return index.findBufferById(selection.bufferId)?.networkId ?? null;
  };

  const selectDefaultBuffer = (networks: NetworkProfile[]) => {
    const network = getWorkspaceNetworks(networks)[0];
    return selectionFor(network ? index.findServerBuffer(network.id) : null);
  };

  const fallbackSelection = (networks: NetworkProfile[], preferredNetworkId?: string | null) =>
    selectionFor(preferredNetworkId ? index.findServerBuffer(preferredNetworkId) : null) ?? selectDefaultBuffer(networks);

  const normalizeSelection = (
    networks: NetworkProfile[],
    selection: SelectedBuffer | null,
    preferredNetworkId?: string | null
  ) => {
    const networkId = getSelectionNetworkId(selection);
    if (selection && networks.some(network => network.id === networkId && network.workspaceOpen)) {
      if (selection.kind === 'buffer') {
        return selection;
      }
      // The join may have completed while another conversation was selected.
      const joined = index.findChannelBuffer(selection.networkId, selection.channel);
      if (joined) {
        return selectionFor(joined);
      }
      if (index.findPendingChannel(selection.networkId, selection.channel)) {
        return selection;
      }
    }
    return fallbackSelection(networks, preferredNetworkId ?? networkId);
  };

  return {
    ...index,
    fallbackSelection,
    normalizeSelection,
    selectDefaultBuffer,
  };
};
