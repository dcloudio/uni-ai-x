import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../uni_modules/uni-ai-x/components/uni-ai-menu.uvue', import.meta.url), 'utf8');
const script = source.split('<script lang="uts" setup>')[1].split('</script>')[0]
  .replace(/^\s*import .*$/gm, '');
const rowClass = source.match(/class="menu-box-chat-item" :class="([^"]+)"/)[1];

function mountMenu(showMenu = true) {
  const ticks = [], dialogs = [], deleted = [], selected = [];
  const props = { showMenu };
  const chats = [{ id: 'active' }, { id: 'other' }];
  let onMenuChange;
  const component = vm.runInNewContext(stripTypeScriptTypes(`${script}\n({ pressedChatId, activeChatId, longpress, setActiveChat })`), {
    defineProps: () => props,
    defineEmits: () => () => {},
    ref: value => ({ value }),
    computed: fn => ({ get value() { return fn(); } }),
    watch: (_, callback) => { onMenuChange = callback; },
    nextTick: fn => ticks.push(fn),
    tr: text => text,
    uniAi: {
      chat: { activeId: 'active', datas: chats },
      deleteChat: id => deleted.push(id),
      selectChat: id => selected.push(id),
    },
    uni: { showModal: options => dialogs.push(options) },
  });
  function classFor(chat) {
    return vm.runInNewContext(rowClass, {
      chat, activeChatId: component.activeChatId.value, pressedChatId: component.pressedChatId.value,
    });
  }
  return {
    component, chats, dialogs, deleted, selected, classFor,
    tick: () => ticks.splice(0).forEach(fn => fn()),
    close: () => { props.showMenu = false; onMenuChange(false); },
  };
}

test('long pressing a different chat highlights the target before showing the dialog', () => {
  const h = mountMenu();
  const [active, other] = h.chats;
  h.component.longpress(other);
  assert.equal(h.classFor(active), 'menu-box-chat-item-active');
  assert.equal(h.classFor(other), 'menu-box-chat-item-pressed');
  assert.equal(h.dialogs.length, 0);
  h.component.setActiveChat(other);
  h.component.longpress(active);
  h.tick();
  assert.equal(h.dialogs.length, 1);
  assert.deepEqual(h.selected, []);
  h.dialogs[0].success({ confirm: false });
  h.dialogs[0].complete();
  assert.equal(h.classFor(other), '');
  assert.equal(h.classFor(active), 'menu-box-chat-item-active');
  assert.deepEqual(h.deleted, []);
});

test('long pressing the selected chat uses the pressed background and restores selection on completion', () => {
  const h = mountMenu(false); // The desktop sidebar can be visible with showMenu=false.
  h.component.longpress(h.chats[0]);
  assert.equal(h.classFor(h.chats[0]), 'menu-box-chat-item-pressed');
  h.tick();
  h.dialogs[0].complete(); // Failure or dismissal by a system back action.
  assert.equal(h.classFor(h.chats[0]), 'menu-box-chat-item-active');
  h.component.setActiveChat(h.chats[1]);
  assert.deepEqual(h.selected, ['other']);
});

test('confirming deletion uses the captured chat identity and clears the highlight', () => {
  const h = mountMenu();
  h.component.longpress(h.chats[1]);
  h.tick();
  h.chats.reverse();
  h.dialogs[0].success({ confirm: true });
  h.dialogs[0].complete();
  assert.deepEqual(h.deleted, ['other']);
  assert.equal(h.component.pressedChatId.value, '');
});

test('closing the menu before the next render cancels the pending dialog', () => {
  const h = mountMenu();
  h.component.longpress(h.chats[1]);
  h.close();
  h.tick();
  assert.equal(h.dialogs.length, 0);
  assert.equal(h.component.pressedChatId.value, '');
  h.component.longpress(h.chats[0]);
  h.tick();
  assert.equal(h.dialogs.length, 1);
});

test('confirming a dialog for an already removed chat does not delete again', () => {
  const h = mountMenu();
  h.component.longpress(h.chats[1]);
  h.tick();
  h.chats.pop();
  h.dialogs[0].success({ confirm: true });
  h.dialogs[0].complete();
  assert.deepEqual(h.deleted, []);
  assert.equal(h.component.pressedChatId.value, '');
});
