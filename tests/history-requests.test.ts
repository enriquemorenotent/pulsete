import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppStore } from '../web/src/app-store.js';
import { createMessagePinActions } from '../web/src/app-actions-message-pins.js';
import { api } from '../web/src/client.js';
import { readHistoryResponse } from '../web/src/history-response.js';
import { makeBuffer, makeMessage, makeNetwork, makeState } from './helpers/app-state-test-helpers.js';

const query = makeBuffer({ id: 'alice', kind: 'query', target: 'Alice' });
const recent = makeMessage({ id: 'recent', target: query.target, bufferId: query.id, ts: 100 });
const pin = { ...recent, id: 'pinned', ts: 2, pinnedAt: 4 };
const windowAtPin = { messages: [pin], hasOlder: false, hasNewer: true, targetMessageId: pin.id };
const other = makeBuffer({ id: 'other' });
const selection = { kind: 'buffer' as const, bufferId: query.id };

function setup() {
  const store = createAppStore(makeState({
    domain: { networks: [makeNetwork({ workspaceOpen: true })], buffers: [query, other],
      messages: { [query.id]: [recent] } },
    transient: { selection },
  }));
  const errors: string[] = [];
  const actions = createMessagePinActions({
    ...store, applyServerMessages() {}, updateBanner: (_kind, message) => { errors.push(message); },
  });
  return { store, actions, errors };
}

test('opening an inbox result selects and focuses the exact message in one update', async t => {
  const { store, actions } = setup();
  const target = makeMessage({ id: 'hit', bufferId: other.id, target: other.target });
  t.mock.method(api, 'loadMessageHistoryWindow', async () => ({ ...windowAtPin, messages: [target], targetMessageId: target.id }));
  const updates: Array<string | undefined> = [];
  store.subscribe(() => updates.push(store.getState().transient.messageFocusRequest?.messageId));
  const opening = actions.openInboxMessage(target, new AbortController().signal);
  assert.deepEqual(store.getState().transient.selection, selection);
  assert.equal(await opening, true);
  assert.deepEqual(store.getState().transient.selection, { kind: 'buffer', bufferId: other.id });
  assert.deepEqual(store.getState().domain.messages[other.id], [target]);
  assert.deepEqual(updates, [target.id]);
});

test('cancelling an inbox jump or deleting its target leaves the current conversation alone', async t => {
  const { store, actions, errors } = setup();
  const target = makeMessage({ id: 'hit', bufferId: other.id, target: other.target });
  t.mock.method(api, 'loadMessageHistoryWindow', async () => ({ ...windowAtPin, messages: [target], targetMessageId: target.id }));
  const controller = new AbortController();
  const cancelled = actions.openInboxMessage(target, controller.signal);
  controller.abort();
  assert.equal(await cancelled, false);
  const removed = actions.openInboxMessage(target, new AbortController().signal);
  store.dispatch({ type: 'remove-messages', networkId: other.networkId, target: other.target,
    bufferId: other.id, messageIds: [target.id] });
  assert.equal(await removed, false);
  assert.deepEqual(store.getState().transient.selection, selection);
  assert.deepEqual(store.getState().domain.messages[query.id], [recent]);
  assert.deepEqual(errors, []);
});

test('a late assistant source cannot replace a newer pin jump, even when cancellation is ignored', async t => {
  const { store, actions } = setup();
  let release!: () => void;
  t.mock.method(api, 'loadMessageHistoryWindow', async () => {
    await new Promise<void>(resolve => { release = resolve; });
    return { messages: [recent], hasOlder: true, hasNewer: false, targetMessageId: recent.id };
  });
  t.mock.method(api, 'loadPinnedMessageHistoryWindow', async () => windowAtPin);
  const first = actions.jumpToMessage(query.id, recent.id);
  assert.equal(await actions.jumpToPinnedMessage(query.id, pin.id), true);
  release();
  assert.equal(await first, false);
  assert.deepEqual(store.getState().domain.messages[query.id], [pin]);
  assert.equal(store.getState().transient.messageFocusRequest?.messageId, pin.id);
});

test('leaving and reopening the same conversation rejects old results and old errors', async t => {
  const { store, actions, errors } = setup();
  t.mock.method(api, 'loadPinnedMessageHistoryWindow', async () => windowAtPin);
  t.mock.method(api, 'loadPinnedMessages', async () => { throw new Error('stale failure'); });
  const jump = actions.jumpToPinnedMessage(query.id, pin.id);
  const pins = actions.loadPinnedMessages(query.id);
  store.dispatch({ type: 'select', selection: { kind: 'buffer', bufferId: other.id } });
  store.dispatch({ type: 'select', selection });
  assert.equal(await jump, false);
  assert.equal(await pins, false);
  assert.deepEqual(errors, []);
  assert.deepEqual(store.getState().domain.messages[query.id], [recent]);
});

test('a delayed list of pins respects pin and unpin events received in the meantime', async t => {
  const { store, actions } = setup();
  t.mock.method(api, 'loadPinnedMessages', async () => ({ messages: [pin] }));
  const request = actions.loadPinnedMessages(query.id);
  const added = { ...recent, pinnedAt: 500 };
  store.dispatch({ type: 'message-pin-updated', message: { ...pin, pinnedAt: undefined } });
  store.dispatch({ type: 'message-pin-updated', message: added });
  assert.equal(await request, true);
  assert.deepEqual(store.getState().domain.pinnedMessages[query.id], [added]);
});

test('a page cannot restore deleted messages or undo later message updates', async () => {
  const { store } = setup();
  const page = readHistoryResponse({ ...store, kind: 'page', bufferId: query.id },
    async () => ({ messages: [pin, recent] }));
  const updated = { ...recent, body: 'new body' };
  store.dispatch({ type: 'upsert-message', message: updated });
  store.dispatch({ type: 'remove-messages', networkId: query.networkId, target: query.target,
    bufferId: query.id, messageIds: [pin.id] });
  assert.deepEqual((await page).messages, [updated]);
});

test('arrivals buffered during a jump are only merged into a contiguous live window', async () => {
  const { store } = setup();
  const options = { ...store, kind: 'window' as const, bufferId: query.id };
  const historical = readHistoryResponse(options, async () => windowAtPin);
  const live = readHistoryResponse(options, async () => ({ messages: [recent], hasNewer: false }));
  const incoming = { ...recent, id: 'incoming', ts: 101 };
  store.dispatch({ type: 'append-message', message: recent });
  store.dispatch({ type: 'append-message', message: incoming });
  store.dispatch({ type: 'append-message', message: { ...incoming, bufferId: other.id } });
  assert.deepEqual((await historical).messages, [pin]);
  assert.deepEqual((await live).messages, [recent, incoming]);
});
