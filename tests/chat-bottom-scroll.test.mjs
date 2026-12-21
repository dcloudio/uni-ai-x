import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';

function preprocess(source, platform) {
  const flags = [platform, ...(platform.startsWith('APP-') ? ['APP'] : [])];
  const enabled = [true];
  return source.split('\n').filter(line => {
    const directive = /^\s*\/\/\s*#(ifdef|ifndef|endif)\b\s*(.*)/.exec(line);
    if (!directive) return enabled.at(-1);
    if (directive[1] === 'endif') { enabled.pop(); return false; }
    const condition = directive[2].split('||').some(group => group.trim().split('&&').every(flag => flags.includes(flag.trim())));
    enabled.push(enabled.at(-1) && (directive[1] === 'ifdef' ? condition : !condition));
    return false;
  }).join('\n');
}

function controller(pendingPresentation = false, quantizedScroll = false, platform = 'APP-HARMONY') {
  const full = readFileSync(new URL('../uni_modules/uni-ai-x/components/uni-ai-chat.uvue', import.meta.url), 'utf8');
  const source = preprocess(full.slice(full.indexOf('let bottomScrollVersion'), full.indexOf('\n\tfunction clearTimer')), platform)
    + preprocess(full.slice(full.indexOf('\twatch(state,'), full.indexOf('\n\tfunction resetScrollStateForEmptyChat')), platform);
  const message = { _id: 'm', from_uid: 'uni-ai', body: 'initial', rendered: pendingPresentation };
  const msgList = { value: [{ _id: 'user', from_uid: 'user' }, message] };
  const display = { final: pendingPresentation ? null : {} };
  const layout = { height: 1000, top: 0 }, chatActiveId = { value: 'chat' };
  const commands = [];
  const reactiveCommands = [];
  const animatedCommands = [];
  const scrollWithAnimation = { value: false };
  const scrollHasOverflow = { value: true }, scrollInBottom = { value: false };
  function setTop(top) {
    if (scrollWithAnimation.value && top !== layout.top) animatedCommands.push(top);
    commands.push(top); layout.top = quantizedScroll ? Math.round(top * 3.5) / 3.5 : top;
    // The first jump mounts virtual items whose true height exceeds the estimate.
    if (top >= 500 && layout.height === 1000) layout.height = 3000;
  }
  const scrollTop = { set value(top) {
    reactiveCommands.push(top);
    setTop(top);
  } };
  const uniAi = { lastAiMsg: message };
  const state = { value: 'processing' };
  let stateChanged, userMessageChanged;
  const frames = new Map();
  const idleTimers = new Map();
  let frameId = 0, frameTime = 0;
  let wallFrameTime = 1000, executingFrame = false;
  const api = vm.runInNewContext('(function(){' + stripTypeScriptTypes(source) +
    '\nreturn { scrollToLastMsg, cancelBottomScroll, onScrollButtonClick, wakeIdleBottomFollow: typeof wakeIdleBottomFollow === "function" ? wakeIdleBottomFollow : undefined, startFollow() { followChatId = chatActiveId.value; startBottomFollow(); }, setNavigatingStreaming(value) { enteredStreamingChat = value; }, startDemo() { markdownDemoChatId = chatActiveId.value; } }; })()', {
    viewDisposed: false, chatActiveId, scrollTop, scrollWithAnimation, scrollHasOverflow, scrollInBottom,
    scrolling: { value: false }, get currentScrollTop() { return layout.top; },
    scrollDiagnostic() {}, SCROLL_DIAGNOSTICS_ENABLED: false,
    uniAi, displayStates: new Map([['m', display]]),
    msgList, state, streamRowLimit: { value: 0 }, allRenderItems: { value: [] }, renderItemList: { value: [] },
    followList: { value: null }, readFollowViewport: list => list.getBoundingClientRect().height,
    watch: (source, callback) => {
      if (source === state) stateChanged = callback;
      else userMessageChanged = callback;
    },
    computed: getter => ({ get value() { return getter(); } }), tr: text => text,
    hasMessageRenderTasks: () => false,
    setIsInScrollBottom() {}, nextTick: () => Promise.resolve(), setInterval, clearInterval,
    Date: { now: () => executingFrame ? wallFrameTime : Date.now() },
    setTimeout(callback, delay) {
      if (delay !== 80) return setTimeout(callback, delay);
      const id = ++frameId;
      idleTimers.set(id, { callback, deadline: frameTime + delay });
      return id;
    },
    clearTimeout(id) { if (!idleTimers.delete(id)) clearTimeout(id); },
    requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: id => frames.delete(id),
    uni: { getElementById: () => ({ get scrollHeight() { return layout.height; },
      get scrollTop() { return layout.top; }, set scrollTop(top) { setTop(top); },
      getBoundingClientRect: () => ({ height: 500 }) }) },
  });
  function advanceFrame(timestampDelta, wallDelta) {
    frameTime += timestampDelta;
    wallFrameTime += wallDelta;
    for (const [id, { callback, deadline }] of idleTimers) {
      if (deadline > frameTime) continue;
      idleTimers.delete(id);
      callback();
    }
    const pending = [...frames.values()];
    frames.clear();
    executingFrame = true;
    try { pending.forEach(callback => callback(frameTime)); }
    finally { executingFrame = false; }
  }
  return { ...api, layout, chatActiveId, commands, reactiveCommands, animatedCommands, scrollInBottom, message, display, uniAi,
    frameWithDeltas: advanceFrame,
    frames(count) {
      for (let i = 0; i < count; i++) advanceFrame(16, 16);
    },
    setState(value) { state.value = value; stateChanged(value); },
    sendUserMessage(id = 'user-2') {
      msgList.value.splice(msgList.value.length - 1, 0, { _id: id, from_uid: 'user' });
      return userMessageChanged(id);
    } };
}

function streamingRows(platform = 'APP-ANDROID') {
  const full = readFileSync(new URL('../uni_modules/uni-ai-x/components/uni-ai-chat.uvue', import.meta.url), 'utf8');
  const source = preprocess(full.slice(full.indexOf('\tconst chatActiveId ='), full.indexOf('\n\tconst lastMsg')), platform);
  const message = { _id: 'reply' };
  const state = { value: 'idle' };
  const allRenderItems = { value: [{ key: 'user', msg: { _id: 'user' } }] };
  const uniAi = { chat: { activeId: 'chat' }, lastAiMsg: message };
  const watchers = [];
  const timers = new Map();
  const frames = new Map();
  const heights = new Map();
  let now = 0, timerId = 0;
  const rows = vm.runInNewContext(stripTypeScriptTypes(source) + '\nrenderItemList', {
    allRenderItems, state, uniAi, viewDisposed: false, ref: value => ({ value }),
    computed: getter => ({ get value() { return getter(); } }),
    watch(source, callback, { flush }) {
      const getter = typeof source === 'function' ? source : () => source.value;
      watchers.push({ getter, callback, flush, previous: getter() });
    },
    Date: { now: () => now },
    uni: { getElementById: id => heights.has(id) ? {
      getBoundingClientRect: () => ({ height: heights.get(id) }),
    } : null },
    setTimeout(callback, delay) {
      timers.set(++timerId, { callback, at: now + delay });
      return timerId;
    },
    clearTimeout: id => timers.delete(id),
    requestAnimationFrame(callback) { frames.set(++timerId, callback); return timerId; },
    cancelAnimationFrame: id => frames.delete(id),
  });
  const flush = () => {
    for (const watcher of watchers) {
      const current = watcher.getter();
      if (current === watcher.previous || (Array.isArray(current) && Array.isArray(watcher.previous) && current.length === watcher.previous.length
          && current.every((value, index) => value === watcher.previous[index]))) continue;
      watcher.cleanup?.();
      const previous = watcher.previous;
      watcher.previous = current;
      watcher.callback(current, previous, cleanup => { watcher.cleanup = cleanup; });
    }
  };
  return {
    heights,
    value: () => rows.value,
    keys: () => Array.from(rows.value, row => row.key),
    frame() {
      const pending = [...frames.values()]; frames.clear();
      pending.forEach(callback => callback(now)); flush();
    },
    setState(value) { state.value = value; flush(); },
    switchChat() { uniAi.chat.activeId = 'other-chat'; flush(); },
    add(...keys) {
      allRenderItems.value = [...allRenderItems.value, ...keys.map(key => ({ key, id: key, msg: message, isAi: true }))];
      flush();
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (next == null) break;
        const [id, task] = next;
        now = task.at;
        timers.delete(id);
        task.callback();
        flush();
      }
      now = end;
    },
  };
}

test('streamed table and formula wait for the preceding row height to settle, including after completion', () => {
  const api = streamingRows();
  api.setState('processing');
  api.add('tasks', 'table', 'formula');
  api.heights.set('tasks', 24);
  api.advance(32);
  assert.deepEqual(api.keys(), ['user', 'tasks']);
  api.heights.set('tasks', 144);
  api.setState('completed');
  api.advance(32);
  assert.deepEqual(api.keys(), ['user', 'tasks']);
  api.advance(16);
  assert.deepEqual(api.keys(), ['user', 'tasks', 'table']);
  api.heights.set('table', 90);
  api.advance(48);
  assert.deepEqual(api.keys(), ['user', 'tasks', 'table', 'formula']);
});

test('offscreen predecessors release a queued batch by its deadline and navigation cancels the wait', () => {
  const api = streamingRows();
  api.setState('processing');
  api.add('tasks', 'table', 'formula', 'code');
  api.advance(499);
  assert.deepEqual(api.keys(), ['user', 'tasks']);
  api.advance(1);
  assert.deepEqual(api.keys(), ['user', 'tasks', 'table', 'formula', 'code']);
  api.add('diagram');
  assert.deepEqual(api.keys(), ['user', 'tasks', 'table', 'formula', 'code']);
  api.switchChat();
  assert.deepEqual(api.keys(), ['user', 'tasks', 'table', 'formula', 'code', 'diagram']);
});

test('Harmony mounts a burst of newly released AI rows at one row per frame', () => {
  const api = streamingRows('APP-HARMONY');
  api.setState('processing');
  api.add('tasks', 'table', 'formula', 'code');
  assert.deepEqual(api.keys(), ['user']);
  api.frame();
  assert.deepEqual(api.keys(), ['user', 'tasks']);
  api.advance(500);
  assert.deepEqual(api.keys(), ['user', 'tasks']);
  api.frame();
  assert.deepEqual(api.keys(), ['user', 'tasks', 'table']);
  api.setState('completed');
  api.frame();
  assert.deepEqual(api.keys(), ['user', 'tasks', 'table', 'formula']);
  api.frame();
  assert.deepEqual(api.keys(), ['user', 'tasks', 'table', 'formula', 'code']);
});

test('Harmony preserves visible row identity while successors are unpublished', () => {
  const api = streamingRows('APP-HARMONY');
  api.setState('processing');
  api.add('first', 'second');
  api.frame();
  const current = api.value();
  api.add('third');
  assert.equal(api.value(), current);
  api.advance(500);
  api.frame();
  assert.notEqual(api.value(), current);
  assert.deepEqual(api.keys(), ['user', 'first', 'second']);
});

test('Harmony delayed VSync cannot cause a burst of catch-up scroll movement', () => {
  const api = controller(false, false, 'APP-HARMONY');
  api.layout.height = 5000;
  api.startFollow();
  for (let i = 0; i < 65; i++) api.frameWithDeltas(8.37, 8);
  const before = api.layout.top;
  api.frameWithDeltas(8.37, 34);
  const delayed = api.layout.top;
  api.frameWithDeltas(33.48, 5);
  assert.ok(delayed - before > 0 && delayed - before <= 8.4);
  assert.ok(api.layout.top - delayed > 0 && api.layout.top - delayed <= 4);
});

test('Harmony cancels pending frame publication when leaving the streaming conversation', () => {
  const api = streamingRows('APP-HARMONY');
  api.setState('processing');
  api.add('tasks', 'formula');
  api.frame();
  api.advance(500);
  api.switchChat();
  assert.deepEqual(api.keys(), ['user', 'tasks', 'formula']);
  api.frame();
  assert.deepEqual(api.keys(), ['user', 'tasks', 'formula']);
});

test('Markdown demo starts at the true bottom while later output retains the reading buffer', async () => {
  const api = controller(false, false, 'APP-ANDROID');
  try {
    api.layout.height = 3500;
    api.startDemo();
    api.setState('processing');
    await api.sendUserMessage();
    assert.equal(api.layout.top, 3000);
    const reactiveCount = api.reactiveCommands.length;
    api.layout.height += 1000;
    api.message.body += ' subsequent reply';
    api.frames(1600);
    assert.ok(Math.abs(api.layout.top - (4000 - 500 / 3)) <= 1);
    assert.equal(api.reactiveCommands.length, reactiveCount);
    api.cancelBottomScroll();
    const held = api.layout.top;
    api.layout.height += 1000;
    api.frames(30);
    assert.equal(api.layout.top, held);
  } finally { api.cancelBottomScroll(); }
});

test('regular sends and navigation do not jump, including after an interrupted reply', async () => {
  const api = controller();
  try {
    api.layout.height = 3500;
    api.setState('processing');
    api.cancelBottomScroll();
    await api.sendUserMessage();
    api.frames(60);
    assert.equal(api.layout.top, 0);
    assert.equal(api.commands.length, 0);
    api.setNavigatingStreaming(true);
    await api.sendUserMessage('loaded-history');
    assert.equal(api.commands.length, 0);
  } finally { api.cancelBottomScroll(); }
});

test('a fast first reply chunk cannot cancel the initial send jump', async () => {
  const api = controller();
  try {
    api.layout.height = 3500;
    api.setState('processing');
    const pending = api.scrollToLastMsg(true);
    api.message.body += ' first chunk before layout tick';
    await pending;
    assert.equal(api.layout.top, 3000);
  } finally { api.cancelBottomScroll(); }
});

test('switching chats cancels a queued send jump before it issues scroll commands', async () => {
  const api = controller();
  api.startDemo();
  api.setState('processing');
  const pending = api.sendUserMessage();
  api.chatActiveId.value = 'other-chat';
  await pending;
  assert.equal(api.commands.length, 0);
});

test('one click reaches the corrected virtual bottom and later output does not follow', async () => {
  const api = controller();
  await api.scrollToLastMsg();
  assert.equal(api.layout.top, 2500);
  api.layout.height = 5000;
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(api.layout.top, 2500);
  await api.scrollToLastMsg();
  assert.equal(api.layout.top, 4500);
});

test('buffered follow tracks height changes and allows repeated interruption and explicit resumption', async () => {
  const api = controller();
  const wait = async () => { api.frames(1600); };
  try {
    api.layout.height = 3000;
    api.startFollow();
    await wait();
    assert.ok(Math.abs(api.layout.top - (2500 - 500 / 3)) <= 1);
    for (let i = 0; i < 2; i++) {
      api.cancelBottomScroll();
      const heldTop = api.layout.top;
      api.message.body += ' more output';
      api.layout.height += 500;
      await wait();
      assert.equal(api.layout.top, heldTop);
      await api.onScrollButtonClick();
      await wait();
      assert.ok(Math.abs(api.layout.top - (api.layout.height - 500 - 500 / 3)) <= 1);
      api.message.body += ' continuing output';
      api.layout.height += 500;
      await wait();
      assert.ok(Math.abs(api.layout.top - (api.layout.height - 500 - 500 / 3)) <= 1);
    }
  } finally {
    api.cancelBottomScroll();
  }
});

test('new layout wakes idle follow on the next frame and touch cancels a queued wake', () => {
  const api = controller();
  try {
    api.layout.height = 500;
    api.startFollow();
    api.frames(1);
    assert.equal(api.commands.length, 0);

    api.layout.height = 800;
    api.wakeIdleBottomFollow();
    api.wakeIdleBottomFollow();
    api.frames(1);
    assert.equal(api.commands.length, 1);
    api.frames(100);

    api.layout.height = 1000;
    api.wakeIdleBottomFollow();
    api.cancelBottomScroll();
    const count = api.commands.length;
    api.frames(10);
    assert.equal(api.commands.length, count);
  } finally { api.cancelBottomScroll(); }
});

test('touch or chat changes cancel an outstanding click before another scroll command', async () => {
  for (const reason of ['touch', 'chat']) {
    const api = controller();
    const pending = api.scrollToLastMsg();
    if (reason === 'touch') api.cancelBottomScroll();
    else api.chatActiveId.value = 'other';
    await pending;
    assert.equal(api.commands.length, 0);
  }
});

test('large output and completion both respect the follow speed limit', () => {
  const api = controller();
  try {
    api.layout.height = 10000;
    api.startFollow();
    api.frames(100);
    const steps = api.commands.map((top, i) => top - (api.commands[i - 1] ?? 0));
    assert.ok(steps[0] > 0 && steps[0] < steps[1]);
    assert.ok(steps.slice(-20).every(step => Math.abs(step - 12.8) < 0.001));
    api.message.rendered = true;
    api.setState('completed');
    api.frames(100);
    assert.ok(api.layout.top <= 2560.01);
    assert.ok(api.commands.every((top, i) => top - (api.commands[i - 1] ?? 0) <= 12.801));
    api.cancelBottomScroll();
    const count = api.commands.length;
    api.frames(100);
    assert.equal(api.commands.length, count);
  } finally { api.cancelBottomScroll(); }
});

test('follow slows near the target and waits for small layout updates to accumulate before restarting', () => {
  const api = controller(true, true);
  try {
    api.layout.height = 4000;
    api.startFollow();
    api.frames(500);
    const target = 3500 - 500 / 3;
    assert.ok(Math.abs(target - api.layout.top) <= 1);
    const tail = api.commands.slice(-11);
    const finalSteps = tail.slice(1).map((top, i) => top - tail[i]);
    assert.ok(finalSteps.every(step => step > 0 && step < 2));
    const held = api.layout.top;
    for (const height of [4008, 4016]) {
      api.layout.height = height;
      api.wakeIdleBottomFollow();
      api.frames(8);
      assert.equal(api.layout.top, held);
    }
    api.layout.height = 4032;
    api.wakeIdleBottomFollow();
    api.frames(1);
    assert.ok(api.layout.top > held && api.layout.top - held < 1);
    api.frames(100);
    assert.ok(Math.abs(target + 32 - api.layout.top) <= 1);
  } finally { api.cancelBottomScroll(); }
});

test('buffered follow approaches moving content over multiple frames and touch stops all motion', async () => {
  const api = controller();
  try {
    api.startFollow();
    api.frames(2);
    assert.ok(api.layout.top > 0 && api.layout.top < 500);
    api.layout.height = 4000;
    api.message.body += ' output during animation';
    api.frames(1600);
    assert.ok(Math.abs(api.layout.top - (3500 - 500 / 3)) <= 1);
    assert.ok(api.commands.filter(top => top > 500 && top < 3500).length > 3);
    api.cancelBottomScroll();
    const count = api.commands.length;
    api.layout.height += 500;
    api.frames(10);
    assert.equal(api.commands.length, count);
  } finally {
    api.cancelBottomScroll();
  }
});

test('explicit follow keeps a third-screen buffer and settles smoothly after completed layout stabilizes', async () => {
  const api = controller(false, false, 'APP-ANDROID');
  try {
    api.layout.height = 3500;
    api.setState('processing');
    await api.onScrollButtonClick();
    api.frames(1600);
    assert.ok(Math.abs(api.layout.top - (3000 - 500 / 3)) <= 1);
    api.message.body += ' more output';
    api.layout.height += 500;
    api.frames(1600);
    assert.ok(Math.abs(api.layout.top - (3500 - 500 / 3)) <= 1);
    api.setState('completed');
    api.frames(5);
    assert.ok(api.layout.top < 3500);
    // Completion state arrives before the final rendered callback in the real runner.
    api.message.rendered = true;
    api.frames(1600);
    assert.ok(Math.abs(api.layout.top - 3500) <= 1);
    const count = api.commands.length;
    api.frames(10);
    assert.equal(api.commands.length, count);
    assert.deepEqual(api.reactiveCommands, []);
  } finally {
    api.cancelBottomScroll();
  }
});

test('iOS completion follows a late height change after first reaching the bottom', async () => {
  const api = controller(false, true, 'APP-IOS');
  try {
    api.layout.height = 3500;
    api.setState('processing');
    await api.onScrollButtonClick();
    api.frames(1600);
    api.message.rendered = true;
    api.setState('completed');
    for (let i = 0; i < 100 && 3000 - api.layout.top > 1; i++) api.frames(1);
    assert.ok(Math.abs(api.layout.top - 3000) <= 1);
    api.frames(14);

    api.layout.height += 104;
    api.frames(100);
    assert.ok(Math.abs(api.layout.top - 3104) <= 1);

    api.layout.height += 100;
    api.frames(100);
    assert.ok(Math.abs(api.layout.top - 3104) <= 1);
  } finally { api.cancelBottomScroll(); }
});

test('iOS releases the streaming buffer before final presentation is ready', async () => {
  const api = controller(true, true, 'APP-IOS');
  try {
    api.layout.height = 3500;
    api.setState('processing');
    await api.onScrollButtonClick();
    api.frames(160);
    assert.ok(api.layout.top < 2900);

    api.setState('completed');
    api.frames(160);
    assert.ok(Math.abs(api.layout.top - 3000) <= 1);

    api.layout.height += 18;
    api.frames(160);
    assert.ok(Math.abs(api.layout.top - 3018) <= 1);
  } finally { api.cancelBottomScroll(); }
});

test('interrupting explicit follow prevents output and completion from resuming motion', async () => {
  const api = controller();
  try {
    api.setState('processing');
    await api.onScrollButtonClick();
    api.frames(10);
    api.cancelBottomScroll();
    const count = api.commands.length;
    api.layout.height += 1000;
    api.message.body += ' new output';
    api.frames(30);
    api.setState('completed');
    api.frames(30);
    assert.equal(api.commands.length, count);
  } finally {
    api.cancelBottomScroll();
  }
});

test('completed replies use animated jumps in both directions across corrected virtual heights', async () => {
  const api = controller();
  api.setState('completed');
  await api.onScrollButtonClick();
  assert.equal(api.layout.top, 2500);
  assert.deepEqual(api.animatedCommands, [500, 2500]);
  api.scrollInBottom.value = true;
  await api.onScrollButtonClick();
  assert.equal(api.layout.top, 0);
  assert.deepEqual(api.animatedCommands, [500, 2500, 0]);
});

test('completion drains the final buffer and stop never restarts following', () => {
  for (const terminal of ['completed', 'stop']) {
    const api = controller();
    try {
      api.layout.height = 3000;
      api.startFollow();
      api.frames(1600);
      const held = api.layout.top;
      api.layout.height += 500;
      api.message.rendered = true;
      api.setState(terminal);
      api.frames(1600);
      assert.ok(Math.abs(api.layout.top - (terminal === 'completed' ? 3000 : held)) <= 1);
      const finalTop = api.layout.top;
      api.layout.height += 500;
      api.frames(1600);
      assert.equal(api.layout.top, finalTop);
    } finally { api.cancelBottomScroll(); }
  }
});

test('a completed reply waits for delayed image commits within the same click', async () => {
  const api = controller(true);
  setTimeout(() => { api.layout.height = 4000; api.display.final = {}; }, 120);
  await api.scrollToLastMsg();
  assert.equal(api.layout.top, 3500);
});

test('new output cancels presentation correction instead of turning into auto-follow', async () => {
  const api = controller(true);
  setTimeout(() => { api.message.body += ' new output'; }, 70);
  await api.scrollToLastMsg();
  const top = api.layout.top;
  api.layout.height += 500;
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.equal(api.layout.top, top);
});

test('a new last message cancels the old click', async () => {
  const api = controller(true);
  setTimeout(() => { api.uniAi.lastAiMsg = { _id: 'new', body: '', rendered: false }; }, 70);
  await api.scrollToLastMsg();
  assert.equal(api.display.final, null);
});

function initialController() {
  const full = readFileSync(new URL('../uni_modules/uni-ai-x/components/uni-ai-chat.uvue', import.meta.url), 'utf8');
  const source = full.slice(full.indexOf('async function positionInitialHistory'), full.indexOf('\n\tlet bottomScrollVersion'));
  const commands = [], timers = [];
  const context = {
    bottomScrollVersion: 0, viewDisposed: false, chatActiveId: { value: 'chat' },
    state: { value: 'completed' },
    initialPositioning: { value: true }, nextTick: () => Promise.resolve(),
    setTimeout: callback => timers.push(callback),
    console: { log() {} },
    scrollTop: { set value(top) { commands.push(top); } },
    uni: { getElementById: () => ({ scrollHeight: commands.length === 0 ? 1000 : 3000,
      getBoundingClientRect: () => ({ height: 500 }) }) },
  };
  const run = vm.runInNewContext(stripTypeScriptTypes(source) + ';positionInitialHistory', context);
  const tick = async () => { await Promise.resolve(); timers.shift()?.(); await Promise.resolve(); };
  return { context, commands, timers, run, tick };
}

test('initial positioning reveals corrected history within a fixed budget without waiting for resources', async () => {
  const api = initialController();
  const pending = api.run('chat');
  for (let i = 0; i < 20 && api.context.initialPositioning.value; i++) await api.tick();
  await pending;
  assert.equal(api.context.initialPositioning.value, false);
  assert.equal(api.commands.at(-1), 2500);
  assert.equal(api.timers.length, 0);
  const count = api.commands.length;
  await api.tick();
  assert.equal(api.commands.length, count);
});

test('touch cancels initial correction and reveals history without issuing another jump', async () => {
  const api = initialController();
  const pending = api.run('chat');
  api.context.bottomScrollVersion++;
  for (let i = 0; i < 20 && api.context.initialPositioning.value; i++) await api.tick();
  await pending;
  assert.equal(api.commands.length, 0);
  assert.equal(api.context.initialPositioning.value, false);
});

test('Harmony follow owns bottom flags and skips redundant scrollend geometry checks', () => {
  const full = readFileSync(new URL('../uni_modules/uni-ai-x/components/uni-ai-chat.uvue', import.meta.url), 'utf8');
  const source = preprocess(full.slice(full.indexOf('\tfunction updateScrollInBottom()'), full.indexOf('\n\twatch(chatActiveId,', full.indexOf('\tfunction updateScrollInBottom()'))), 'APP-HARMONY');
  const ticks = [];
  const context = { bottomFollowEnabled: true, scrollBottomCheckQueued: false, viewDisposed: false,
    scrollInBottom: { value: false }, scrollHasOverflow: { value: false }, nextTick: fn => ticks.push(fn),
    uni: { getElementById: () => ({ scrollHeight: 600, scrollTop: 100, getBoundingClientRect: () => ({ height: 500 }) }) } };
  const api = vm.runInNewContext(stripTypeScriptTypes(source) + '\n({ setIsInScrollBottom, updateScrollInBottom })', context);
  api.setIsInScrollBottom(); api.updateScrollInBottom();
  assert.equal(ticks.length, 0);
  context.bottomFollowEnabled = false;
  api.setIsInScrollBottom(); ticks.shift()();
  context.bottomFollowEnabled = true;
  ticks.shift()();
  assert.equal(context.scrollInBottom.value, false, 'discard a queued check when follow resumes');
  context.bottomFollowEnabled = false;
  api.updateScrollInBottom(); ticks.shift()();
  assert.equal(context.scrollInBottom.value, true);
  assert.equal(context.scrollHasOverflow.value, true);
});
