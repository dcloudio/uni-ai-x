import assert from 'node:assert/strict';
import test from 'node:test';
import { loadUts } from './uts-loader.mjs';

test('recycled horizontal content resets only after a different row inherits a moved scroll-view', () => {
  let reuse;
  let identity = 'message:table-1';
  const ticks = [];
  const writes = [];
  const { useHorizontalScrollReuse } = loadUts('uni_modules/uni-ai-x/sdk/horizontal-scroll-reuse.uts', ['useHorizontalScrollReuse'], {
    onReuse: callback => { reuse = callback; },
    nextTick: callback => { ticks.push(callback); },
  }, ['APP', 'APP-HARMONY']);
  const scroll = { value: { set scrollLeft(value) { writes.push(value); } } };
  const onScroll = useHorizontalScrollReuse(scroll, () => identity);

  onScroll({ detail: { scrollLeft: 0.00003 } });
  reuse();
  assert.equal(ticks.length, 0, 'normal vertical recycling schedules no geometry work');
  onScroll({ detail: { scrollLeft: 90 } });
  reuse();
  ticks.shift()();
  assert.deepEqual(writes, [], 'returning to the same row preserves its position');

  reuse();
  identity = 'message:table-2';
  ticks.shift()();
  assert.deepEqual(writes, [0], 'the next data row starts at the left edge');
  reuse();
  assert.equal(ticks.length, 0);

  onScroll({ detail: { scrollLeft: 70 } });
  reuse();
  identity = 'message:table-3';
  onScroll({ detail: { scrollLeft: 0 } });
  ticks.shift()();
  assert.deepEqual(writes, [0], 'an already reset native element needs no extra write');
});
