import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
globalThis.window = { Rete: createRequire(import.meta.url)('../vendor/rete-2.0.5.min.js') };
const { runNodes } = await import('../src/workflow/runner.js');
const { refundEntry, refundGraph } = await import('../src/workflow/refund/flow.js');
const { makeRule, matchesRule } = await import('../src/canvas/breakpoints.js');
const { firstOutput, indexOutputs } = await import('../src/history/comparison.js');
const { connectionIssue } = await import('../src/workflow/graph.js');
const { assembleRoot } = await import('../src/workflow/subgraphs.js');
const fixture = JSON.parse(readFileSync(new URL('../fixtures/refund-orders.json', import.meta.url)));
const io = () => ({ steps: 0, check() {}, edge() {}, node() {}, delay: async () => {} });
for (const [input, route, terminal] of [
  ['之前申请退款180元，订单 A2048，现在想查退款进度。', 'progress', '审核中'],
  ['订单 A2048，昨天申请了退款，现在请帮我撤回申请', 'withdraw', '已撤销'],
  ['请撤销退款，订单 A2048，我昨天申请退款180元', 'withdraw', '已撤销'],
  ['A2048 我之前申请过退款，我不退了', 'withdraw', '已撤销'],
  ['订单 A2048，帮我查一下这笔退款', 'progress', '审核中'],
  ['A2048 的退款怎么样了？', 'progress', '审核中'],
  ['A2048 的退款撤销成功了吗？', 'progress', '审核中'],
  ['订单 A1024，退款到哪了？', 'progress', '没有退款申请'],
  ['我要撤销退款', 'withdraw', '请提供'],
  ['A2048 和 A1024 的退款进度如何？', 'progress', '指定'],
  ['订单 A2048，先前申请过退款，现在重新申请退款 39 元', 'receipt', '已自动通过'],
  ['订单 A2048 不要撤销退款', 'triage', '明确说明'],
  ['订单 A2048，现在查物流', 'triage', '物流咨询'],
]) {
  test('单次退款选路 · ' + input, async t => {
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => fixture }));
    const seen = [],
      ctl = io();
    let why;
    ctl.end = (n, s, r) => {
      seen.push(n.id);
      if (n.id === 'route') why = r.reason;
    };
    const result = await runNodes(refundGraph(), [refundEntry], { text: input }, ctl);
    assert.ok(seen.includes(route), seen.join(' → '));
    assert.ok(result.replyText.includes(terminal), result.replyText);
    assert.match(why, /本次诉求/);
    if (route !== 'receipt') assert.ok(!seen.includes('risk'));
  });
}
test('关注的字段在相同作用域配对，缺快照与未执行不制造输出差异', () => {
  const frame = (x, y) => ({ a: { output: x }, b: { output: y } });
  const index = indexOutputs([
    frame({ text: '同' }, undefined),
    frame({ amount: 2 }, { amount: 3 }),
    frame({ text: '旧', lines: [1, 2] }, { text: '新', lines: [1, 2] }),
    frame({ x: null }, {}),
  ]);
  assert.equal(firstOutput(index, new Set()).position, 1);
  assert.deepEqual(firstOutput(index, new Set(['["text"]'])), { position: 2, labels: ['text'] });
  assert.equal(firstOutput(index, new Set(['["lines",0]'])).position, -1);
  assert.equal(firstOutput(index, new Set(['["x"]'])).position, 3);
  assert.equal(index.comparable, 3);
  const legacy = indexOutputs([frame(undefined, { text: '有回执' }), frame(undefined, undefined)]);
  assert.equal(legacy.comparable, 0);
  assert.deepEqual(firstOutput(legacy, new Set()), { position: -1, labels: [] });
});
test('条件断点比较实际数据类型、嵌套字段、边界等号和缺失值', () => {
  const test = (field, op, value, data) => matchesRule(makeRule('condition', field, op, value), data);
  assert.ok(test('amount', 'gte', '100', { amount: 100 }));
  assert.ok(!test('amount', 'gte', '100', { amount: '120' }));
  assert.ok(test('lines.0.amount', 'lt', '100', { lines: [{ amount: 90 }] }));
  assert.ok(test('evidenceDeclared', 'eq', 'false', { evidenceDeclared: false }));
  assert.ok(test('order', 'eq', 'A2048', { order: 'A2048' }));
  assert.ok(!test('amount', 'ne', '0', {}));
  assert.ok(test('x', 'exists', '', { x: null }));
  assert.throws(() => makeRule('condition', 'amount', 'gte', 'abc'));
  assert.throws(() => makeRule('condition', 'a.__proto__.x', 'eq', '1'));
  assert.ok(matchesRule(makeRule('always'), {}));
});
test('替换起终点时使用与建线一致的判定，可定位重复边', () => {
  const nodes = ['a', 'b', 'c'].map(id => ({ id, type: 'ask' }));
  const edges = [
    { id: 'one', from: 'a', to: 'b' },
    { id: 'two', from: 'b', to: 'c' },
  ];
  assert.equal(connectionIssue(nodes, edges, 'a', 'b').edge, 'one');
  assert.equal(connectionIssue(nodes, edges, 'c', 'a').reason, '环路');
  assert.equal(connectionIssue(nodes, edges.slice(1), 'a', 'b'), null);
});
test('内层草稿逐级回填，原父图保持独立', () => {
  const root = { nodes: [{ id: 'a', child: null }], edges: [] },
    middle = { nodes: [{ id: 'b' }], edges: [] },
    inner = { nodes: [], edges: [] };
  const doc = assembleRoot(inner, [
    { id: 'a', graph: root },
    { id: 'b', graph: middle },
  ]);
  assert.equal(doc.nodes[0].child.nodes[0].child, inner);
  assert.equal(root.nodes[0].child, null);
  assert.equal(middle.nodes[0].child, undefined);
});
