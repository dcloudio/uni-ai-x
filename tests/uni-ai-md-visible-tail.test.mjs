import assert from 'node:assert/strict';
import test from 'node:test';
import { loadUts } from './uts-loader.mjs';

const html = loadUts('uni_modules/uni-ai-x/utssdk/worker/markdown-html.uts', ['codeLanguage', 'decodeHtmlText', 'findOpenTag', 'prepareMarkdownTable']);
const { UniAiMdHtmlStreamAdapter } = loadUts('uni_modules/uni-ai-x/utssdk/worker/uni-ai-md-html.uts', ['UniAiMdHtmlStreamAdapter'], {
  ...html, TextEncoder, uni: { arrayBufferToBase64: value => Buffer.from(value).toString('base64') },
}, ['APP', 'APP-HARMONY']);
const { MessageDisplayState, readMessageDisplay } = loadUts('uni_modules/uni-ai-x/sdk/message-display.uts', ['MessageDisplayState', 'readMessageDisplay'], {
  isMessageViewResourceSettled: () => true,
});
const op = (op, content, index) => ({ op, content, kind: 'html', index, unchanged: false });

test('只显示已提交的块，结束通知不会把未闭合尾块当作正文', () => {
  const adapter = new UniAiMdHtmlStreamAdapter();
  const state = new MessageDisplayState();
  const msg = { _id: 'stopped-markdown', body: '**正文**', rendered: false };
  assert.equal(adapter.applyOps([{ ...op(2, '**正文', 0), kind: 'source' }]), false);
  assert.equal(adapter.applyOps([op(2, '<p><strong>正文</strong></p>', 0)]), false);
  assert.equal(adapter.getBlocks().length, 0);
  adapter.applyOps([op(3, '<p><strong>正文</strong></p>', 0)]);
  adapter.applyOps([op(2, '<p>未完成</p>', 1)]);
  const display = readMessageDisplay(state, msg, adapter.getBlocks(), true, 'light', 390);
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
    assert.equal(read().blocks[0].html, prefix);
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
  assert.equal(display.blocks.length, 1);
  adapter.applyOps([op(3, '<pre><code>hello</code></pre>', 2)]);
  assert.equal(read().blocks[1].kind, 'code');
});

test('表头、分隔行和单元格跨片段时只显示最终提交的表格', () => {
  const adapter = new UniAiMdHtmlStreamAdapter();
  const heading = '<h2>表格</h2>';
  const header = '<table><thead><tr><th>姓名</th></tr></thead>';
  const complete = header + '<tbody><tr><td>张三</td></tr></tbody></table>';
  adapter.applyOps([op(3, heading, 0)]);

  for (const partial of ['<p>| 姓名 |</p>', header + '</table>',
    header + '<tbody><tr><td>张', complete]) {
    assert.equal(adapter.applyOps([op(2, partial, 1)]), false);
    assert.deepEqual(Array.from(adapter.getBlocks(), block => block.html), [heading]);
  }

  adapter.applyOps([op(3, complete, 1), op(3, '<p>表格结束</p>', 2)]);
  const committed = adapter.getBlocks();
  assert.equal(committed[0].html, heading);
  assert.equal(committed[1].kind, 'table');
  assert.equal(committed[1].isComplete, true);
  assert.ok(committed[1].html.includes('张三'));
  assert.equal(committed[2].html, '<p>表格结束</p>');
});
