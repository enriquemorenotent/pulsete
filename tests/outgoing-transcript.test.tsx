import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OutgoingMessage } from '../shared/protocol-preferences.js';
import { createAppStore } from '../web/src/app-store.js';
import { ChatPaneMessageList } from '../web/src/ChatPaneMessageList.js';
import { createServerMessageBridge } from '../web/src/server-message-bridge.js';
import { makeBuffer, makeMessage } from './chat-pane.test.fixtures.js';

const buffer = makeBuffer();
const attempt = (id: string): OutgoingMessage => ({
  id, target: buffer.target, body: 'Same text', state: 'sending', kind: 'message', createdAt: 1,
});

test('a confirmed line replaces just its attempt in a single render even if the server changed its text', () => {
  const store = createAppStore();
  const bridge = createServerMessageBridge(store);
  const first = attempt('first');
  const second = attempt('second');
  const draft = { bufferId: buffer.id, networkId: buffer.networkId, body: 'Next draft', updatedAt: 2 };
  bridge.applySocketMessage({ type: 'draft.upsert', draft: { ...draft, outgoing: [first, second] } });
  const frames: unknown[] = [];
  store.subscribe(() => {
    const { drafts, messages } = store.getState().domain;
    frames.push({ drafts, messages: messages[buffer.id] });
  });
  const message = makeMessage({ self: true, body: 'Server version' });
  bridge.applySocketMessage({ type: 'message.append', message, outgoingId: second.id });
  assert.deepEqual(frames, [{ drafts: [{ ...draft, outgoing: [first] }], messages: [message] }]);
});

test('temporary rows show actions and explicit recipients only in the live transcript', () => {
  const outgoing: OutgoingMessage[] = [
    { ...attempt('one'), kind: 'action', body: 'waves' },
    { ...attempt('two'), target: 'Alice', body: 'hello' },
    { ...attempt('three'), state: 'unconfirmed', body: 'needs a decision' },
  ];
  const render = (hasNewerHistory: boolean) => renderToStaticMarkup(
    <ChatPaneMessageList selectedBuffer={buffer} messages={[]} outgoing={outgoing} selfNick="tester"
      mutedNicks={[]} emptyBody="No history" mode="colors" listKind="chat" hasNewerHistory={hasNewerHistory}
      canPinMessages onSetMessagePinned={async () => true} onOpenChannel={() => {}} />,
  );
  const live = render(false);
  assert.match(live, /tester.*italic.*waves/);
  assert.match(live, /To Alice · hello/);
  assert.equal(live.match(/data-message-delivery="sending"/g)?.length, 2);
  assert.equal(live.match(/role="status"/g)?.length, 1);
  assert.doesNotMatch(live, /Pin message|needs a decision/);
  assert.doesNotMatch(render(true), /waves|Alice|needs a decision|Sending/);
});
