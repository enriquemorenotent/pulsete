import { isSameIrcIdentifier } from '../../shared/irc-identifiers.js';
import type { Action, AppDomainState, State } from './app-types.js';
import { buildConversationModel, selectionFor } from './conversation-model.js';

export const resolveNextSelection = (
  previous: State,
  domain: AppDomainState,
  action: Action,
) => {
  const selection = action.type === 'select' ? action.selection : previous.transient.selection;
  let conversation: ReturnType<typeof buildConversationModel> | null = null;
  const getConversation = () => {
    if (conversation) {
      return conversation;
    }
    conversation = buildConversationModel({
      buffers: domain.buffers,
      channels: domain.channels,
      pendingChannels: domain.pendingChannels,
      networkStates: domain.networkStates,
    });
    return conversation;
  };

  switch (action.type) {
    case 'switch-network':
      if (!domain.networks.some((network) => network.id === action.networkId && network.workspaceOpen)) {
        return selection;
      }
      return getConversation().normalizeSelection(
        domain.networks,
        previous.transient.lastSelectionByNetworkId[action.networkId] ?? null,
        action.networkId,
      );
    case 'snapshot': {
      // Only a new window needs the saved selection. Later snapshots must
      // leave navigation in this window alone, even if another tab moved.
      if (previous.domain.phase === 'loading' && domain.preferences.resumeSession && action.snapshot.resumeBufferId) {
        return getConversation().normalizeSelection(domain.networks, {
          kind: 'buffer', bufferId: action.snapshot.resumeBufferId,
        });
      }
      return getConversation().normalizeSelection(domain.networks, previous.transient.selection);
    }
    case 'upsert-buffer':
      if (action.onlyIfOpen && !domain.buffers.some((buffer) => buffer.id === action.buffer.id)) {
        return selection;
      }
      if (
        previous.transient.selection?.kind === 'pending-channel'
        && previous.transient.selection.networkId === action.buffer.networkId
        && action.buffer.kind === 'channel'
        && isSameIrcIdentifier(previous.transient.selection.channel, action.buffer.target, domain.networkStates[action.buffer.networkId]?.serverRules?.caseMapping)
      ) {
        return selectionFor(action.buffer);
      }
      return selection;
    case 'remove-pending-channel':
      if (
        previous.transient.selection?.kind !== 'pending-channel'
        || previous.transient.selection.networkId !== action.networkId
        || !isSameIrcIdentifier(previous.transient.selection.channel, action.channel, domain.networkStates[action.networkId]?.serverRules?.caseMapping)
      ) {
        return selection;
      }
      return (
        selectionFor(getConversation().findChannelBuffer(action.networkId, action.channel))
        ?? getConversation().fallbackSelection(domain.networks, action.networkId)
      );
    case 'remove-buffer':
      if (
        previous.transient.selection?.kind === 'buffer'
        && previous.transient.selection.bufferId === action.bufferId
      ) {
        const replacement = action.replacementBufferId && getConversation().findBufferById(action.replacementBufferId);
        if (replacement && replacement.networkId === action.networkId) return selectionFor(replacement);
        return getConversation().fallbackSelection(domain.networks, action.networkId);
      }
      return selection;
    case 'gateway-disconnected':
      return getConversation().normalizeSelection(domain.networks, previous.transient.selection);
    case 'network-state':
      return action.phase === 'connected'
        ? selection
        : getConversation().normalizeSelection(domain.networks, previous.transient.selection, action.networkId);
    case 'remove-network':
      return getConversation().normalizeSelection(domain.networks, previous.transient.selection);
    default:
      return domain === previous.domain
        ? selection
        : getConversation().normalizeSelection(domain.networks, selection);
  }
};
