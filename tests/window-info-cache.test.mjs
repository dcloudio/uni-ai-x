import assert from 'node:assert/strict';
import test from 'node:test';
import { loadUts } from './uts-loader.mjs';

test('window info is obtained once, and refreshed on resize and lifecycle invalidation', () => {
  let reads = 0;
  let native = { windowWidth: 360, windowHeight: 800, pixelRatio: 3, statusBarHeight: 24, safeAreaInsets: { bottom: 20 } };
  const api = loadUts('uni_modules/uni-ai-x/sdk/window-info.uts',
    ['getAiWindowInfo', 'refreshAiWindowInfo', 'invalidateAiWindowInfo', 'aiWindowInfo'], {
      shallowRef: value => ({ value }),
      uni: { getWindowInfo() { reads++; return native; } },
    });
  const first = api.getAiWindowInfo();
  assert.equal(api.getAiWindowInfo(), first);
  assert.equal(reads, 1);
  native = { ...native, windowWidth: 700, windowHeight: 720, safeAreaInsets: { bottom: 0 } };
  api.refreshAiWindowInfo(700, 720);
  assert.equal(api.getAiWindowInfo().windowWidth, 700);
  assert.equal(api.getAiWindowInfo().safeAreaBottom, 0);
  assert.equal(reads, 2);
  api.invalidateAiWindowInfo();
  native = { ...native, windowWidth: 360, windowHeight: 800 };
  assert.equal(api.getAiWindowInfo().windowWidth, 360);
  assert.equal(api.getAiWindowInfo().windowWidth, 360);
  assert.equal(reads, 3);
  native = { ...native, windowWidth: 0, windowHeight: 0 };
  api.refreshAiWindowInfo();
  assert.equal(api.getAiWindowInfo().windowWidth, 360);
  assert.equal(reads, 4);
});
