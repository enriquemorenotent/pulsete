import { isSameIrcIdentifier } from './irc-parser.js';
import { hasNegotiatedCapability } from './irc-capabilities.js';
import { chatDraft, chatPayload } from './irc-message-text.js';
import { createSelfActionMessage, createSelfMessage, sendTrackedRaw } from './irc-connection-io.js';
import { emitMessage, emitStatus } from './irc-emit.js';
import { createChannelReplyContext, createMessageReplyContext, createNickReplyContext } from './irc-reply-context.js';
import type { SendReceipt } from './irc-reply-context-types.js';
import type { IrcConnectionState } from './irc-types.js';

const isCommandLikeMessage = (text: string) => text.trimStart().startsWith('!');

export const join = (connection: IrcConnectionState, channel: string, sourceTarget = 'server', options: { visiblePending?: boolean } | string = {}) => {
  if (!connection.lifecycle.connected) {
    emitStatus(connection, connection.lifecycle.socket ? 'Still connecting to server' : 'Not connected', 'error', sourceTarget);
    return false;
  }
  if (!connection.sendRaw(`JOIN ${channel}`, sourceTarget)) {
    return false;
  }
  const visiblePending = typeof options === 'string' ? false : options.visiblePending ?? false;
  connection.setChannelSession(channel, 'joining', { sourceTarget, visiblePending });
  return true;
};

export const part = (connection: IrcConnectionState, channel: string, reason = 'Leaving', sourceTarget = channel) => {
  if (connection.getChannelSession(channel)?.phase === 'joined') {
    connection.setChannelSession(channel, 'leaving', { sourceTarget, visiblePending: false });
  }
  return sendTrackedRaw(connection, `PART ${channel} :${reason}`, sourceTarget, createChannelReplyContext(sourceTarget, channel, 'part'));
};

export const say = (
  connection: IrcConnectionState, target: string, text: string, sourceTarget = target, receipt?: SendReceipt,
) => sendChatMessage(connection, target, text, sourceTarget, false, receipt);

export const action = (
  connection: IrcConnectionState, target: string, text: string, sourceTarget = target, receipt?: SendReceipt,
) => sendChatMessage(connection, target, text, sourceTarget, true, receipt);

const sendChatMessage = (
  connection: IrcConnectionState, target: string, text: string, sourceTarget: string, action: boolean, receipt?: SendReceipt,
) => {
  const { capabilities, serverSupport } = connection.lifecycle;
  const waitForReply = hasNegotiatedCapability(capabilities, 'echo-message')
    || (!!receipt && hasNegotiatedCapability(capabilities, 'labeled-response'));
  const self = (action ? createSelfActionMessage : createSelfMessage)(connection, target, text);
  const local = isSameIrcIdentifier(sourceTarget, target, serverSupport.rules.caseMapping);
  const retryDraft = chatDraft(target, text, action, local);
  const context = createMessageReplyContext(sourceTarget, target, waitForReply ? undefined : self.id,
    'PRIVMSG', !action && isCommandLikeMessage(text), retryDraft);
  if (waitForReply) context.pendingMessage = self;
  context.receipt = receipt;
  const payload = chatPayload(text, action);
  if (sendTrackedRaw(connection, `PRIVMSG ${target} :${payload}`, sourceTarget, context) && !waitForReply) {
    emitMessage(connection, self, receipt?.id);
    receipt?.settle('confirmed');
  }
};

export const setNick = (connection: IrcConnectionState, nick: string, sourceTarget = 'server') => {
  if (!connection.lifecycle.connected) {
    emitStatus(connection, connection.lifecycle.socket ? 'Still connecting to server' : 'Not connected', 'error', sourceTarget);
    return false;
  }
  return sendTrackedRaw(connection, `NICK ${nick}`, sourceTarget, createNickReplyContext(sourceTarget, nick));
};
