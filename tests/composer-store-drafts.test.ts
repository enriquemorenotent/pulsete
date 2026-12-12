import assert from 'node:assert/strict';
import test from 'node:test';
import { createComposerStore } from '../web/src/composer-store.js';

test('composer hydrates durable drafts without treating them as local edits', () => {
  const composer = createComposerStore();
  const edits: Array<{ body: string; bufferId: string }> = [];
  composer.subscribeDrafts((bufferId, body) => {
    edits.push({ bufferId, body });
  });

  composer.applyServerDrafts([{
    bufferId: 'buffer-1',
    networkId: 'network-1',
    body: 'restored after restart',
    updatedAt: 1,
  }]);

  assert.equal(composer.getDraft('buffer-1'), 'restored after restart');
  assert.deepEqual(edits, []);
});

test('composer keeps newer local typing while an older server response arrives', () => {
  const composer = createComposerStore();
  composer.applyServerDrafts([{
    bufferId: 'buffer-1',
    networkId: 'network-1',
    body: 'old server value',
    updatedAt: 1,
  }]);
  composer.setDraft('buffer-1', 'new local value');

  composer.applyServerDrafts([{
    bufferId: 'buffer-1',
    networkId: 'network-1',
    body: 'old server value',
    updatedAt: 1,
  }]);
  assert.equal(composer.getDraft('buffer-1'), 'new local value');

  composer.applyServerDrafts([{
    bufferId: 'buffer-1',
    networkId: 'network-1',
    body: 'new local value',
    updatedAt: 2,
  }]);
  composer.applyServerDrafts([{
    bufferId: 'buffer-1',
    networkId: 'network-1',
    body: 'edit from another window',
    updatedAt: 3,
  }]);
  assert.equal(composer.getDraft('buffer-1'), 'edit from another window');
});

test('composer removes a draft after the durable clear is acknowledged', () => {
  const composer = createComposerStore();
  composer.applyServerDrafts([{
    bufferId: 'buffer-1',
    networkId: 'network-1',
    body: 'send this',
    updatedAt: 1,
  }]);
  composer.setDraft('buffer-1', '');
  composer.applyServerDrafts([]);

  assert.equal(composer.getDraft('buffer-1'), '');
  assert.equal(composer.hasDraft('buffer-1'), false);
});

test('switching between recovered drafts and sent history never writes recalled text', () => {
  const composer = createComposerStore();
  const writes: unknown[] = [];
  composer.subscribeDrafts((...args) => writes.push(args));
  const draft = { bufferId: 'a', networkId: 'n', body: 'main', updatedAt: 1,
    recovered: [{ id: crypto.randomUUID(), body: 'first' }, { id: crypto.randomUUID(), body: 'second' }] };
  composer.applyServerDrafts([draft]);
  composer.recordComposerEntry('a', 'already sent');
  for (const body of ['second', 'first', 'already sent']) {
    composer.recallOlderDraft('a');
    assert.equal(composer.getDraft('a'), body);
  }
  assert.equal(composer.getPrimaryDraft('a'), 'main');
  composer.applyServerDrafts([{ ...draft, body: 'updated main' }]);
  assert.equal(composer.getDraft('a'), 'already sent');
  for (const body of ['first', 'second', 'updated main']) {
    composer.recallNewerDraft('a');
    assert.equal(composer.getDraft('a'), body);
  }
  assert.deepEqual(writes, []);
});

test('recovery edits survive stale echoes and clearing one leaves the others untouched', () => {
  const composer = createComposerStore();
  const id = crypto.randomUUID();
  const older = { id: crypto.randomUUID(), body: 'another' };
  const draft = { bufferId: 'a', networkId: 'n', body: 'primary', updatedAt: 1,
    recovered: [older, { id, body: 'recovered' }] };
  const writes: unknown[] = [];
  composer.subscribeDrafts((...args) => writes.push(args));
  composer.applyServerDrafts([draft]);
  composer.recallOlderDraft('a');
  composer.setDraft('a', ' edited ');
  composer.applyServerDrafts([draft]);
  assert.equal(composer.getDraft('a'), ' edited ');
  composer.setDraft('a', '');
  composer.applyServerDrafts([draft]);
  assert.equal(composer.getDraft('a'), 'primary');
  composer.recallOlderDraft('a');
  assert.equal(composer.getDraft('a'), 'another');
  composer.applyServerDrafts([{ ...draft, recovered: [older] }]);
  assert.equal(composer.getDraft('a'), 'another');
  assert.deepEqual(writes, [['a', ' edited ', id], ['a', '', id]]);
});
