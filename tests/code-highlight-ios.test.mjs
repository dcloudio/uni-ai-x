import assert from 'node:assert/strict';
import test from 'node:test';
import { loadUts } from './uts-loader.mjs';

class IToken {
  constructor(startIndex, endIndex, scopes) { Object.assign(this, { startIndex, endIndex, scopes }); }
}
class ILineTokens {
  constructor(tokens) { this.tokens = tokens; }
}
const page = loadUts('uni_modules/uni-ai-x/sdk/parseCode-textmate.uts', ['tokensForLine'], { MarkdownToken: {} });
const rich = loadUts('uni_modules/uni-ai-x/utssdk/worker/markdown-rich-text.uts', ['markdownCodeTokenToRichTextNodes']);
const iosPage = loadUts('uni_modules/uni-ai-x/sdk/parseCode-textmate.uts', ['decodeIosCodeTokens'], { MarkdownToken: {} }, ['APP', 'APP-IOS']);

test('iOS presentation Worker finishes incremental highlights without waiting for a host queue', () => {
  const lifecycle = [];
  const { CreateHighLighter } = setup(
    () => [{ start: 0, end: 5, token: 'storage.type.js' }], lifecycle);
  const api = loadUts('uni_modules/uni-ai-x/utssdk/worker/code-highlight.uts',
    ['requestCachedCodeText', 'releaseCodeHighlightSessions'], {
      CreateHighLighter,
      uni: { getFileSystemManager: () => ({ readFileSync: () => '{}' }) },
    }, ['APP', 'APP-IOS']);
  const results = [];
  const receive = result => results.push(result);
  api.requestCachedCodeText(receive, 'message', 'code', 'const x = 1', 'js');
  api.requestCachedCodeText(receive, 'message', 'code', 'const x = 1\nconst y = 2', 'js');
  assert.equal(results.length, 2);
  assert.equal(results[1].error, null);
  assert.equal(results[1].lines[1][0].className, 'storage');
  assert.deepEqual(lifecycle.map(([action]) => action), ['create']);
  api.releaseCodeHighlightSessions('message');
  assert.deepEqual(lifecycle.map(([action]) => action), ['create', 'destroy']);
});

function setup(nativeTokens = () => [], lifecycle = []) {
  class ScopeparserBridge {
    addGrammar() {
      const handle = {};
      lifecycle.push(['create', handle]);
      return handle;
    }
    tokenizeLine(_handle, _language, text) { return JSON.stringify(nativeTokens(text)); }
    resetStackHandle() {}
    destroyStackHandle(handle) { lifecycle.push(['destroy', handle]); }
  }
  class DispatchQueue {
    static main = { async: queueMicrotask };
    async(work) { queueMicrotask(work); }
  }
  return loadUts('uni_modules/uni-highlight/utssdk/app-ios/index.uts',
    ['mapByteOffsetsToCharOffsets', 'CreateHighLighter'], {
      IToken, ILineTokens, ScopeparserBridge, DispatchQueue, label: null, execute: null,
      JSON: { stringify: JSON.stringify, parseArray: JSON.parse },
      // The JS loader evaluates UTS native argument labels as assignments.
      withLangId: null, jsonText: null, withHandle: null, langId: null, text: null,
    }, ['APP', 'APP-IOS']);
}

function display(source, tokens) {
  const api = setup();
  const converted = api.mapByteOffsetsToCharOffsets(source, tokens);
  const lines = page.tokensForLine(source, new ILineTokens(converted.map(token =>
    new IToken(token.start, token.end, token.token.split(' ')))));
  assert.equal(lines.map(token => token.text).join(''), source);
  return Array.from(lines, token => ({ text: token.text, className: token.className }));
}

test('iOS keeps unhighlighted gaps, tails, indentation and empty token lines', () => {
  assert.deepEqual(display('const value = 123;', [
    { start: 0, end: 5, token: 'storage.type.js' },
    { start: 14, end: 17, token: 'constant.numeric.js' },
  ]), [
    { text: 'const', className: 'storage' },
    { text: ' value = ', className: '' },
    { text: '123', className: 'constant' },
    { text: ';', className: '' },
  ]);
  assert.deepEqual(display('  unclassified();', []), [{ text: '  unclassified();', className: '' }]);
  assert.deepEqual(display('', []), []);
});

test('iOS UTF-8 ranges color the intended UTF-16 text after Chinese and emoji', () => {
  const prefix = '// 中文😀 ';
  const start = Buffer.byteLength(prefix);
  assert.deepEqual(display(prefix + 'value;', [{ start, end: start + 5, token: 'variable.other.js' }]), [
    { text: prefix, className: '' },
    { text: 'value', className: 'variable' },
    { text: ';', className: '' },
  ]);
});

test('iOS rejects invalid byte boundaries and does not duplicate overlapping ranges', () => {
  const source = '中😀x';
  assert.deepEqual(display(source, [
    { start: 1, end: 7, token: 'string' },
    { start: 3, end: 5, token: 'comment' },
    { start: -1, end: 100, token: 'keyword' },
  ]), [{ text: source, className: '' }]);
  assert.deepEqual(display('abcdef', [
    { start: 0, end: 4, token: 'keyword' },
    { start: 2, end: 6, token: 'string' },
  ]), [{ text: 'abcd', className: 'keyword' }, { text: 'ef', className: 'string' }]);
});

test('all iOS tokenizer entry points preserve source and produce matching colors', async () => {
  const { CreateHighLighter } = setup(() => [{ start: 7, end: 8, token: 'variable.other.js' }]);
  const highlighter = new CreateHighLighter({ languages: { javascript: {} } });
  const source = '中😀x;';
  const results = [
    await highlighter.tokenizeLine('javascript', source, null),
    (await highlighter.tokenizeLines('session', 'javascript', [source], true))[0],
    (await highlighter.tokenizeFullText('javascript', source))[0],
    iosPage.decodeIosCodeTokens(await highlighter.tokenizeLinesJson('json-session', 'javascript', [source], true), [source])[0],
  ];
  for (const result of results) {
    assert.equal(Object.getPrototypeOf(result).constructor.name, 'Object');
    for (const token of result.tokens) assert.equal(Object.getPrototypeOf(token).constructor.name, 'Object');
    const transferred = JSON.parse(JSON.stringify(result));
    assert.ok(Array.isArray(transferred.tokens));
    const tokens = page.tokensForLine(source, transferred);
    assert.equal(tokens.map(token => token.text).join(''), source);
    assert.equal(tokens.find(token => token.className === 'variable').text, 'x');
    const nodes = rich.markdownCodeTokenToRichTextNodes({ type: 'code_block', text: source, codeTokens: [tokens] });
    const textOf = node => node.type === 'text' ? node.text : (node.children ?? []).map(textOf).join('');
    assert.equal(nodes.map(textOf).join(''), source);
  }
});

test('iOS JSON boundary rejects missing fields, invalid ranges and source loss', () => {
  for (const rows of [[{}], [{ tokens: [] }], [{ tokens: [{ startIndex: 0, endIndex: 1, scopes: [] }] }],
    [{ tokens: [{ startIndex: 0, endIndex: 3, scopes: 'keyword' }] }],
    [{ tokens: [{ startIndex: -1, endIndex: 3, scopes: [] }] }]]) {
    assert.throws(() => iosPage.decodeIosCodeTokens(JSON.stringify(rows), ['abc']));
  }
  assert.throws(() => iosPage.decodeIosCodeTokens('not json', ['abc']));
});

test('iOS queues release between pending batches sharing a session ID', async () => {
  const lifecycle = [];
  const { CreateHighLighter } = setup(undefined, lifecycle);
  const highlighter = new CreateHighLighter({ languages: { javascript: {} } });
  const before = highlighter.tokenizeLinesJson('session', 'javascript', ['old'], false);
  highlighter.releaseSession('session');
  const after = highlighter.tokenizeLinesJson('session', 'javascript', ['new'], false);
  assert.deepEqual(lifecycle, []);
  await Promise.all([before, after]);
  assert.deepEqual(lifecycle.map(([event]) => event), ['create', 'destroy', 'create']);
  assert.equal(lifecycle[0][1], lifecycle[1][1]);
  assert.notEqual(lifecycle[0][1], lifecycle[2][1]);
});

test('iOS serializes only the first requested grammar and reuses it across sessions', async () => {
  const { CreateHighLighter } = setup();
  const serialized = [];
  const grammar = language => ({ toJSON() { serialized.push(language); return {}; } });
  const highlighter = new CreateHighLighter({
    languages: { javascript: grammar('javascript'), python: grammar('python') },
  });
  assert.deepEqual(serialized, []);
  await highlighter.tokenizeLinesJson('first', 'javascript', ['const x = 1'], true);
  await highlighter.tokenizeLinesJson('second', 'javascript', ['const y = 2'], true);
  assert.deepEqual(serialized, ['javascript']);
});
