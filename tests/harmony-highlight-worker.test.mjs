import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadUts } from './uts-loader.mjs';

const flags = ['APP', 'APP-HARMONY'];
const turn = () => new Promise(resolve => setImmediate(resolve));

test('Harmony presentation localizes repeated formula SVGs and preserves failed sources', () => {
  const writes = [];
  const { prepareHarmonyPresentationSvg } = loadUts(
    'uni_modules/uni-ai-x/utssdk/worker/snapshot-files-harmony.uts', ['prepareHarmonyPresentationSvg'], {
      util: { Base64Helper: class { decodeSync(value) {
        if (value === 'AAAA') throw new Error('write failure');
        return new Uint8Array([1]);
      } } },
      fs: {
        OpenMode: { CREATE: 1, WRITE_ONLY: 2, TRUNC: 4 },
        accessSync() { return true; },
        openSync: path => ({ fd: path }),
        writeSync(path) { writes.push(path); return 1; },
        closeSync() {},
      },
    }, flags);
  const svg = 'data:image/svg+xml;base64,PHN2Zz4=';
  const failed = 'data:image/svg+xml;base64,AAAA';
  const math = { src: svg, width: 20 };
  const block = { kind: 'table', svgSource: svg, math, mermaidImageSource: failed,
    table: { html: 'previous' }, html: '<img class="math" src="' + svg + '">' };
  assert.equal(prepareHarmonyPresentationSvg(block, '/cache', 'unifile://cache'), false);
  assert.equal(writes.length, 1);
  assert.match(block.svgSource, /^unifile:\/\/cache\/worker-/);
  assert.equal(block.math.src, block.svgSource);
  assert.equal(math.src, svg);
  assert.ok(block.html.includes(block.svgSource));
  assert.equal(block.table, null);
  assert.equal(block.mermaidImageSource, failed);
});

function setup(timers = { clearTimeout, setTimeout }) {
  const requests = [], messages = [], releases = [], roots = [];
  const rich = loadUts('uni_modules/uni-ai-x/utssdk/worker/markdown-rich-text.uts', ['markdownCodeTokenToRichTextNodes']);
  const code = loadUts('uni_modules/uni-ai-x/utssdk/worker/code-presentation.uts', ['prepareCodeBlocks', 'buildCodeHtmlPatch'], {
    ...rich, requestCachedCodeText: (callback, id, key, text) => requests.push({ callback, id, key, text }),
  }, flags);
  class WorkerTaskImpl { postMessage(message) { messages.push(message); } }
  class UniAiMdHtmlStreamAdapter {
    blocks = [];
    applyOps(ops) { this.blocks = ops.map(op => ({ kind: 'code', key: 'code-0', text: op.content, language: 'js',
      isComplete: true, html: '', codeTokens: [], columnWidths: [], rowTextWidths: [] })); }
    markComplete() {}
    getBlocks() { return this.blocks; }
  }
  let close;
  const closed = new Promise(resolve => { close = resolve; });
  const { AiPresentationWorkerTask } = loadUts('uni_modules/uni-ai-x/workers/aiPresentationWorkerTask.uts', ['AiPresentationWorkerTask'], {
    WorkerTaskImpl, UniAiMdHtmlStreamAdapter, ...code, nativeRenderBlock: block => ({ ...block }),
    ...timers, releaseCodeHighlightSessions: id => releases.push(id),
    closeCodeHighlightWorker: () => closed, setCodeHighlightGrammarRoot: root => roots.push(root),
  }, flags);
  const worker = new AiPresentationWorkerTask();
  const prepare = (id, text, done = true) => worker.onMessage({ action: 'prepare', id, theme: 'light', grammarRoot: '/sandbox/grammar',
    done, ops: [{ op: 3, content: text, kind: 'code', index: 0, unchanged: false }] });
  const finish = request => request.callback({ language: 'js', error: null,
    lines: request.text.split('\n').map(text => [{ text, className: 'keyword' }]) });
  return { worker, prepare, finish, requests, messages, releases, roots, close };
}

test('Harmony Worker reuses completed HTML when the final parser output changes only boundary newlines', () => {
  const messages = [], timers = [];
  let conversions = 0;
  let signatureCalls = 0;
  let raw = [{ kind: 'html', key: 'heading', html: '<h3>Heading</h3>', text: '', isComplete: true }];
  const { AiPresentationWorkerTask, normalizeBlockBoundaryWhitespace } = loadUts('uni_modules/uni-ai-x/workers/aiPresentationWorkerTask.uts',
    ['AiPresentationWorkerTask', 'normalizeBlockBoundaryWhitespace'], {
      JSON: { ...JSON, stringify(value) { if (raw.includes(value)) signatureCalls++; return JSON.stringify(value); } },
      WorkerTaskImpl: class { postMessage(message) { messages.push(message); } },
      UniAiMdHtmlStreamAdapter: class { getBlocks() { return raw; } },
      nativeRenderBlock(block, done) { conversions++; return { ...block, isComplete: done || block.isComplete }; },
      prepareCodeBlocks: (_id, blocks, publish) => publish(blocks), buildCodeHtmlPatch: () => ({ html: '', prefixLength: 0 }),
      prepareUniAiMdHtml: html => html, linkMarkdownFootnotes: html => html, linkSearchCitations: html => html,
      setCodeHighlightGrammarRoot() {}, setTimeout(callback) { timers.push(callback); return timers.length; }, clearTimeout() {},
    }, flags);
  const worker = new AiPresentationWorkerTask();
  const prepare = done => worker.onMessage({ action: 'prepare', id: 'm', theme: 'light', ops: [], done });
  prepare(false); timers.shift()();
  assert.equal(conversions, 1);
  assert.equal(signatureCalls, 1);
  prepare(true);
  assert.equal(conversions, 1, 'completed block is not prepared again');
  assert.equal(signatureCalls, 1, 'the unchanged raw entry is not serialized again');
  assert.equal(messages.at(-1).changes.length, 0);
  raw = [{ ...raw[0], html: '\n<h3>Heading</h3>\n' }];
  prepare(true);
  assert.equal(messages.at(-1).changes.length, 0);
  raw = [{ ...raw[0], html: '<h3>Changed</h3>' }];
  prepare(true);
  assert.equal(messages.at(-1).changes[0].block.html, '<h3>Changed</h3>');
  assert.equal(signatureCalls, 3);
  raw[0].html = '<h3>Extended</h3>';
  prepare(true);
  assert.equal(signatureCalls, 4, 'in-place merged HTML must invalidate the memo');
  assert.equal(messages.at(-1).changes[0].block.html, '<h3>Extended</h3>');
  raw = [{ ...raw[0] }];
  prepare(true);
  assert.equal(signatureCalls, 5, 'a replaced entry is checked even when its content is identical');
  assert.equal(messages.at(-1).changes.length, 0);
  assert.equal(normalizeBlockBoundaryWhitespace(' <span>inline</span> '), ' <span>inline</span> ');
  assert.equal(normalizeBlockBoundaryWhitespace('\n<p>  keep  </p>\n'), '<p>  keep  </p>');
});

test('presentation groups later updates and flushes pending content immediately on completion', () => {
  const pending = new Map();
  let nextTimer = 0;
  const api = setup({
    setTimeout(callback, delay) {
      pending.set(++nextTimer, { callback, delay });
      return nextTimer;
    },
    clearTimeout(id) { pending.delete(id); },
  });
  const flushTimer = delay => {
    assert.equal(pending.size, 1);
    const [id, timer] = [...pending][0];
    assert.equal(timer.delay, delay);
    pending.delete(id);
    timer.callback();
  };

  api.prepare('m', 'const first = 1;', false);
  flushTimer(64);
  assert.equal(api.requests.at(-1).text, 'const first = 1;');

  const firstCount = api.requests.length;
  api.prepare('m', 'const second = 2;', false);
  api.prepare('m', 'const third = 3;', false);
  assert.equal(api.requests.length, firstCount);
  flushTimer(288);
  assert.equal(api.requests.length, firstCount + 1);
  assert.equal(api.requests.at(-1).text, 'const third = 3;');

  api.prepare('m', 'const pending = 4;', false);
  api.prepare('m', 'const final = 5;');
  assert.equal(pending.size, 0);
  assert.equal(api.requests.at(-1).text, 'const final = 5;');
});

test('Harmony worker publishes source then highlighted HTML and settles after highlighting', () => {
  const api = setup();
  api.worker.entry();
  assert.equal(api.messages[0].protocol, 10);
  api.prepare('m', 'const a = 1;');
  assert.equal(api.messages.at(-1).settled, false);
  api.finish(api.requests[0]);
  const result = api.messages.at(-1);
  assert.equal(result.settled, true);
  assert.equal(result.changes[0].block.codeHighlightedText, 'const a = 1;');
  assert.match(result.changes[0].block.codeHtml, /color:/);
  assert.deepEqual(api.roots, ['/sandbox/grammar']);
});

test('Harmony worker HTML patches reconstruct both streamed lines without losing the stable prefix', () => {
  const api = setup();
  let html = '';
  const reconstruct = start => {
    for (const message of api.messages.slice(start)) for (const change of message.changes ?? []) {
      const block = change.block;
      assert.ok(block.codeHtmlPrefix <= html.length);
      html = html.slice(0, block.codeHtmlPrefix) + block.codeHtml;
    }
  };
  api.prepare('m', 'const a = 1;'); api.finish(api.requests[0]); reconstruct(0);
  const previous = api.messages.length;
  api.prepare('m', 'const a = 1;\nconst b = 2;'); api.finish(api.requests[1]); reconstruct(previous);
  assert.match(html, /const\u00a0a\u00a0=\u00a01;/);
  assert.match(html, /const\u00a0b\u00a0=\u00a02;/);
  assert.ok(api.messages.slice(previous).some(message => message.changes[0]?.block.codeHtmlPrefix > 0));
});

test('release rejects late highlight results and close waits for native session cleanup', async () => {
  const api = setup();
  api.prepare('m', 'const old = 1;');
  api.worker.onMessage({ action: 'release', id: 'm' });
  const count = api.messages.length;
  api.finish(api.requests[0]);
  assert.equal(api.messages.length, count);
  assert.deepEqual(api.releases, ['m']);
  api.worker.onMessage({ action: 'close' });
  await turn();
  assert.equal(api.messages.some(message => message.action === 'closed'), false);
  api.close(); await turn();
  assert.equal(api.messages.at(-1).action, 'closed');
});

test('Harmony worker reads grammar through native filesystem without main-thread uni APIs', async () => {
  const reads = [];
  class CreateHighLighter {
    constructor(options) { assert.ok(options.languages.javascript); }
    async tokenizeLines(_id, _language, lines) {
      return lines.map(line => ({ tokens: [{ startIndex: 0, endIndex: line.length, scopes: ['storage.type.js'] }] }));
    }
  }
  const api = loadUts('uni_modules/uni-ai-x/utssdk/worker/code-highlight.uts', ['setCodeHighlightGrammarRoot', 'requestCachedCodeText'], {
    CreateHighLighter, console, fs: { readTextSync(path) {
      reads.push(path);
      return readFileSync(new URL('../static/app/uni-highlight-grammar/' + path.split('/').at(-1), import.meta.url), 'utf8');
    } },
  }, flags);
  api.setCodeHighlightGrammarRoot('/sandbox/grammar');
  const result = await new Promise(resolve => api.requestCachedCodeText(resolve, 'm', 'c', 'const value = 1;', 'js'));
  assert.equal(result.error, null);
  assert.equal(result.lines[0][0].className, 'storage');
  assert.equal(reads.length, 21);
  assert.ok(reads.every(path => path.startsWith('/sandbox/grammar/')));
});

test('Harmony publishes consecutive worker HTML patches together on the next frame', async () => {
  let response;
  let resourceReady;
  const frames = new Map();
  let frameId = 0;
  const api = loadUts('uni_modules/uni-ai-x/sdk/uni-ai-md-stream-store.uts',
    ['uniAiMdStreamApply', 'uniAiMdStreamGetBlocks', 'uniAiMdStreamGetRevision',
      'uniAiMdStreamMarkComplete', 'uniAiMdStreamIsSettled'], {
      ref: value => ({ value }), reactive: value => value, UniAiMdHtmlStreamAdapter: class {},
      prepareAndroidPresentation: (_id, _ops, _done, _theme, listener) => { response = listener; },
      prepareCodeBlocks: () => { throw new Error('Highlighter ran on the page'); },
      uniAiMdHtmlBlocksToTextBlocks: blocks => blocks,
      prepareNativeInlineMathBlocks() {},
      prepareNativeMermaidBlocks(_blocks, _theme, changed) { resourceReady = changed; },
      requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
      cancelAnimationFrame: id => frames.delete(id),
    }, flags);
  api.uniAiMdStreamApply('m', [{ op: 3, content: 'source', kind: 'code', index: 0 }]);
  await turn();
  const send = (html, prefix) => response({ action: 'blocks', length: 1, settled: true, body: '',
    theme: 'light', windowWidth: 360,
    changes: [{ index: 0, block: { kind: 'code', key: 'c', codeHtml: html, codeHtmlPrefix: prefix,
      text: 'source', svgSource: '', columnWidths: [], rowTextWidths: [] } }] });
  send('<pre>first</pre>', 0); await turn();
  send('<pre>second</pre>', '<pre>first</pre>'.length); await turn();
  resourceReady();
  assert.equal(frames.size, 1);
  assert.equal(api.uniAiMdStreamGetRevision('m'), 0);
  assert.equal(api.uniAiMdStreamGetBlocks('m').length, 0);
  const callback = [...frames.values()][0];
  frames.clear();
  callback();
  assert.equal(api.uniAiMdStreamGetBlocks('m')[0].codeHtml, '<pre>first</pre><pre>second</pre>');
  assert.equal(api.uniAiMdStreamGetRevision('m'), 1);

  send('<pre>third</pre>', 0);
  assert.equal(frames.size, 1);
  api.uniAiMdStreamMarkComplete('m');
  await turn();
  send('<pre>complete</pre>', '<pre>third</pre>'.length);
  await turn();
  assert.equal(frames.size, 0);
  assert.equal(api.uniAiMdStreamGetBlocks('m')[0].codeHtml, '<pre>third</pre><pre>complete</pre>');
  assert.equal(api.uniAiMdStreamIsSettled('m'), true);

  api.uniAiMdStreamApply('second', [{ op: 3, content: 'source', kind: 'code', index: 0 }]);
  await turn();
  send('<pre>before error</pre>', 0);
  assert.equal(frames.size, 1);
  response({ action: 'error' });
  assert.equal(frames.size, 0);
  const failed = api.uniAiMdStreamGetBlocks('second');
  assert.equal(failed[0].codeHtml, '<pre>before error</pre>');
  assert.equal(failed[1].kind, 'render-error');
});

test('Harmony coalesces streaming preparation and flushes completion without waiting for the timer', async () => {
  const submissions = [];
  const timers = new Map();
  let timerId = 0;
  const api = loadUts('uni_modules/uni-ai-x/sdk/uni-ai-md-stream-store.uts',
    ['uniAiMdStreamApply', 'uniAiMdStreamMarkComplete', 'uniAiMdStreamRelease', 'uniAiMdStreamSetTheme'], {
      ref: value => ({ value }), reactive: value => value,
      UniAiMdHtmlStreamAdapter: class { reset() {} },
      prepareAndroidPresentation: (id, ops, done, theme) => submissions.push({ id, ops, done, theme }),
      setTimeout: (callback, delay) => { timers.set(++timerId, { callback, delay }); return timerId; },
      clearTimeout: id => timers.delete(id),
      forgetMessageRenderTasks() {}, releaseAndroidPresentation() {}, releaseCodeHighlightSessions() {},
    }, flags);
  const apply = (id, content) => api.uniAiMdStreamApply(id, [{ op: 3, kind: 'html', content, index: 0 }]);
  const tick = () => { const pending = [...timers.values()]; timers.clear(); pending.forEach(({ callback }) => callback()); };

  apply('m', 'first');
  await turn();
  assert.equal(submissions.length, 1);
  apply('m', 'second');
  apply('m', 'third');
  await turn();
  assert.equal(submissions.length, 1);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].delay, 75);
  tick();
  assert.equal(submissions.length, 2);
  assert.deepEqual(Array.from(submissions[1].ops, op => op.content), ['second', 'third']);

  apply('m', 'last');
  api.uniAiMdStreamMarkComplete('m');
  await turn();
  assert.equal(timers.size, 0);
  assert.equal(submissions.length, 3);
  assert.equal(submissions[2].done, true);
  assert.deepEqual(Array.from(submissions[2].ops, op => op.content), ['last']);

  apply('released', 'first');
  await turn();
  apply('released', 'discarded');
  const stale = [...timers.values()][0].callback;
  api.uniAiMdStreamRelease('released');
  assert.equal(timers.size, 0);
  stale();
  assert.equal(submissions.length, 4);

  apply('rebuild', 'first');
  await turn();
  apply('rebuild', 'discarded');
  const oldTheme = [...timers.values()][0].callback;
  api.uniAiMdStreamSetTheme('dark');
  assert.equal(timers.size, 0);
  apply('rebuild', 'new theme');
  oldTheme();
  await turn();
  assert.equal(submissions.length, 6);
  assert.equal(submissions[5].theme, 'dark');
  assert.deepEqual(Array.from(submissions[5].ops, op => op.content), ['new theme']);
});

test('Harmony resolves static presentation and cache paths once per worker generation', () => {
  const workers = [];
  const resolved = [];
  const env = { CACHE_PATH: 'unifile://cache/' };
  const api = loadUts('uni_modules/uni-ai-x/utssdk/runtime/presentation.uts',
    ['prepareAndroidPresentation', 'releaseAndroidPresentation'], {
      uni: { env, createWorker() {
        const worker = { messages: [], terminated: false,
          onMessage(listener) { this.receive = listener; }, onError() {},
          postMessage(message) { this.messages.push(message); },
          terminate() { this.terminated = true; },
        };
        workers.push(worker);
        return worker;
      } },
      realHarmonyAssetPath(path) { resolved.push(path); return '/sandbox/' + path; },
      setTimeout: () => 1, clearTimeout() {},
    }, flags);
  const prepare = id => api.prepareAndroidPresentation(id, [], false, 'light', () => {});
  prepare('a');
  prepare('a');
  prepare('b');
  assert.equal(resolved.length, 2);
  workers[0].receive({ action: 'ready', protocol: 10 });
  assert.equal(workers[0].messages.length, 3);
  prepare('b');
  assert.equal(resolved.length, 2);
  for (const message of workers[0].messages) {
    assert.equal(message.grammarRoot, '/sandbox//static/app/uni-highlight-grammar');
    assert.equal(message.svgDisplayRoot, 'unifile://cache/ai-svg-cache');
    assert.equal(message.svgRoot, '/sandbox/unifile://cache/ai-svg-cache');
  }
  api.releaseAndroidPresentation('a');
  api.releaseAndroidPresentation('b');
  workers[0].receive({ action: 'closed' });
  assert.equal(workers[0].terminated, true);
  env.CACHE_PATH = 'unifile://cache/new/';
  prepare('c');
  workers[1].receive({ action: 'ready', protocol: 10 });
  assert.equal(resolved.length, 4);
  assert.equal(workers[1].messages[0].svgDisplayRoot, 'unifile://cache/new/ai-svg-cache');
});

test('Harmony resolves snapshot asset paths once per worker generation', () => {
  const workers = [];
  const resolved = [];
  const env = { USER_DATA_PATH: 'unifile://data', CACHE_PATH: 'unifile://cache' };
  const { requestSnapshotWork } = loadUts('uni_modules/uni-ai-x/utssdk/runtime/snapshot-worker.uts', ['requestSnapshotWork'], {
    uni: { env, createWorker() {
      const worker = { messages: [], onMessage(listener) { this.receive = listener; }, onError(listener) { this.fail = listener; },
        postMessage(message) { this.messages.push(message); }, terminate() {} };
      workers.push(worker);
      return worker;
    } },
    realHarmonyAssetPath(path) { resolved.push(path); return '/sandbox/' + path; },
    setTimeout: () => 1, clearTimeout() {}, console: { error() {} },
  }, flags);
  const request = () => requestSnapshotWork({ action: 'persist' }, () => {});
  request(); request(); request();
  assert.equal(resolved.length, 2);
  workers[0].receive({ action: 'ready' });
  request();
  assert.equal(resolved.length, 2);
  assert.equal(workers[0].messages.length, 4);
  for (const message of workers[0].messages) {
    assert.equal(message.assetRoot, '/sandbox/unifile://data/ai-render-assets/');
    assert.equal(message.assetDisplayRoot, 'unifile://data/ai-render-assets/');
    assert.equal(message.assetCacheRoot, '/sandbox/unifile://cache');
  }
  workers[0].fail('worker failure');
  env.USER_DATA_PATH = 'unifile://data/new';
  request();
  workers[1].receive({ action: 'ready' });
  assert.equal(resolved.length, 4);
  assert.equal(workers[1].messages[0].assetDisplayRoot, 'unifile://data/new/ai-render-assets/');
});
