import assert from 'node:assert/strict';
import test from 'node:test';
import { hasIrcMention } from '../server/message-mentions.js';

test('hasIrcMention matches whole nick tokens with IRC case folding', () => {
  assert.equal(hasIrcMention('Hello TESTER, are you there?', ['tester']), true);
  assert.equal(hasIrcMention('ping test{r}', ['test[r]']), true);
});

test('hasIrcMention ignores substring matches', () => {
  assert.equal(hasIrcMention('contesters unite', ['tester']), false);
  assert.equal(hasIrcMention('alphabet soup', ['alp']), false);
});

test('mention boundaries follow visible nicknames across IRC style and color codes', () => {
  for (const body of [
    '\u000304tester\u000f: red', '\u0004ABCDEFtester: hex', 'tes\u0002ter\u0002: bold',
    'hey\ttester!', 'hello\ntester', 'hi @Te\u001dst\u001der',
  ]) assert.equal(hasIrcMention(body, ['tester']), true, JSON.stringify(body));
  for (const body of ['tester\u0002bot', 'con\u000303tester', 'tes\u0004CCAA00terbot']) {
    assert.equal(hasIrcMention(body, ['tester']), false, JSON.stringify(body));
  }
});
