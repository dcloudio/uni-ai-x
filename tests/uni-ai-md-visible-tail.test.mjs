import assert from 'node:assert/strict';
import test from 'node:test';
import { loadUts } from './uts-loader.mjs';

const html = loadUts('uni_modules/uni-ai-x/utssdk/worker/markdown-html.uts', ['codeLanguage', 'decodeHtmlText', 'findOpenTag', 'prepareMarkdownTable']);
const { UniAiMdHtmlStreamAdapter } = loadUts('uni_modules/uni-ai-x/utssdk/worker/uni-ai-md-html.uts', ['UniAiMdHtmlStreamAdapter'], {
  ...html, TextEncoder, uni: { arrayBufferToBase64: value => Buffer.from(value).toString('base64') },
});
const { MessageDisplayState, readMessageDisplay } = loadUts('uni_modules/uni-ai-x/sdk/message-display.uts', ['MessageDisplayState', 'readMessageDisplay'], {
  isMessageViewResourceSettled: () => true,
});
const op = (op, content, index) => ({ op, content, kind: 'html', index, unchanged: false });

test('鸿蒙等待解析期间只发布解析器产出的块', () => {
  const { UniAiMdSourceTail } = loadUts('uni_modules/uni-ai-x/workers/uni-ai-md-source-tail.uts',
    ['UniAiMdSourceTail'], {}, ['APP', 'APP-HARMONY']);
  const tail = new UniAiMdSourceTail();
  assert.equal(tail.feed('**正文', null), null);
  const paragraph = op(3, '<p><strong>正文</strong></p>', 0);
  assert.equal(tail.feed('**\n', { ops: [paragraph] }).ops[0], paragraph);
  assert.equal(tail.feed('| 姓', null), null);
  assert.equal(tail.feed('名 | 城市 |\n', null), null);
  const table = '<table><thead><tr><th>姓名</th><th>城市</th></tr></thead></table>';
  const event = tail.feed('|---|---|\n', { ops: [op(2, table, 1)] });
  assert.equal(event.ops.length, 1);
  assert.equal(event.ops[0].content, table);
});

test('旧原文预览事件不会进入展示，停止后保留已经解析的 HTML', () => {
  const adapter = new UniAiMdHtmlStreamAdapter();
  const state = new MessageDisplayState();
  const msg = { _id: 'stopped-markdown', body: '**正文**', rendered: false };
  assert.equal(adapter.applyOps([{ ...op(2, '**正文', 0), kind: 'source' }]), false);
  assert.equal(adapter.getBlocks().length, 0);
  adapter.applyOps([op(2, '<p><strong>正文</strong></p>', 0)]);
  const display = readMessageDisplay(state, msg, adapter.getBlocks(), true, 'light', 390);
  assert.equal(display.blocks[0].kind, 'html');
  assert.equal(display.blocks[0].html, '<p><strong>正文</strong></p>');
  assert.equal(display.complete, true);
});

for (const [title, tail] of [
  ['任务复选框列表', '<ul><li>已完成任务</li><li>未完成任务</li></ul><h2>表格</h2>'],
  ['块引用', '<blockquote><p>这是一段普通的引用文本。</p></blockquote><h2>代码块</h2>'],
  ['数学公式', '<h4>代数公式</h4>'],
]) {
  test(`流式 HTML 尾部合并后仍显示${title}的全部内容`, () => {
    const adapter = new UniAiMdHtmlStreamAdapter();
    const state = new MessageDisplayState();
    const msg = { _id: title, body: 'streaming markdown', rendered: false };
    const read = (finished = false) => readMessageDisplay(state, msg, adapter.getBlocks(), finished, 'light', 390);
    const prefix = `<h2>${title}</h2>`;
    adapter.applyOps([op(3, prefix, 0)]);
    read();
    adapter.applyOps([op(2, tail, 1)]);
    read();
    adapter.applyOps([op(3, tail, 1)]);
    msg.rendered = true;
    const final = read(true);
    assert.equal(final.complete, true);
    assert.equal(final.blocks.map(block => block.html).join(''), prefix + tail);
  });
}

test('真正的后继代码块仍等待 HTML 尾部提交且不会冻结半段正文', () => {
  const adapter = new UniAiMdHtmlStreamAdapter();
  const state = new MessageDisplayState();
  const msg = { _id: 'code-boundary', body: 'markdown', rendered: false };
  const read = () => readMessageDisplay(state, msg, adapter.getBlocks(), false, 'light', 390);
  adapter.applyOps([op(3, '<h2>块引用</h2>', 0), op(2, '<p>引用正文</p><h2>代码块</h2>', 1)]);
  read();
  adapter.applyOps([op(3, '<p>引用正文</p><h2>代码块</h2>', 1), op(2, '<pre><code>hello', 2)]);
  const display = read();
  assert.ok(display.blocks[0].html.includes('引用正文'));
  assert.equal(display.blocks[1].kind, 'code');
});

test('鸿蒙表格预览保持独立，追加行和提交沿用同一个块', () => {
  const table = loadUts('uni_modules/uni-ai-x/utssdk/worker/markdown-html.uts',
    ['completeMarkdownTableRows', 'markdownTableRows'], {}, ['APP', 'APP-HARMONY']);
  const { UniAiMdHtmlStreamAdapter: HarmonyAdapter } = loadUts(
    'uni_modules/uni-ai-x/utssdk/worker/uni-ai-md-html.uts', ['UniAiMdHtmlStreamAdapter'],
    { ...html, ...table }, ['APP', 'APP-HARMONY'],
  );
  const adapter = new HarmonyAdapter();
  const state = new MessageDisplayState();
  const msg = { _id: 'table-boundary', body: 'markdown', rendered: false };
  const heading = '<h2>表格</h2>';
  const header = '<table><thead><tr><th>姓名</th></tr></thead>';
  const complete = header + '<tbody><tr><td>张三</td></tr></tbody></table>';
  const read = () => readMessageDisplay(state, msg, adapter.getBlocks(), false, 'light', 390).blocks;

  adapter.applyOps([op(3, heading, 0), op(2, header + '</table>', 1)]);
  const preview = read();
  assert.equal(preview.length, 1);
  assert.equal(preview[0].html, heading);
  assert.equal(table.completeMarkdownTableRows(header + '</table>'), '');

  adapter.applyOps([op(2, header + '<tbody><tr><td>张', 1)]);
  assert.equal(read().length, 1);

  adapter.applyOps([op(2, complete, 1)]);
  const updated = read()[1];
  assert.equal(updated.kind, 'table');
  assert.equal(updated.isComplete, false);
  assert.ok(updated.html.includes('张三'));
  assert.equal(table.markdownTableRows(updated.html).rows.length, 2);

  const extended = complete.replace('</tbody>', '<tr><td>李四</td></tr></tbody>');
  adapter.applyOps([op(2, complete.replace('</tbody></table>', '<tr><td>李'), 1)]);
  assert.equal(read()[1].html, updated.html);
  adapter.applyOps([op(2, extended, 1)]);
  const appended = read()[1];
  assert.equal(appended.key, updated.key);
  assert.deepEqual(table.markdownTableRows(appended.html).rows.slice(0, 2), table.markdownTableRows(updated.html).rows);

  adapter.applyOps([op(3, extended, 1), op(3, '<p>表格结束</p>', 2)]);
  const committed = read();
  assert.equal(committed[0].html, heading);
  assert.equal(committed[1].key, updated.key);
  assert.equal(committed[1].kind, 'table');
  assert.equal(committed[1].isComplete, true);
  assert.equal(committed[2].html, '<p>表格结束</p>');

  adapter.applyOps([op(2, header + '</table>', 3)]);
  assert.equal(read().length, 3);
  adapter.applyOps([op(3, header + '</table>', 3)]);
  assert.equal(read()[3].isComplete, true);
});
