import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { session } from '../src/shared/session.js';

const require = createRequire(import.meta.url);
globalThis.window = { Rete: require('../vendor/rete-2.0.5.min.js') };
const { blank, createSessionStore } = await import('../src/dialogue/session.js');

function workspace(params = '', storage = new Map()) {
  const warnings = [];
  const store = createSessionStore(
    {
      params: new URLSearchParams(params),
      view: () => ({
        getItem: key => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
      }),
    },
    text => warnings.push(text)
  );
  return { store, warnings, storage };
}

test('重开时标记未执行完的轮次，已完成的轮次只显示一次', () => {
  const { store, storage } = workspace();
  const state = blank();
  state.turns.push({ round: 1, reply: '收到' });
  store.saveSession(state, { round: 2 });
  const restored = workspace('', storage).store.readSession();
  assert.deepEqual(
    restored.turns.map(t => t.round),
    [1, 2]
  );
  assert.equal(restored.turns[1].failed, true);
  store.saveSession(restored, { round: 2 });
  assert.deepEqual(store.readSession().turns, restored.turns);
});

test('普通会话和不同画布快照分别存储，找不到快照时明确报错', () => {
  const { store, storage } = workspace();
  const a = workspace('snapshot=A', storage).store;
  const b = workspace('snapshot=B', storage).store;
  a.saveSession({ ...blank(), turns: [{ round: 1 }] });
  assert.equal(a.readSession().turns.length, 1);
  assert.deepEqual(store.readSession(), blank());
  assert.deepEqual(b.readSession(), blank());
  assert.match(b.loadGraph().error, /快照/);
  assert.ok(store.loadGraph().graph.nodes.length);
});

test('损坏的会话给出提示并允许从空白开始，保留原始数据', () => {
  const { store, storage, warnings } = workspace();
  storage.set('wirelab.dialogue.v1', '{');
  assert.deepEqual(store.readSession(), blank());
  assert.match(warnings[0], /无法读取/);
  assert.equal(storage.get('wirelab.dialogue.v1'), '{');
});

test('练习之间不共享数据，退出后任务收到取消信号，普通对话不被覆盖', () => {
  const first = session('wire'),
    second = session('wire');
  first.local().setItem('key', 'first');
  first.view().setItem('key', 'view');
  assert.equal(second.local().getItem('key'), null);
  assert.equal(second.view().getItem('key'), null);
  assert.equal(first.local().getItem('key'), 'first');
  const isolated = createSessionStore(
    { ...first, view: () => assert.fail('练习不应读写原会话') },
    assert.fail
  );
  isolated.saveSession({ ...blank(), turns: [{ round: 1 }] });
  assert.deepEqual(isolated.readSession(), blank());
  first.close();
  assert.ok(first.signal.aborted);
  assert.ok(!second.signal.aborted);
  second.close();
});
