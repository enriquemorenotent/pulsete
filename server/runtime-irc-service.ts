import { badRequest } from './app-error.js';
import {
  normalizeChannelTarget,
  normalizeMessageBody,
  normalizeMessageTarget,
  normalizeRawCommand,
} from './irc-validate.js';
import type { RuntimeConnectionManager } from './runtime-connection-manager.js';
import { requireStoredNetwork } from './runtime-network-guard.js';
import { assertNotSelfPrivateMessageTarget } from './runtime-self-target.js';
import type { RuntimeConversationStore, RuntimeNetworkStore } from './runtime-store.js';
import { parseRawIrcClientCommand } from '../shared/irc-client-command.js';
import { isSameIrcIdentifier } from '../shared/irc-identifiers.js';
import { isServerChannel } from '../shared/irc-server-rules.js';
import { resolveNetworkAuthTarget } from '../shared/network-model.js';
import type { ClientMessage, ServerMessage } from '../shared/protocol-messages.js';
import { isServiceNick, serviceNickFromTarget } from './irc-services.js';
import { chatDraft } from './irc-message-text.js';
import type { SendReceipt } from './irc-reply-context-types.js';
import type { StorageDraftsRepository } from './storage-drafts-repository.js';

type RuntimeIrcServiceOptions = {
  connectionManager: RuntimeConnectionManager;
  conversations: Pick<RuntimeConversationStore, 'getBuffer' | 'getBufferByTarget' | 'getChannelByName' | 'getServerBuffer'>;
  networks: Pick<RuntimeNetworkStore, 'get' | 'getServerRules'>;
  drafts: StorageDraftsRepository;
  publish: (message: ServerMessage) => void;
};


export class RuntimeIrcService {
  constructor(private readonly options: RuntimeIrcServiceOptions) {}

  join(networkId: string, channel: string, sourceBufferId?: string) {
    requireStoredNetwork(this.options.networks, networkId);
    const normalizedChannel = normalizeChannelTarget(channel, this.options.networks.getServerRules(networkId));
    const existingBuffer = this.options.conversations.getBufferByTarget(networkId, normalizedChannel);
    const existingChannel = this.options.conversations.getChannelByName(networkId, normalizedChannel);
    const connection = this.options.connectionManager.getConnection(networkId);
    connection.join(
      normalizedChannel,
      this.resolveReplyTarget(networkId, sourceBufferId),
      { visiblePending: !(existingBuffer?.kind === 'channel' || existingChannel) }
    );
  }

  part(networkId: string, channel: string, sourceBufferId?: string) {
    requireStoredNetwork(this.options.networks, networkId);
    const normalizedChannel = normalizeChannelTarget(channel, this.options.networks.getServerRules(networkId));
    const connection = this.options.connectionManager.getConnection(networkId);
    connection.part(
      normalizedChannel,
      'Leaving',
      this.resolveReplyTarget(networkId, sourceBufferId, normalizedChannel)
    );
  }

  sendMessage(
    networkId: string,
    target: string,
    body: string,
    kind: 'message' | 'action' = 'message',
    sourceBufferId?: string,
  ) {
    this.sendChat(networkId, target, body, kind, sourceBufferId);
  }

  private sendChat(
    networkId: string, target: string, body: string, kind: 'message' | 'action',
    sourceBufferId?: string, previousId?: string,
  ) {
    const network = requireStoredNetwork(this.options.networks, networkId);
    const rules = this.options.networks.getServerRules(networkId);
    const normalizedTarget = normalizeMessageTarget(target, rules);
    const normalizedBody = normalizeMessageBody(body);
    assertNotSelfPrivateMessageTarget(
      normalizedTarget,
      network,
      this.options.connectionManager.getConnectionState(networkId)?.nick ?? null,
      rules.caseMapping,
    );
    const connection = this.options.connectionManager.getConnection(networkId);
    const replyTarget = this.resolveReplyTarget(networkId, sourceBufferId, normalizedTarget);
    const capabilities = connection.lifecycle.capabilities.negotiated;
    const service = serviceNickFromTarget(normalizedTarget);
    const auth = serviceNickFromTarget(resolveNetworkAuthTarget(network.authTarget));
    const canConfirm = capabilities.has('echo-message') || capabilities.has('labeled-response');
    let receipt: SendReceipt | undefined;
    // Keep service commands (including authentication secrets) out of the outbox.
    if ((canConfirm || previousId) && !isServiceNick(service) && !isSameIrcIdentifier(service, auth, rules.caseMapping)) {
      const { conversations, drafts } = this.options;
      const destination = conversations.getBufferByTarget(networkId, normalizedTarget);
      const source = conversations.getBufferByTarget(networkId, replyTarget)
        ?? destination ?? conversations.getServerBuffer(networkId);
      if (source) {
        let id: string | undefined;
        receipt = {
          get id() { return id; },
          begin: () => {
            id = drafts.outgoing.begin({
              bufferId: source.id, targetBufferId: destination?.id ?? null,
              target: normalizedTarget, body: normalizedBody, kind,
            }, previousId);
            if (previousId) connection.replyTracker.forgetUnconfirmed(previousId);
            this.publishDraft(source.id);
          },
          settle: outcome => {
            const bufferId = id && drafts.outgoing.settle(id, outcome);
            if (bufferId) this.publishDraft(bufferId);
          },
        };
      }
    }
    if (previousId && !receipt) throw badRequest('The original conversation is no longer available.');
    kind === 'action'
      ? connection.action(normalizedTarget, normalizedBody, replyTarget, receipt)
      : connection.say(normalizedTarget, normalizedBody, replyTarget, receipt);
  }

  resolveMessage({ bufferId, id, action }: Extract<ClientMessage, { type: 'message.resolve' }>) {
    const { drafts, conversations, networks, connectionManager } = this.options;
    const pending = drafts.outgoing.unconfirmed(bufferId, id);
    const source = conversations.getBuffer(bufferId);
    if (!pending || !source) throw badRequest('This message is no longer awaiting a decision.');
    const connection = connectionManager.connections.get(source.networkId);
    if (action === 'dismiss') {
      drafts.outgoing.settle(id, 'dismissed');
      connection?.replyTracker.forgetUnconfirmed(id);
      this.publishDraft(bufferId);
      return;
    }
    const { networkId } = source;
    const { target, body, kind, targetBufferId } = pending;
    const rules = networks.getServerRules(networkId);
    if (source.queryTargetAvailable === false || (targetBufferId
      && conversations.getBufferByTarget(networkId, target)?.id !== targetBufferId)) {
      throw badRequest('The recipient has changed. Check the conversation before sending again.');
    }
    if (action === 'edit') {
      const local = isSameIrcIdentifier(source.target, target, rules.caseMapping);
      const text = chatDraft(target, body, kind === 'action', local);
      if (!text) throw badRequest('Open the original conversation before editing this action.');
      drafts.outgoing.edit(bufferId, id, text);
      connection?.replyTracker.forgetUnconfirmed(id);
      this.publishDraft(bufferId);
      return;
    }
    if (!connection?.lifecycle.connected || !connection.lifecycle.socket) {
      throw badRequest('Reconnect before retrying this message.');
    }
    if (isServerChannel(target, rules) && connection.getChannelSession(target)?.phase !== 'joined') {
      throw badRequest(`Rejoin ${target} before retrying this message.`);
    }
    this.sendChat(networkId, target, body, kind, bufferId, id);
  }

  private publishDraft(bufferId: string) {
    const draft = this.options.drafts.get(bufferId);
    this.options.publish(draft ? { type: 'draft.upsert', draft } : { type: 'draft.remove', bufferId });
  }

  sendRaw(networkId: string, raw: string, sourceBufferId?: string) {
    const normalizedRaw = normalizeRawCommand(raw);
    const connection = this.options.connectionManager.getConnection(networkId);
    const replyTarget = this.resolveReplyTarget(networkId, sourceBufferId);
    const parsed = parseRawIrcClientCommand(normalizedRaw);
    if (parsed?.name === 'nick') {
      const nextNick = parsed.args[0];
      if (nextNick) {
        connection.lifecycle.socket
          ? connection.setNick(nextNick, replyTarget)
          : connection.sendRaw(normalizedRaw, replyTarget);
        return;
      }
    }
    if (parsed?.name === 'quit') {
      connection.lifecycle.socket || connection.lifecycle.reconnectTimer
        ? connection.disconnect(normalizedRaw.trim())
        : connection.sendRaw(normalizedRaw, replyTarget);
      return;
    }
    connection.sendClientRaw(normalizedRaw, replyTarget);
  }
  private resolveReplyTarget(networkId: string, sourceBufferId?: string, fallbackTarget = 'server') {
    if (!sourceBufferId) {
      return fallbackTarget;
    }
    const buffer = this.options.conversations.getBuffer(sourceBufferId);
    if (buffer?.networkId === networkId && buffer.queryTargetAvailable === false) {
      throw badRequest('This nickname now belongs to a different person. Open their current conversation to send a message.');
    }
    return buffer?.networkId === networkId ? buffer.target : fallbackTarget;
  }
}
