import test from 'node:test';
import assert from 'node:assert/strict';
import { lessons, topics, levels, courseOrder, progressKey, readProgress } from '../src/tutorial/catalog.js';
import { connected, validReply } from '../src/tutorial/courses/basics.js';
import { features } from '../src/studio/features.js';
import { controlTypes } from '../src/workflow/node-types.js';
import { session } from '../src/shared/session.js';

test('所有课程在业务界面上定位目标，不依赖按钮文案或独立的练习控件', () => {
  for (const [id, lesson] of Object.entries(lessons)) {
    for (const step of lesson.steps) assert.equal(typeof step.test, 'function', id + ' / ' + step.id);
    const targets = lesson.steps.flatMap(s => [s.target, s.area, s.end, s.gesture?.to]).concat(lesson.result);
    for (const selector of targets.filter(Boolean)) {
      assert.equal(typeof selector, 'string', id);
      assert.doesNotMatch(selector, /:(contains|has-text)\(|#guide-|\.guide-/, id);
    }
  }
});
test('同一课每次使用独立数据，退出后迟到的写入只会命中旧练习', () => {
  const a = session('publish', true),
    b = session('publish', true);
  a.local().setItem('version', 2);
  a.view().setItem('draft', 'test');
  a.fixtures.set('order', 'A');
  assert.equal(a.params.get('flow'), 'refund');
  assert.equal(a.local().getItem('version'), '2');
  assert.equal(a.view().getItem('version'), null);
  a.close();
  a.local().setItem('late', 1);
  assert.ok(a.signal.aborted && !b.signal.aborted);
  assert.equal(b.local().getItem('version'), null);
  assert.equal(b.local().getItem('late'), null);
  assert.equal(b.view().getItem('draft'), null);
  assert.equal(b.fixtures.size, 0);
  b.close();
});

test('两处入口都能找到所有课程，按页面推荐，每步有独立标识', () => {
  for (const preferred of ['wire', 'refund']) {
    const order = courseOrder(preferred);
    assert.equal(order[0], preferred);
    assert.deepEqual([...order].sort(), Object.keys(lessons).sort());
  }
  for (const { steps } of Object.values(lessons)) {
    assert.equal(new Set(steps.map(s => s.id)).size, steps.length);
    assert.ok(steps.every(s => s.id && s.title && s.target && s.help && s.next?.trim()));
  }
});
test('P0 至 P2 的课程表与工作区的节点、工具和玩法一致', () => {
  assert.equal(levels.length, 3);
  assert.deepEqual(Object.keys(topics), [
    'basics',
    'cables',
    'effects',
    'flow',
    'debug',
    'planning',
    'nodes',
    'history',
    'subflow',
    'strategy',
    'tools',
    'games',
  ]);
  const courses = Object.entries(lessons);
  for (const [topic, [, icon, tone, level]] of Object.entries(topics)) {
    const group = courses.filter(([, item]) => item.topic === topic);
    assert.ok(icon && tone && levels[level] && group.length, topic);
    for (const [key, item] of group) {
      assert.ok(
        item.title &&
          item.intro &&
          item.finish &&
          item.layout &&
          item.time &&
          item.icon &&
          item.level === level,
        key
      );
      assert.ok(item.steps.length > 1 && item.steps.length < 25, key);
      if (!['wire', 'refund', 'memory', 'strategy'].includes(key))
        assert.ok(
          item.steps.every(s => s.test || ['wire', 'request', 'order'].includes(s.id)),
          key
        );
    }
  }
  for (const id of Object.keys(controlTypes)) {
    const node = lessons['node-' + id];
    assert.equal(node.steps[0].value, id);
    assert.equal(node.steps[1].target, '#lab-load');
    assert.ok(node.steps.some(s => s.target === '#lab-run' || s.target === '#lab-special'));
  }
  for (const [id, title] of features) {
    const tool = lessons['tool-' + id];
    assert.equal(tool.title, title);
    assert.equal(tool.steps[1].target, '[data-studio=' + id + ']');
  }
  for (const id of ['relay', 'sling', 'gravity', 'radar', 'ink', 'notes']) {
    const game = lessons['play-' + id];
    assert.equal(game.steps[1].target, '[data-game=' + id + ']');
    assert.ok(game.steps[2].gesture);
  }
});
test('不同课程分别续练，拒绝损坏、越界和重复的学习记录', () => {
  const p = { step: 2, skipped: [0] },
    blank = { step: 0, skipped: [] };
  const store = { getItem: k => (k === progressKey('wire') ? JSON.stringify(p) : null) };
  assert.deepEqual(readProgress('wire', store), p);
  assert.deepEqual(readProgress('memory', store), blank);
  for (const bad of [
    { step: 2, skipped: [0, 0] },
    { step: 1, skipped: [1] },
    null,
    { step: 4, skipped: [] },
    { step: -1 },
    { step: 2.2, skipped: [] },
  ]) {
    assert.deepEqual(readProgress('wire', { getItem: () => JSON.stringify(bad) }), blank);
  }
  assert.deepEqual(readProgress('wire', { getItem: () => '{' }), blank);
  assert.deepEqual(
    readProgress('wire', {
      getItem() {
        throw Error('访问受限');
      },
    }),
    blank
  );
});
test('连线按端点和方向判断，接错端口或接错节点不能通过', () => {
  const edge = { from: 'ask', to: 'order' };
  assert.equal(connected({ edges: [edge] }), true);
  assert.equal(
    connected({
      edges: [
        { from: 'order', to: 'ask' },
        { ...edge, fromPort: 'else' },
        { ...edge, to: 'reply' },
      ],
    }),
    false
  );
});
test('同一笔退款必须复用首轮金额，并在第二轮实际进入凭证分支', () => {
  const fields = { amount: { value: 180, round: 1 }, order: { value: 'A2048', round: 2 } };
  const flow = { outcome: '需要补充凭证', nodes: [{ task: 'evidence', port: 'else' }] };
  const t = (round, data) => ({ round, events: [{ id: 'workflow', data }], memory: { fields } });
  assert.equal(validReply(undefined, 0), false);
  assert.equal(validReply(t(1, { step: 'order', nodes: [] }), 0), true);
  assert.equal(validReply(t(2, flow), 1), true);
  assert.equal(validReply(t(2, { ...flow, nodes: [] }), 1), false);
  assert.equal(validReply({ ...t(2, flow), failed: true }, 1), false);
  fields.amount.round = 2;
  assert.equal(validReply(t(2, flow), 1), false);
});
