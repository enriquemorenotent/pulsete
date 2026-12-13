import { emitMessage } from './irc-emit.js';
import { parseDccOffer } from './dcc-protocol.js';
import { handleNickservAutoJoinMessage } from './irc-auth.js';
import { isChatHistoryBatchMessage } from './irc-history.js';
import { isServiceNick } from './irc-services.js';
import { parseServerTimeTag, resolveTaggedMessageId, type IrcMessageTags } from './irc-message-tags.js';
import { isChannelTarget, isSameIrcIdentifier, parsePrefixIdentity, stripCtcp } from './irc-parser.js';
import { createMessage, isSelfNick } from './irc-handle-line-helpers.js';
import type { IrcMessageEventContext } from './irc-contexts.js';
import { resolveNetworkUserIdentity } from '../shared/user-identity.js';
import { resolveIrcCloudAvatarId } from '../shared/irccloud-avatar.js';

export const handleTextMessage = (
  connection: IrcMessageEventContext,
  command: 'PRIVMSG' | 'NOTICE' | 'TAGMSG',
  params: string[],
  nick: string | null,
  sourceIsUser: boolean,
  prefix: string | null,
  tags: IrcMessageTags,
  replyLabel: string | null,
) => {
  const historical = isChatHistoryBatchMessage(connection, tags.batch);
  const ownMessage = !historical && isSameIrcIdentifier(nick, connection.lifecycle.currentNick,
    connection.lifecycle.serverSupport.rules.caseMapping);
  if (ownMessage && replyLabel && command !== 'PRIVMSG') {
    connection.consumeReplyContext(command, params, nick, params[0], replyLabel);
  }
  if (command === 'TAGMSG') {
    return;
  }
  const rawTarget = params[0] ?? 'server';
  // A /msg to a channel we haven't joined can still have a valid self echo.
  // Only a matching live receipt may bypass the untracked-channel filter.
  const echo = ownMessage && command === 'PRIVMSG'
    ? connection.consumeReplyContext(command, params, nick, rawTarget, replyLabel)
    : null;
  const receipt = echo?.kind === 'message' && echo.action?.state === 'confirmed' ? echo.receipt : undefined;
  const channel = isChannelTarget(rawTarget, connection.lifecycle.serverSupport.rules);
  const trackedChannel = channel ? connection.resolveTrackedChannel(rawTarget) : null;
  if (channel && !trackedChannel && !receipt) {
    return;
  }
  const payload = params[1] ?? '';
  const ctcp = stripCtcp(payload);
  const isDirectTarget = !channel && isSelfNick(connection, rawTarget);
  const isDirectCtcp = isDirectTarget && ctcp !== null && !ctcp.startsWith('ACTION ');
  const isDirectServiceMessage = isDirectTarget && !!nick && isServiceNick(nick);
  const isDirectUserNotice =
    isDirectTarget && command === 'NOTICE' && sourceIsUser && !!nick && !isDirectServiceMessage;
  const directNoticeReplyContext =
    !historical && isDirectTarget && command === 'NOTICE' && sourceIsUser && !!nick
      ? connection.consumeReplyContext(command, params, nick, rawTarget, replyLabel)
      : null;
  const replyTarget =
    directNoticeReplyContext
    && directNoticeReplyContext.kind === 'message'
    && (!isDirectServiceMessage || directNoticeReplyContext.outboundCommand === 'PRIVMSG')
      ? directNoticeReplyContext.sourceTarget
      : null;
  const target = isDirectTarget
    ? (
        replyTarget
        ?? (
          isDirectUserNotice
            ? nick
            : (command === 'NOTICE' || isDirectCtcp || isDirectServiceMessage ? 'server' : nick ?? rawTarget)
        )
      )
    : trackedChannel ?? rawTarget;
  const isAction = ctcp?.startsWith('ACTION ') ?? false;
  const actionBody = isAction && ctcp ? ctcp.slice('ACTION '.length) : null;
  const body = actionBody !== null
    ? actionBody
    : isDirectCtcp
      ? `<${ctcp}>`
      : payload;
  const prefixIdentity = parsePrefixIdentity(prefix);
  const senderIdentity = resolveNetworkUserIdentity({
    nick,
    account: tags.account,
    username: prefixIdentity.username,
    host: prefixIdentity.host,
  });
  const ircCloudAvatarId = isDirectTarget && !isSelfNick(connection, nick)
    ? resolveIrcCloudAvatarId(prefixIdentity)
    : null;
  if (isDirectCtcp && /^DCC +SEND(?: |$)/i.test(ctcp)) {
    const offer = parseDccOffer(ctcp);
    if (offer && command === 'PRIVMSG' && !historical && sourceIsUser && nick && !isSelfNick(connection, nick)) {
      connection.handlers.onEvent({ type: 'dcc-offer', networkId: connection.profile.id, nick, identity: senderIdentity, offer });
    }
    return;
  }
  const serverTime = parseServerTimeTag(tags);
  const message = createMessage(connection, {
    id: resolveTaggedMessageId(connection.profile.id, tags.msgid),
    target,
    nick,
    senderIdentity,
    ...(ircCloudAvatarId ? { ircCloudAvatarId } : {}),
    body,
    kind: command === 'NOTICE' ? 'notice' : isAction ? 'action' : 'line',
    self: isSelfNick(connection, nick),
    historical,
    ts: serverTime ?? undefined,
  });
  const replay = !historical && !tags.msgid && serverTime !== null && connection.history.session?.consumeReplay(message);
  if (!replay) emitMessage(connection, message, receipt?.id);
  receipt?.settle('confirmed');
  if (replay) return;
  if (!historical && prefix && handleNickservAutoJoinMessage(connection, rawTarget, nick, payload)) {
    connection.history.session?.discover();
  }
};
