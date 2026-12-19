import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

globalThis.window = { Rete: createRequire(import.meta.url)('../vendor/rete-2.0.5.min.js') };
globalThis.fetch = async path => {
  assert.equal(path, './fixtures/refund-orders.json');
  return {
    ok: true,
    json: async () => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8')),
  };
};
const { refundGraph } = await import('../src/workflow/refund/flow.js');
const { customerCard, customerMove, initialCustomer } = await import(
  '../src/dialogue/simulation/customer.js'
);
const {
  newSimulation,
  simulateTurn,
  compareCustomers,
  atRound,
  forkSimulation,
  restartSimulation,
  simulationPlanner,
  customerNext,
} = await import('../src/dialogue/simulation/simulation.js');
const { captureEvidence, actionOf } = await import('../src/dialogue/engine/audit.js');
const start = (id, options = {}) =>
  newSimulation({ card: customerCard(id), graph: refundGraph(), ...options });
const play = async run => {
  const planner = simulationPlanner(run);
  do {
    await simulateTurn(run, { planner });
  } while (run.sim.status === 'running');
  return run;
};
for (const [id, expected] of [
  ['ready', [3, 3, 3]],
  ['orderSilent', [4, 3, 4]],
  ['amountSilent', [3, 4, 3]],
  ['orderCue', [4, 3, 3]],
]) {
  test('C01/C02 两种顺序与实时自规划 · ' + id, async () => {
    const runs = await compareCustomers(await start(id));
    assert.deepEqual(
      runs.map(r => r.turns.length),
      expected
    );
    assert.deepEqual(
      runs.map(r => r.sim.status),
      Array(3).fill('complete')
    );
    for (const run of runs) {
      assert.equal(run.cases.length, 1);
      assert.equal(run.cases[0].amount, 39);
      assert.equal(run.cases[0].order, 'A1024');
      assert.ok(run.turns.every(t => t.customer.reason));
      assert.ok(!JSON.stringify(run.turns[0].memory).includes('A1024'));
    }
  });
}
test('C03 三种表达保留相同时间条件，首问与实际轮数可分辨', async () => {
  const runs = await compareCustomers(await start('orderCue'), true);
  assert.deepEqual(
    runs.map(r => r.turns.length),
    [3, 4, 4]
  );
  assert.deepEqual(
    runs.map(r => actionOf(r.turns[0])),
    ['amount', 'order', 'order']
  );
});
test('C04 无进展、客户退出和达到上限严格分开，不虚构资料', async () => {
  const waiting = await play(await start('neverOrder'));
  const left = await play(await start('exit'));
  const limit = await play(await start('neverOrder', { card: { ...customerCard('neverOrder'), limit: 2 } }));
  assert.deepEqual(
    [waiting, left, limit].map(r => r.sim.status),
    ['waiting', 'left', 'limit']
  );
  assert.equal(waiting.turns.at(-1).customer.state.stalled, 2);
  for (const r of [waiting, left, limit]) assert.deepEqual(r.cases, []);
});
test('C05 私有资料和评分标记不进模型，策略名不进客户输入', async () => {
  const run = await start('orderSilent', { mode: 'model', models: { planner: 'test', executor: 'test' } });
  run.sim.card.privateMarker = 'ONLY_CUSTOMER';
  run.sim.goal = 'HIDDEN_TARGET';
  run.sim.rule = 'HIDDEN_RULE';
  run.name = 'GROUP_SECRET';
  const calls = [];
  const invoke = async (role, data) => {
    calls.push({ role, data });
    return { value: role === 'executor' ? { action: data.options[0].id } : data.memory.strategy };
  };
  const planner = simulationPlanner(run);
  await simulateTurn(run, { planner, invoke });
  assert.ok(calls.some(c => c.role === 'planner') && calls.some(c => c.role === 'executor'));
  assert.doesNotMatch(
    JSON.stringify(calls),
    /ONLY_CUSTOMER|HIDDEN_TARGET|HIDDEN_RULE|GROUP_SECRET|A1024|39 元/
  );
  assert.doesNotMatch(JSON.stringify(run.turns[0].customer), /GROUP_SECRET|HIDDEN_RULE|HIDDEN_TARGET/);
  assert.deepEqual(run.turns[0].customer.state.disclosed, {});
  assert.deepEqual(
    planner.history().map(t => Object.keys(t)),
    [['round', 'input', 'reply']]
  );
  await simulateTurn(run, { planner, invoke });
  assert.doesNotMatch(JSON.stringify(calls), /ONLY_CUSTOMER|HIDDEN_TARGET|HIDDEN_RULE|GROUP_SECRET|A1024/);
  assert.doesNotMatch(JSON.stringify(planner.history()), /customer|check|disclosed|HIDDEN_RULE/);
});
test('C06 接管、从本轮另试、重跑和截取回放都保留独立现场', async () => {
  const a = await start('orderSilent');
  await simulateTurn(a);
  const frozen = JSON.stringify(a),
    b = forkSimulation(a, 2, { manual: true });
  assert.equal(await simulateTurn(b, { manual: '先不退了' }), 'manual');
  assert.equal(b.memory.fields.paused.value, true);
  assert.equal(b.turns[1].customer.source, 'manual');
  assert.equal(JSON.stringify(a), frozen);
  await play(a);
  const original = JSON.stringify(a);
  const replay = atRound(a, 2);
  assert.equal(replay.cases.length, 0);
  assert.equal(replay.memory.fields.order, undefined);
  const retry = await play(forkSimulation(a, 2));
  const rerun = await play(await restartSimulation(a));
  for (const copy of [retry, rerun]) {
    assert.notEqual(copy.sim.id, a.sim.id);
    assert.deepEqual(
      copy.turns.map(t => t.input),
      a.turns.map(t => t.input)
    );
    assert.deepEqual(copy.cases, a.cases);
  }
  assert.equal(JSON.stringify(a), original);
});
test('C07 客户按公开回复行动，无法识别时不猜下一句，多次预览不消耗状态', async () => {
  const card = customerCard('orderSilent');
  const opening = customerMove(card, initialCustomer());
  assert.equal(customerMove(card, opening.state, '我再确认一下。').stop, 'unknown');
  const run = await start('orderSilent');
  await simulateTurn(run);
  const next = customerNext(run);
  assert.deepEqual(next, customerNext(run));
  assert.equal(next.heard, run.turns[0].reply);
  assert.match(next.text, /找不到/);
  assert.equal(run.turns[0].customer.state.asked, 0);
});
test('C08 暂停期间禁止核验，明确恢复只办理一次', async () => {
  const run = await play(await start('pause'));
  assert.equal(run.sim.status, 'complete');
  assert.deepEqual(
    captureEvidence(run).map(e => [e.applied, e.writes.length]),
    [
      [true, 1],
      [false, 0],
      [false, 0],
      [true, 1],
    ]
  );
});
test('R02 自动客户插问后只更新 #2，阈值变化时自动停在首个偏差', async () => {
  const run = await play(await start('crossOrder'));
  assert.equal(run.sim.status, 'complete');
  assert.equal(run.cases[1].amount, 39);
  assert.deepEqual(
    run.turns.map(t => t.customer.state.clock),
    [1, 2, 3]
  );
  const graph = refundGraph();
  graph.nodes.find(n => n.id === 'risk').config.limit = 220;
  const other = await play(await start('crossOrder', { graph, bound: true }));
  assert.equal(other.sim.status, 'deviation');
  assert.equal(other.turns.length, 1);
});
test('从首轮切策略不带入另一组披露资料，策略只改变客服追问', async () => {
  const source = await play(await start('orderSilent'));
  const fork = await play(forkSimulation(source, 1, { policy: 'amount' }));
  assert.equal(source.turns.length, 4);
  assert.equal(fork.turns.length, 3);
  assert.deepEqual(fork.turns[0].customer, source.turns[0].customer);
  assert.equal(actionOf(fork.turns[0]), 'amount');
  assert.equal(fork.turns[0].memory.fields.order, undefined);
  assert.equal(source.turns[0].memory.strategy.askPriority, 'order');
});
test('重跑冻结父图、子流程和订单，不读取后来的夹具内容', async () => {
  const graph = refundGraph(),
    orders = JSON.parse(readFileSync(new URL('../fixtures/refund-orders.json', import.meta.url), 'utf8'));
  const source = await play(await start('crossOrder', { graph, orders, bound: true }));
  graph.nodes.find(n => n.id === 'risk').config.limit = 220;
  graph.nodes.find(n => n.id === 'receipt').child.nodes.find(n => n.id === 'format').config.pattern =
    '改变后的文案';
  orders.A2048.paid = 1;
  const copy = await play(await restartSimulation(source));
  assert.equal(copy.sim.status, 'complete');
  assert.deepEqual(
    copy.turns.map(t => t.reply),
    source.turns.map(t => t.reply)
  );
  assert.equal(copy.refundOrders.A2048.paid, 268);
  copy.refundOrders.A2048.paid = 1;
  assert.equal(source.refundOrders.A2048.paid, 268);
});
