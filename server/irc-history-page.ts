import { isSameIrcIdentifier } from '../shared/irc-identifiers.js';
import { isServerChannel } from '../shared/irc-server-rules.js';
import { resolveNetworkUserIdentity } from '../shared/user-identity.js';
import type { HistoryTarget } from './history-recovery.js';
import type { IrcLifecycleContext } from './irc-contexts.js';
import { createMessage } from './irc-handle-line-helpers.js';
import { parseServerTimeTag, resolveTaggedMessageId } from './irc-message-tags.js';
import { parsePrefixIdentity, stripCtcp, type ParsedLine } from './irc-parser.js';
import type { MessageInput } from './storage-types.js';

export type HistoryJob =
  | { kind: 'targets'; before: number; since: number }
  | { kind: 'messages'; target: string; since?: number; previous?: HistoryTarget; before?: string; fallback?: string };

type Row = { ts: number | null; msgid?: string; message?: MessageInput };
export type HistoryBatch = {
  id: string;
  end: boolean;
  rows: Row[];
  targets: { target: string; ts: number }[];
  incomplete: boolean;
};

// Both target names and opaque IDs can originate on the wire. Never turn
// spaces, line breaks, target lists or trailing parameters into commands.
export const safeHistoryToken = (token: string) => Boolean(token)
  && !/[\s,\u0000-\u001f\u007f]/u.test(token) && !token.startsWith(':') && token !== '*';

const timestamp = (ts: number) => 'timestamp=' + new Date(ts).toISOString();

export const historyCommand = (job: HistoryJob, limit: number) => {
  if (job.kind === 'targets') return ['CHATHISTORY', 'TARGETS', timestamp(job.before), timestamp(job.since), limit].join(' ');
  return ['CHATHISTORY', job.before ? 'BEFORE' : 'LATEST', job.target, job.before ?? '*', limit].join(' ');
};

export const collectHistoryLine = (connection: IrcLifecycleContext, batch: HistoryBatch, job: HistoryJob,
  line: ParsedLine, previousNick?: string) => {
  const { tags, command, params, prefix } = line;
  if (Object.hasOwn(tags, 'draft/chathistory-context') || Object.hasOwn(tags, 'chathistory-context')) return;
  if (batch.rows.length + batch.targets.length >= 200) {
    batch.incomplete = true;
    return;
  }
  if (job.kind === 'targets') {
    const target = params[1] ?? '';
    const ts = Date.parse(params[2] ?? '');
    if (command !== 'CHATHISTORY' || params[0] !== 'TARGETS' || !safeHistoryToken(target) || !Number.isFinite(ts)) {
      batch.incomplete = true;
    } else {
      batch.targets.push({ target, ts });
    }
    return;
  }
  // Playback is data, never a new DCC offer, auth reply or channel event.
  if (command !== 'PRIVMSG' && command !== 'NOTICE') return;
  const { target } = job;
  const { rules } = connection.lifecycle.serverSupport;
  const { nick, username, host } = parsePrefixIdentity(prefix);
  const same = (value: string | null, other: string) => isSameIrcIdentifier(value, other, rules.caseMapping);
  const rawTarget = params[0] ?? '';
  const channel = isServerChannel(target, rules);
  const ts = parseServerTimeTag(tags);
  const msgid = tags.msgid?.trim() || undefined;
  const row: Row = { ts, msgid };
  batch.rows.push(row);
  const payload = params[1] ?? '';
  const ctcp = stripCtcp(payload);
  if (ctcp !== null && !ctcp.startsWith('ACTION ')) return;
  if (!nick || !rawTarget || channel !== isServerChannel(rawTarget, rules) || (channel && !same(rawTarget, target))) {
    batch.incomplete = true;
    return;
  }
  // Private history also contains outgoing messages, sometimes addressed to
  // a previous nickname. The batch identifies the peer, not the current nick.
  const self = channel
    ? [connection.lifecycle.currentNick, previousNick].some(own => own && same(nick, own))
    : same(rawTarget, target);
  if (!channel && !self && !same(nick, target)) {
    batch.incomplete = true;
    return;
  }
  row.message = createMessage(connection, {
    id: resolveTaggedMessageId(connection.profile.id, msgid),
    nick, target, self, historical: true, ts: ts ?? undefined,
    senderIdentity: resolveNetworkUserIdentity({ nick, account: tags.account, username, host }),
    body: ctcp ? ctcp.slice('ACTION '.length) : payload,
    kind: command === 'NOTICE' ? 'notice' : ctcp ? 'action' : 'line',
  });
};

export const finishMessagePage = (job: Extract<HistoryJob, { kind: 'messages' }>, batch: HistoryBatch,
  references: string[]) => {
  const { rows } = batch;
  const since = job.since;
  const anchor = job.previous;
  const knownIndex = anchor?.id ? rows.findIndex(row => row.message?.id === anchor.id) : -1;
  const first = rows.reduce<Row | undefined>((oldest, row) =>
    !oldest || (row.ts !== null && row.ts < (oldest.ts ?? Infinity)) ? row : oldest, undefined);
  const messages: MessageInput[] = [];
  let incomplete = batch.incomplete;
  const anchorValid = anchor?.ts != null && since !== undefined && anchor.ts <= since;
  for (const [index, row] of rows.entries()) {
    if (!row.message) continue;
    if (since !== undefined) {
      // A server without timestamps can still identify a gap by returning
      // the previous message ID. Never mark an undated backlog unread.
      if (row.ts === null) {
        if (!anchorValid || knownIndex < 0 || !row.msgid) { incomplete = true; continue; }
        if (index <= knownIndex) continue;
      } else if (row.ts < since || (anchorValid && row.ts === anchor.ts && index <= knownIndex)) continue;
    }
    messages.push(row.message);
  }
  // The checkpoint can share a millisecond with more than one message.
  // Use an ID to keep paging through that boundary when possible.
  const canPageById = !!first?.msgid && safeHistoryToken(first.msgid) && references.includes('msgid');
  const done = since === undefined || (anchorValid && knownIndex >= 0)
    || (first?.ts != null && (first.ts < since || (first.ts === since && (batch.end || !canPageById))));
  if (done) return { messages, incomplete };
  // An end marker means the server has no older data. If it never reached a
  // known pre-disconnect message, retention may have cut off part of the gap.
  // TARGETS advertised a recent message for a newly discovered peer. An
  // empty initial reply for that peer also means the gap was not filled.
  if (!first && !anchor && !job.before) return { messages, incomplete: true };
  if (!first || batch.end) return { messages, incomplete: incomplete || anchorValid };
  const time = first.ts !== null && references.includes('timestamp') ? timestamp(first.ts) : undefined;
  const before = canPageById ? 'msgid=' + first.msgid : time;
  if (!before || job.before === before) return { messages, incomplete: true };
  return { messages, incomplete, next: { ...job, before, fallback: canPageById ? time : undefined } };
};
