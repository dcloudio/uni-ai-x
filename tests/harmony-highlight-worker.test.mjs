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

function setup() {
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
    clearTimeout, setTimeout, releaseCodeHighlightSessions: id => releases.push(id),
    closeCodeHighlightWorker: () => closed, setCodeHighlightGrammarRoot: root => roots.push(root),
  }, flags);
  const worker = new AiPresentationWorkerTask();
  const prepare = (id, text) => worker.onMessage({ action: 'prepare', id, theme: 'light', grammarRoot: '/sandbox/grammar',
    done: true, ops: [{ op: 3, content: text, kind: 'code', index: 0, unchanged: false }] });
  const finish = request => request.callback({ language: 'js', error: null,
    lines: request.text.split('\n').map(text => [{ text, className: 'keyword' }]) });
  return { worker, prepare, finish, requests, messages, releases, roots, close };
}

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

test('Harmony page consumes worker HTML patches without invoking its highlighter', async () => {
  let response;
  const api = loadUts('uni_modules/uni-ai-x/sdk/uni-ai-md-stream-store.uts',
    ['uniAiMdStreamApply', 'uniAiMdStreamGetBlocks', 'uniAiMdStreamGetRevision'], {
      ref: value => ({ value }), reactive: value => value, UniAiMdHtmlStreamAdapter: class {},
      prepareAndroidPresentation: (_id, _ops, _done, _theme, listener) => { response = listener; },
      prepareCodeBlocks: () => { throw new Error('Highlighter ran on the page'); },
      prepareNativeInlineMathBlocks() {}, prepareNativeMermaidBlocks() {},
    }, flags);
  api.uniAiMdStreamApply('m', [{ op: 3, content: 'source', kind: 'code', index: 0 }]);
  await turn();
  const send = (html, prefix) => response({ action: 'blocks', length: 1, settled: false,
    changes: [{ index: 0, block: { kind: 'code', key: 'c', codeHtml: html, codeHtmlPrefix: prefix,
      text: 'source', svgSource: '' } }] });
  send('<pre>first</pre>', 0); await turn();
  const revision = api.uniAiMdStreamGetRevision('m');
  send('<pre>second</pre>', '<pre>first</pre>'.length); await turn();
  assert.equal(api.uniAiMdStreamGetBlocks('m')[0].codeHtml, '<pre>first</pre><pre>second</pre>');
  assert.ok(api.uniAiMdStreamGetRevision('m') > revision);
});
