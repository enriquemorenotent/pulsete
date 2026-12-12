import type { IrcServerRules } from '../shared/irc-server-rules.js';
import type { OutgoingAction } from './irc-outgoing-actions.js';
import type { MessageInput } from './storage-types.js';

export type SendReceipt = {
  readonly id: string | undefined;
  begin(): void;
  settle(outcome: 'confirmed' | 'unknown' | 'failed'): void;
};
export type ChannelReplyOperation = 'join' | 'part' | 'topic-set' | 'topic-query' | 'topic-metadata' | 'names';

type PendingReplyBase = {
  rules?: IrcServerRules;
  action?: OutgoingAction;
  expiresAt: number;
  label?: string;
  background?: boolean;
};

type MessageReplyCompletion = 'single' | 'burst';

export type PendingReplyContext =
  | (PendingReplyBase & {
      kind: 'message';
      sourceTarget: string;
      target: string;
      outboundCommand: 'PRIVMSG' | 'NOTICE';
      commandLike: boolean;
      completion: MessageReplyCompletion;
      maxExpiresAt?: number;
      replyNick?: string | null;
      optimisticMessageId?: string;
      retryDraft?: string;
      pendingMessage?: MessageInput;
      receipt?: SendReceipt;
    })
  | (PendingReplyBase & { kind: 'who'; sourceTarget: string; target: string })
  | (PendingReplyBase & { kind: 'whois'; sourceTarget: string; nick: string })
  | (PendingReplyBase & { kind: 'raw-target'; sourceTarget: string; command: 'MODE'; target: string })
  | (PendingReplyBase & { kind: 'raw-list'; sourceTarget: string })
  | (PendingReplyBase & { kind: 'channel-list'; requestId: string })
  | (PendingReplyBase & {
      kind: 'channel';
      sourceTarget: string;
      channel: string;
      operation: ChannelReplyOperation;
      failedJoinBufferId?: string;
      requestedTopic?: string;
    })
  | (PendingReplyBase & { kind: 'nick'; sourceTarget: string; requestedNick: string })
  | (PendingReplyBase & { kind: 'ison'; sourceTarget: string })
  | (PendingReplyBase & { kind: 'friend-presence-ison'; snapshotId: number });

export const replyContextTtlMs = 15_000;
export const commandReplyBurstIdleMs = 1_500;

// Keep a bounded set until disconnect for late labels and exact self echoes.
export const canRetainLateReply = (context: PendingReplyContext) =>
  context.kind === 'message' && !!(context.label || context.pendingMessage) && context.action?.state === 'unknown';
