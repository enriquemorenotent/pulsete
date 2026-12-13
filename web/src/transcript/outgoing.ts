import type { BufferState } from '../../../shared/protocol-chat.js';
import type { OutgoingMessage } from '../../../shared/protocol-preferences.js';
import type { ChatTranscriptModel, TranscriptMessage } from './model.js';
import { appendChatTranscriptMessages } from './model-update.js';

// Keep temporary rows outside the history window, unread calculations and
// incremental transcript cache. Only the newest line carries the shared spinner.
export function appendSendingRows(
  model: ChatTranscriptModel,
  buffer: BufferState | null,
  outgoing?: readonly OutgoingMessage[],
  selfNick?: string,
) {
  const pending = outgoing?.filter(item => item.state === 'sending');
  if (!buffer || !pending?.length) return model;

  const messages = pending.map((item, index): TranscriptMessage => ({
    id: `outgoing:${item.id}`,
    bufferId: buffer.id,
    networkId: buffer.networkId,
    target: item.target,
    nick: selfNick || 'You',
    body: item.target === buffer.target ? item.body : `To ${item.target} · ${item.body}`,
    kind: item.kind === 'action' ? 'action' : 'line',
    ts: item.createdAt,
    self: true,
    sending: { since: pending[0].createdAt, count: pending.length, latest: index === pending.length - 1 },
  }));
  return appendChatTranscriptMessages(model, {
    messages,
    listKind: 'chat',
    mutedNicks: [],
    firstUnreadDividerIndex: null,
    unreadDividerKey: '',
  }, 0);
}
