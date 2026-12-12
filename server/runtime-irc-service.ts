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

type RuntimeIrcServiceOptions = {
  connectionManager: RuntimeConnectionManager;
  conversations: Pick<RuntimeConversationStore, 'getBuffer' | 'getBufferByTarget' | 'getChannelByName'>;
  networks: Pick<RuntimeNetworkStore, 'get'> & Partial<Pick<RuntimeNetworkStore, 'getServerRules'>>;
};


export class RuntimeIrcService {
  constructor(private readonly options: RuntimeIrcServiceOptions) {}

  join(networkId: string, channel: string, sourceBufferId?: string) {
    requireStoredNetwork(this.options.networks, networkId);
    const normalizedChannel = normalizeChannelTarget(channel, this.options.networks.getServerRules?.(networkId));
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
    const normalizedChannel = normalizeChannelTarget(channel, this.options.networks.getServerRules?.(networkId));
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
    const network = requireStoredNetwork(this.options.networks, networkId);
    const normalizedTarget = normalizeMessageTarget(target, this.options.networks.getServerRules?.(networkId));
    const normalizedBody = normalizeMessageBody(body);
    assertNotSelfPrivateMessageTarget(
      normalizedTarget,
      network,
      this.options.connectionManager.getConnectionState(networkId)?.nick ?? null,
      this.options.networks.getServerRules?.(networkId)?.caseMapping,
    );
    const connection = this.options.connectionManager.getConnection(networkId);
    const replyTarget = this.resolveReplyTarget(networkId, sourceBufferId, normalizedTarget);
    kind === 'action'
      ? connection.action(normalizedTarget, normalizedBody, replyTarget)
      : connection.say(normalizedTarget, normalizedBody, replyTarget);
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
