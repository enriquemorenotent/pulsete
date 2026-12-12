import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppStore } from '../web/src/app-store.js';
import { AutosaveQueue } from '../web/src/autosave-queue.js';
import { createComposerStore } from '../web/src/composer-store.js';
import { followConversationEdits } from '../web/src/conversation-autosave.js';
import { makeBuffer, makeNetwork, makeState } from './helpers/app-state-test-helpers.js';
import { mergeQueryNotes } from '../shared/query-notes.js';
import { createConversationActions } from '../web/src/app-actions-conversation.js';
import { api } from '../web/src/client.js';

function setup() {
  const from = { ...makeBuffer({ id: 'merged', kind: 'query', target: 'Alice' }), notes: 'old note' };
  const to = { ...makeBuffer({ id: 'surviving', kind: 'query', target: 'Alice' }),
    notes: mergeQueryNotes({ notes: 'keep this' }, from) };
  const store = createAppStore(makeState({
    domain: { networks: [makeNetwork({ workspaceOpen: true })], buffers: [from, to] },
    transient: { selection: { kind: 'buffer', bufferId: from.id } },
  }));
  const writes: [string, string][] = [];
  const drafts = new AutosaveQueue(async (key, body) => { writes.push([key, body]); return true; });
  const notes = new AutosaveQueue(null);
  const composer = createComposerStore();
  composer.subscribeDrafts((id, body) => drafts.enqueue(id, body));
  followConversationEdits(store, { composer, drafts, notes,
    saveBufferNotes: async (buffer, body) => { writes.push([buffer.id, body]); return buffer; },
  });
  const merge = () => {
    store.dispatch({ type: 'remove-buffer', networkId: from.networkId, bufferId: from.id, replacementBufferId: to.id });
    composer.pruneContexts([to.id]);
  };
  return { from, to, store, composer, drafts, notes, merge, writes };
}

test('a pending draft follows the merged PM and wins over the older saved copy', async () => {
  const { from, to, store, composer, drafts, merge, writes } = setup();
  composer.setDraft(from.id, 'still typing');
  merge();
  composer.applyServerDrafts([{ bufferId: to.id, networkId: to.networkId, body: 'old text', updatedAt: 1 }]);
  assert.deepEqual(store.getState().transient.selection, { kind: 'buffer', bufferId: to.id });
  assert.equal(composer.getDraft(to.id), 'still typing');
  assert.equal(drafts.getSnapshot(from.id), undefined);
  assert.equal(await drafts.flushAndWait(), true);
  assert.deepEqual(writes, [[to.id, 'still typing']]);
});

test('two distinct drafts stay separate and the merged one can be recalled', async () => {
  const { from, to, store, composer, drafts, merge, writes } = setup();
  composer.setDraft(to.id, 'other conversation');
  composer.setDraft(from.id, 'my new draft');
  merge();
  assert.equal(composer.getDraft(to.id), 'other conversation');
  assert.match(store.getState().transient.banner?.message ?? '', /Press Up/);
  composer.recallOlderDraft(to.id);
  assert.equal(composer.getDraft(to.id), 'my new draft');
  composer.recallNewerDraft(to.id);
  assert.equal(composer.getDraft(to.id), 'other conversation');
  assert.equal(await drafts.flushAndWait(), true);
  assert.deepEqual(writes, [[to.id, 'other conversation']]);
});

test('pending notes replace only their own saved text in a merged conversation', async () => {
  const { from, to, notes, merge, writes } = setup();
  notes.enqueue(`buffer:${from.id}`, 'updated note', async () => assert.fail('obsolete writer'));
  merge();
  assert.equal(await notes.flushAndWait(), true);
  assert.deepEqual(writes, [[to.id, 'keep this\n\n---\nRecovered notes from Alice:\n\nupdated note']]);
});

test('a late save to a retired notes editor is cancelled without showing a stale error', async t => {
  const { store, from, to, notes, merge, writes } = setup();
  const errors: string[] = [];
  const { saveBufferNotes } = createConversationActions({
    ...store, applyServerMessages() {}, updateBanner: (_kind, message) => { errors.push(message); },
    getGatewaySocket: () => null, sendGatewayMessage: () => false,
  });
  let aborted = false;
  t.mock.method(api, 'saveBufferNotes', async (_id: string, _notes: string, signal: AbortSignal) => {
    signal.addEventListener('abort', () => { aborted = true; });
    throw new Error('Removed buffer');
  });
  notes.enqueue(`buffer:${from.id}`, 'latest note', async (_key, body, signal) =>
    Boolean(await saveBufferNotes(from, body, signal)));
  notes.flush();
  merge();
  assert.equal(aborted, true);
  assert.equal(await notes.flushAndWait(), true);
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, [[to.id, 'keep this\n\n---\nRecovered notes from Alice:\n\nlatest note']]);
});

test('closing a conversation still saves its edits to its original ID', async () => {
  const { from, store, composer, drafts, writes } = setup();
  composer.setDraft(from.id, 'draft on close');
  store.dispatch({ type: 'remove-buffer', networkId: from.networkId, bufferId: from.id });
  assert.equal(await drafts.flushAndWait(), true);
  assert.deepEqual(writes, [[from.id, 'draft on close']]);
});

test('removing a network retires pending writes without redirecting them to another chat', async () => {
  const { from, store, composer, drafts, notes, writes } = setup();
  composer.setDraft(from.id, 'retire me');
  notes.enqueue(`buffer:${from.id}`, 'note', async () => assert.fail('obsolete note writer'));
  notes.enqueue(`network:${from.networkId}`, 'network', async () => assert.fail('obsolete network writer'));
  store.dispatch({ type: 'remove-network', networkId: from.networkId });
  assert.equal(await drafts.flushAndWait(), true);
  assert.equal(await notes.flushAndWait(), true);
  assert.deepEqual(writes, []);
});
