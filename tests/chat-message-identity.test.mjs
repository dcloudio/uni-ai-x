import { loadUts } from './uts-loader.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';

function rowsHarness() {
  const full = readFileSync(new URL('../uni_modules/uni-ai-x/components/uni-ai-chat.uvue', import.meta.url), 'utf8');
  const source = full.slice(full.indexOf('\tconst messageComputations ='), full.indexOf('\n\tconst chatActiveId ='))
    .replace(/^\s*\/\/ #ifdef APP-HARMONY\b[\s\S]*?^\s*\/\/ #endif\s*$/gm, '');
  // Verified in HBuilderX 5.38's emitted Web module: for-of const becomes var.
  // Re-evaluate lazy rows after the loop, as Vue does when dependencies change.
  const lowered = stripTypeScriptTypes(source).replace('for (const msg of', 'for (var msg of');
  const messages = { value: [
    { _id: 'user-1', body: 'question-1' }, { _id: 'ai-1', body: 'answer-1' },
    { _id: 'user-2', body: 'question-2' }, { _id: 'ai-2', body: 'answer-2' },
  ] };
  const api = vm.runInNewContext(`(() => { ${lowered}
    return { rows: () => allRenderItems.value,
      invalidate: () => [...messageComputations.values()].flatMap(entry => entry.rows.value) };
  })()`, {
    msgList: messages,
    computed: read => ({ get value() { return read(); } }),
    buildMessageRows: msg => [{ key: msg._id, body: msg.body }],
  });
  return { messages, ...api };
}

test('invalidated rows retain message identity after a lowered for-of loop finishes', () => {
  const h = rowsHarness();
  h.rows();
  assert.deepEqual(Array.from(h.invalidate(), row => row.key), ['user-1', 'ai-1', 'user-2', 'ai-2']);
});

test('regenerating a later answer cannot overwrite earlier answers', () => {
  const h = rowsHarness();
  h.rows();
  h.messages.value[3].body = 'regenerated';
  assert.deepEqual(Array.from(h.invalidate(), row => row.body), ['question-1', 'answer-1', 'question-2', 'regenerated']);
});

test('append and replacement keep distinct keys and correct bodies across repeated rounds', () => {
  const h = rowsHarness();
  for (let round = 3; round <= 6; round++) {
    h.rows();
    h.messages.value.push({ _id: `user-${round}`, body: `question-${round}` }, { _id: `ai-${round}`, body: `answer-${round}` });
    h.rows();
    const rows = h.invalidate();
    assert.equal(new Set(rows.map(row => row.key)).size, h.messages.value.length);
    assert.deepEqual(Array.from(rows, row => row.body), h.messages.value.map(msg => msg.body));
  }
  h.messages.value[1] = { _id: 'ai-1', body: 'restored-answer-1' };
  h.rows();
  assert.equal(h.invalidate()[1].body, 'restored-answer-1');
});

test('Harmony virtualizes each prepared display block as a distinct, typed row', () => {
  const full = readFileSync(new URL('../uni_modules/uni-ai-x/components/uni-ai-chat.uvue', import.meta.url), 'utf8');
  const source = full.slice(full.indexOf('\tconst RENDER_ITEM_TYPE_USER'), full.indexOf('\n\tfunction getMarkdownBlocks')) +
    full.slice(full.indexOf('\tfunction markdownBlockItemType'), full.indexOf('\n\tconst messageComputations'));
  const enabled = [true];
  const harmony = source.split('\n').filter(line => {
    const directive = /^\s*\/\/\s*#(ifdef|ifndef|endif)\b\s*(.*)/.exec(line);
    if (!directive) return enabled.at(-1);
    if (directive[1] === 'endif') { enabled.pop(); return false; }
    const matches = directive[2].split('||').some(flag => ['APP', 'APP-HARMONY'].includes(flag.trim()));
    enabled.push(enabled.at(-1) && (directive[1] === 'ifdef' ? matches : !matches));
    return false;
  }).join('\n');
  const message = { _id: 'math-message', from_uid: 'uni-ai', body: 'sample', rendered: true };
  let blocks = Array.from({ length: 60 }, (_, i) => ({ kind: 'math', key: 'math-' + i }));
  let thought = '';
  let rowLookups = 0;
  const rowCache = new Map();
  rowCache.get = key => { rowLookups++; return Map.prototype.get.call(rowCache, key); };
  const layouts = loadUts('uni_modules/uni-ai-x/sdk/image-layout.uts', ['prepareMathViewLayout', 'prepareImageViewStyle']);
  const context = {
    ...layouts,
    uniAi: { lastAiMsg: message }, state: { value: 'completed' },
    getMarkdownBlocks: () => blocks, noBlocks: [], uniAiMdStreamIsSettled: () => true,
    hasMessageRenderTasks: () => false, hasChangedCommittedBlocks: () => false,
    MessageDisplayState: class {}, displayStates: new Map(), messageRowCache: new Map(), rowCache,
    uiTheme: { value: 'light' }, mathWindowWidth: { value: 360 },
    readMessageDisplay: (_state, msg, prepared) => ({
      blocks: prepared, think: thought, search: null, toolStatus: '', lateSearch: null, complete: true, tailMessage: msg,
    }),
  };
  const build = vm.runInNewContext(`(() => { ${stripTypeScriptTypes(harmony)}; return buildMessageRows })()`, context);
  const first = build(message);
  assert.equal(first.length, 61);
  assert.ok(first.every(row => row.parts.length === 1));
  assert.ok(first.slice(0, 60).every(row => row.parts[0].mathViewLayout != null));
  assert.equal(new Set(first.map(row => row.key)).size, 61);
  assert.equal(first[0].itemType, 126);
  assert.ok(first.slice(1, 60).every(row => row.itemType === 26));
  assert.equal(first.at(-1).itemType, 31);

  blocks = [...blocks, { kind: 'html', key: 'html-last' }];
  rowLookups = 0;
  const appended = build(message);
  assert.equal(appended.length, 62);
  assert.equal(appended[60].itemType, 34);
  assert.ok(first.slice(0, 60).every((row, index) => row === appended[index]));
  assert.equal(rowLookups, 2, 'only the new block and toolbar need row cache lookups');
  blocks = ['html', 'table', 'code', 'mermaid', 'math', 'image'].map((kind, i) => ({ kind, key: 'mixed-' + i }));
  const mixed = build(message);
  assert.deepEqual(Array.from(mixed.slice(0, -1), row => row.itemType), [134, 11, 13, 20, 26, 35]);
  assert.ok(mixed.every(row => row.parts.length === 1));
  context.mathWindowWidth.value = 720;
  const resized = build(message);
  assert.equal(resized[4].imageLayoutContext, 'light:720');
  assert.notEqual(resized[4], mixed[4]);
  assert.ok(resized[0] === mixed[0]);

  blocks = [...blocks, { kind: 'mermaid', key: 'next-chart' }];
  const secondChart = build(message);
  assert.match(secondChart[3].key, /mermaid-0$/);
  assert.match(secondChart[6].key, /mermaid-1$/);
  assert.equal(secondChart[3], resized[3]);
  blocks = blocks.map((block, index) => index === 3 ? { ...block, text: 'updated chart' } : block);
  const changed = build(message);
  assert.equal(changed[0], secondChart[0]);
  assert.notEqual(changed[3], secondChart[3]);
  assert.equal(changed[3].parts[0].block.text, 'updated chart');
  assert.equal(changed[6].key, secondChart[6].key);

  thought = 'Thinking';
  const withThought = build(message);
  assert.equal(withThought[0].parts[0].kind, 'think');
  assert.equal(withThought[1].itemType, 34);
  assert.equal(withThought[4].parts[0].block.text, 'updated chart');
});
