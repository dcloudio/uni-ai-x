import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { loadUts } from './uts-loader.mjs';

const message = () => ({ _id: 'm', chat_id: 'c', from_uid: 'uni-ai', body: 'hello', rendered: false,
  create_time: 1, markdownHtml: '<p>old</p>', markdownAst: 'old', markdownBlocks: '[{}]', uniAiMdRevision: 4 });

test('native storage retains the durable render snapshot, source and search, excluding transient caches', () => {
  const { serializeMessage } = loadUts('uni_modules/uni-ai-x/sdk/storage-manager.uts', ['serializeMessage']);
  const msg = { ...message(), renderSnapshot: { version: 1, assets: ['image.svg'], blocks: [{ html: '<p>hello</p>' }] }, search: { status: 'completed', sources: [{ id: 1, url: 'https://example.com' }] } };
  const result = JSON.parse(serializeMessage(msg));
  assert.equal(result.body, msg.body);
  assert.deepEqual(result.search, msg.search);
  assert.deepEqual(result.renderSnapshot, msg.renderSnapshot);
  for (const key of ['markdownHtml', 'markdownAst', 'markdownBlocks']) assert.equal(result[key], '');
  assert.equal(result.uniAiMdRevision, 0);
  assert.equal(msg.markdownHtml, '<p>old</p>');
});

test('interrupted historical native replies become eligible for Worker rebuild', () => {
  const data = new Map([['uni-ai-chat-c-msgIds', '["m"]'], ['uni-ai-msg-m', JSON.stringify(message())]]);
  const { StorageManager } = loadUts('uni_modules/uni-ai-x/sdk/storage-manager.uts', ['StorageManager'], {
    uni: { getStorageSync: key => data.get(key) ?? '' }, setTimeout: () => 1, console,
  });
  const msg = new StorageManager().getChatMessages('c')[0];
  assert.equal(msg.rendered, true);
  assert.equal(msg.uniAiMdRevision, 0);
  assert.equal(msg.body, 'hello');
  assert.equal(msg.markdownBlocks, '');
});

test('Web retains its cmark render snapshot', () => {
  const { serializeMessage } = loadUts('uni_modules/uni-ai-x/sdk/storage-manager.uts', ['serializeMessage'], {}, ['WEB']);
  assert.deepEqual(JSON.parse(serializeMessage(message())), message());
});

test('iOS queues async message persistence and history reads in order', async () => {
  const data = new Map();
  const writes = [];
  const { StorageManager } = loadUts('uni_modules/uni-ai-x/sdk/storage-manager.uts', ['StorageManager'], {
    uni: {
      getStorage({ key, success, fail }) {
        queueMicrotask(() => data.has(key) ? success({ data: data.get(key) }) : fail({ errMsg: 'getStorage:fail data not found' }));
      },
      setStorage({ key, data: value, success }) {
        writes.push(key);
        queueMicrotask(() => { data.set(key, value); success(); });
      },
      removeStorage({ key, success }) {
        queueMicrotask(() => { data.delete(key); success(); });
      },
    }, setTimeout, console,
  }, ['APP', 'APP-IOS']);
  const storage = new StorageManager();
  storage.addMessageInBackground(message());
  storage.updateStreamingMessage({ ...message(), body: 'obsolete' });
  storage.updateStreamingMessage({ ...message(), body: 'final' });
  assert.equal(writes.length, 0);
  assert.equal((await storage.getChatMessagesAsync('c'))[0].body, 'final');
  assert.deepEqual(writes, ['uni-ai-msg-m', 'uni-ai-chat-c-msgIds', 'uni-ai-msg-m']);
  storage.removeMessagesInBackground('c', ['m']);
  assert.equal((await storage.getChatMessagesAsync('c')).length, 0);
  assert.equal(data.has('uni-ai-msg-m'), false);
});

function harmonyCompletionHarness() {
  const source = readFileSync(new URL('../uni_modules/uni-ai-x/sdk/index.uts', import.meta.url), 'utf8');
  const method = source.slice(source.indexOf('\tanswerQuestion('), source.indexOf('\n\tgetMsgToAi('));
  let callbacks;
  const writes = [];
  const msg = message();
  const api = vm.runInNewContext(stripTypeScriptTypes(`new (class { ${method}\n })()`), {
    requestAiRunner: null,
    getAiRequestRunnerFactory: () => value => { callbacks = value; return {}; },
    uniAiMdStreamMarkComplete() {},
  });
  const save = value => writes.push({ body: value.body, rendered: value.rendered });
  Object.assign(api, {
    answerGeneration: 1, currentChat: { id: 'c', state: 'processing', msgList: [msg] },
    abortRequest() {}, emitBeforeRequestAi() {}, updateChatUpdateTime() {}, getMsgToAi: () => [],
    clearPendingMsgSave() {}, flushMsg2Storage: save, storageManager: { updateStreamingMessage: save },
  });
  api.answerQuestion(msg);
  return { callbacks, writes, api };
}

test('Harmony completion and immediate rendered callbacks save the final message once', async () => {
  const { callbacks, writes } = harmonyCompletionHarness();
  callbacks.onState('completed');
  callbacks.onRendered(true);
  await Promise.resolve();
  assert.deepEqual(writes, [{ body: 'hello', rendered: true }]);
});

test('Harmony completion without a rendered callback still persists the original message', async () => {
  const { callbacks, writes, api } = harmonyCompletionHarness();
  callbacks.onState('completed');
  api.answerGeneration++;
  api.currentChat = { id: 'other', state: 'none', msgList: [] };
  await Promise.resolve();
  assert.deepEqual(writes, [{ body: 'hello', rendered: false }]);
});

test('Harmony stop still persists synchronously', async () => {
  const { callbacks, writes } = harmonyCompletionHarness();
  callbacks.onState('stop');
  assert.deepEqual(writes, [{ body: 'hello', rendered: true }]);
  await Promise.resolve();
  assert.equal(writes.length, 1);
});
