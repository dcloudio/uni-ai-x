import assert from 'node:assert/strict';
import test from 'node:test';
import { loadUts } from './uts-loader.mjs';

test('user message overflow measurement survives recycling and invalidates with content or width', () => {
  const { readUserMessageOverflow, cacheUserMessageOverflow, forgetUserMessageLayout, clearUserMessageLayouts } =
    loadUts('uni_modules/uni-ai-x/sdk/user-message-layout.uts', ['readUserMessageOverflow', 'cacheUserMessageOverflow', 'forgetUserMessageLayout', 'clearUserMessageLayouts']);
  assert.equal(readUserMessageOverflow('empty', '', 360), false);
  assert.equal(readUserMessageOverflow('a', 'long', 360), null);
  cacheUserMessageOverflow('a', 'long', 360, true);
  cacheUserMessageOverflow('b', 'short', 360, false);
  for (let pass = 0; pass < 3; pass++) {
    assert.equal(readUserMessageOverflow('a', 'long', 360), true);
    assert.equal(readUserMessageOverflow('b', 'short', 360), false);
  }
  assert.equal(readUserMessageOverflow('a', 'edited', 360), null);
  assert.equal(readUserMessageOverflow('a', 'long', 720), null);
  cacheUserMessageOverflow('a', 'long', 720, false);
  assert.equal(readUserMessageOverflow('a', 'long', 720), false);
  forgetUserMessageLayout('a');
  assert.equal(readUserMessageOverflow('a', 'long', 720), null);
  assert.equal(readUserMessageOverflow('b', 'short', 360), false);
  clearUserMessageLayouts();
  assert.equal(readUserMessageOverflow('b', 'short', 360), null);
});
