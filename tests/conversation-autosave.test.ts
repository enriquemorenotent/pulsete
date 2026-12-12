import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppStore } from '../web/src/app-store.js';
import { AutosaveQueue } from '../web/src/autosave-queue.js';
import { createComposerStore } from '../web/src/composer-store.js';
import { followConversationEdits, subscribeDraftSaves } from '../web/src/conversation-autosave.js';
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
  const recovered: [string, string, string][] = [];
  const save = async (key: string, body: string, _signal: AbortSignal, id?: string) => {
    if (id) recovered.push([key, body, id]);
    else writes.push([key, body]);
    return true;
  };
  const drafts = new AutosaveQueue(save);
  const notes = new AutosaveQueue(null);
  const composer = createComposerStore();
  subscribeDraftSaves(composer, drafts, save);
  followConversationEdits(store, { composer, drafts, notes,
    saveBufferNotes: async (buffer, body) => { writes.push([buffer.id, body]); return buffer; },
  });
  const merge = () => {
    store.dispatch({ type: 'remove-buffer', networkId: from.networkId, bufferId: from.id, replacementBufferId: to.id });
    composer.pruneContexts([to.id]);
  };
  return { from, to, store, composer, drafts, notes, merge, writes, recovered };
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

test('two distinct drafts stay separate through shutdown and restart', async () => {
  const { from, to, store, composer, drafts, merge, writes, recovered } = setup();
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
  assert.equal(recovered.length, 1);
  const [bufferId, body, id] = recovered[0]!;
  assert.deepEqual([bufferId, body], [to.id, 'my new draft']);
  const reopened = createComposerStore();
  reopened.applyServerDrafts([{ bufferId, networkId: to.networkId, updatedAt: 1,
    body: writes[0]![1], recovered: [{ id, body }] }]);
  assert.equal(reopened.getDraft(to.id), 'other conversation');
  reopened.recallOlderDraft(to.id);
  assert.equal(reopened.getDraft(to.id), 'my new draft');
  reopened.recallNewerDraft(to.id);
  assert.equal(reopened.getDraft(to.id), 'other conversation');
});

test('a saved draft transferred into an editor with pending typing is also retained', async () => {
  const { from, to, store, composer, drafts, merge, writes, recovered } = setup();
  store.dispatch({ type: 'upsert-draft', draft: {
    bufferId: from.id, networkId: from.networkId, body: '  saved text  ', updatedAt: 1,
  } });
  composer.setDraft(to.id, 'typing');
  merge();
  composer.applyServerDrafts([{ bufferId: to.id, networkId: to.networkId, body: '  saved text  ', updatedAt: 1 }]);
  assert.equal(composer.getDraft(to.id), 'typing');
  composer.recallOlderDraft(to.id);
  assert.equal(composer.getDraft(to.id), '  saved text  ');
  assert.equal(await drafts.flushAndWait(), true);
  assert.deepEqual(writes, [[to.id, 'typing']]);
  assert.deepEqual(recovered.map(([key, body]) => [key, body]), [[to.id, '  saved text  ']]);
});

test('a second merge redirects pending recovery edits, including clears, to the final ID', async () => {
  const { from, to, composer, drafts, merge, recovered } = setup();
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
  composer.applyServerDrafts([{ bufferId: from.id, networkId: from.networkId, updatedAt: 2,
    body: '', recovered: [{ id: first, body: 'edit' }, { id: second, body: 'clear' }] }]);
  composer.recallOlderDraft(from.id);
  composer.setDraft(from.id, '');
  composer.recallOlderDraft(from.id);
  composer.setDraft(from.id, 'edited');
  composer.pruneContexts([to.id]);
  merge();
  assert.equal(await drafts.flushAndWait(), true);
  assert.deepEqual(new Set(recovered), new Set([[to.id, 'edited', first], [to.id, '', second]]));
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
