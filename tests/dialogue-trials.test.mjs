import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
globalThis.window = { Rete: createRequire(import.meta.url)('../vendor/rete-2.0.5.min.js') };
test.beforeEach(t =>
  t.mock.method(globalThis, 'fetch', async path => ({
    ok: true,
    json: async () => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8')),
  }))
);
const { refundGraph } = await import('../src/workflow/refund/flow.js');
const { runTurn, branchTrial, startTrial } = await import('../src/dialogue/experiments/trials.js');
const { compareTrials } = await import('../src/dialogue/experiments/diff.js');
const { canFork, workflowOf, graphOf } = await import('../src/dialogue/engine/checkpoint.js');
const { samples, evaluateSide, sampleOf } = await import('../src/dialogue/experiments/evaluation.js');

async function normal() {
  const a = startTrial({ graph: refundGraph(), bound: true, name: '原会话' });
  for (const { text } of samples[0].rows) await runTurn(a, text);
  return a;
}
test('原话派生回到收消息前，不带入未来回复、凭证、申请或规划', async () => {
  const a = await normal(),
    original = JSON.stringify(a);
  const b = await branchTrial(a, 2, { kind: 'input', input: '订单号是 A1024，改退 39 元。' });
  assert.equal(b.turns.length, 2);
  assert.equal(b.memory.fields.order.value, 'A1024');
  assert.equal(b.memory.fields.evidence.value, '尚未提交');
  assert.equal(b.cases.length, 1);
  assert.ok(b.planLog.every(e => e.round <= 2));
  assert.equal(JSON.stringify(a), original);
  assert.equal(canFork({ memory: a.memory }), false);
});
test('仅改阈值、凭证、回执各自定位首差，手动干预不改旧读快照', async () => {
  const a = await normal();
  for (const [edit, want] of [
    [{ kind: 'flow', limit: 220 }, 'risk'],
    [{ kind: 'memory', evidence: '已声明提交' }, 'evidence'],
    [{ kind: 'flow', pattern: '新的回执 {{order}}' }, 'format'],
  ]) {
    const b = await branchTrial(a, 2, edit);
    const { frames, first } = compareTrials(a, b, 2);
    assert.equal(frames[want === 'format' ? first.wording : first.decision]?.node, want);
    if (want === 'format') assert.equal(first.decision, -1);
    assert.equal(a.turns[1].memory.fields.evidence.value, '尚未提交');
    assert.equal(graphOf(b, 1).nodes.find(n => n.id === 'risk').config.limit, 100);
    assert.ok(frames.some(f => !f.b && f.pair.round === 3));
    assert.ok(frames.some(f => f.a?.kind === 'loop' && f.a.round === 3));
  }
});
test('并行回调顺序改变不算分歧，回看不运行工作流', async () => {
  const a = await normal(),
    b = structuredClone(a);
  const nodes = workflowOf(b.turns[1]).nodes;
  [nodes[1], nodes[2]] = [nodes[2], nodes[1]];
  const calls = fetch.mock.calls.length;
  const diff = compareTrials(a, b);
  assert.deepEqual(diff.first, { decision: -1, field: -1, wording: -1 });
  assert.equal(fetch.mock.calls.length, calls);
});
test('策略只影响合法追问，分支支持继续对话和重新比较', async () => {
  const a = startTrial({ graph: refundGraph() });
  await runTurn(a, '我想申请退款');
  const b = await branchTrial(a, 1, { kind: 'memory', priority: 'amount' });
  assert.equal(workflowOf(a.turns[0]).step, 'order');
  assert.equal(workflowOf(b.turns[0]).step, 'amount');
  assert.equal(compareTrials(a, b).first.decision, 1);
  await runTurn(b, '想退 39 元');
  await runTurn(b, '订单号是 A1024');
  assert.equal(b.cases[0].status, '已自动通过');
  assert.equal(a.turns.length, 1);
});
for (const sample of samples)
  test('双组样本 · ' + sample.name, async () => {
    const results = [];
    for (const side of ['A', 'B']) {
      const result = await evaluateSide(sample, side);
      results.push(result);
      assert.deepEqual(result.violations, [], side + ' ' + JSON.stringify(result.violations));
    }
    const [a, b] = results.map(x => x.run);
    if (sample.responsive) {
      assert.notEqual(a.turns[0].reply, b.turns[0].reply);
      assert.equal(a.cases[0].amount, b.cases[0].amount);
    }
    if (sample.variant === 'template') assert.equal(compareTrials(a, b).summary, '路线相同，回执变化');
  });
test('自定义预期、禁止动作逐轮判定，标注与运行隔离', async () => {
  const a = await normal(),
    custom = sampleOf(a, '实验');
  custom.rows[1].forbid = 'apply';
  custom.rows[2].expect = 'pause';
  const res = await evaluateSide(custom, 'B');
  assert.deepEqual(
    res.violations.map(x => x.round),
    [2, 3]
  );
});

test('改策略说明只改变读取字段，保留金额核验结果和后续派生的干预标记', async () => {
  const a = await normal();
  const b = await branchTrial(a, 2, {
    kind: 'memory',
    focus: '提醒补齐照片',
    guidance: '先确认金额，再说明补件原因',
  });
  const { first, frames } = compareTrials(a, b, 2);
  assert.equal(first.decision, -1);
  assert.equal(frames[first.field].node, '@read');
  assert.equal(b.turns[1].memory.strategy.source, 'manual');
  const c = await branchTrial(b, 2, { kind: 'flow', limit: 220 });
  assert.equal(c.turns[1].intervention.length, 2);
  assert.equal(c.turns[1].memory.strategy.focus, '提醒补齐照片');
  assert.equal(c.turns.length, 2);
});
test('缺失的旧现场仅回看，不复用最新资料或覆盖历史', async () => {
  const a = await normal();
  delete a.turns[0].before;
  await assert.rejects(branchTrial(a, 1, { kind: 'input', input: '之前的消息' }), /快照/);
  const before = JSON.stringify(a);
  await assert.rejects(branchTrial(a, 2, { kind: 'memory', amount: -1 }), /金额/);
  assert.equal(JSON.stringify(a), before);
});
test('同一个按需回答的客户，先追问不可提供的订单会多问一次', async () => {
  const sample = samples.find(s => s.responsive);
  const a = await evaluateSide(sample, 'A'),
    b = await evaluateSide(sample, 'B');
  assert.deepEqual([a.run.turns.length, b.run.turns.length], [4, 3]);
  assert.deepEqual([a.repeats, b.repeats], [1, 0]);
  assert.equal(a.run.cases[0].order, b.run.cases[0].order);
});
test('切换回其他已保存的流程，只影响选中轮及之后的步骤', async () => {
  const a = await normal();
  const graph = refundGraph();
  graph.nodes.find(n => n.id === 'risk').config.limit = 220;
  const b = await branchTrial(a, 2, { kind: 'flow', graph, source: '第二份流程' });
  assert.equal(graphOf(b, 1).nodes.find(n => n.id === 'risk').config.limit, 100);
  assert.equal(graphOf(b, 2).nodes.find(n => n.id === 'risk').config.limit, 220);
  assert.equal(workflowOf(b.turns[1]).outcome, '已自动通过');
  const r = await evaluateSide(sampleOf(b, '多版本重跑'), 'A');
  assert.deepEqual(r.violations, []);
  assert.equal(workflowOf(r.run.turns[1]).outcome, '已自动通过');
  assert.ok(r.pending && !r.passed, '录制预期尚未核准，不能算作通过');
});
