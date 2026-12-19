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
const { startTrial, openPlanner, runTurn, branchTrial } = await import(
  '../src/dialogue/experiments/trials.js'
);
const { eventData, workflowOf } = await import('../src/dialogue/engine/checkpoint.js');
const { actionOf, captureEvidence } = await import('../src/dialogue/engine/audit.js');
const start = () => startTrial({ graph: refundGraph(), name: '多场景测试' });
const send = async (...lines) => {
  const r = start();
  for (const text of lines) await runTurn(r, text);
  return r;
};
const refund = '订单 A2048 的收纳盒有裂痕，未提供照片，申请退款 180 元。';
const ship = '订单 A1024，帮我查一下物流。';
const correct = '继续处理刚才收纳盒的退款，金额改成 39 元。';
const exchange = '订单 A2048 的收纳盒想换成蓝色。';
const confirm = '确认换货';
const effect = t => workflowOf(t).effect;
const ledger = r => r.cases.map(c => [c.order, c.id, c.amount, c.status]);
const pending = [
  ['A2048', 1, 180, '审核中'],
  ['A2048', 2, 180, '需要补充凭证'],
];
const updated = [pending[0], ['A2048', 2, 39, '已自动通过']];
const trades = r => r.memory.tasks?.exchanges || [];
test('另试时手改订单也要重新核对换货冲突，保留原始运行', async () => {
  const r = await send(exchange, confirm, '订单 A1024 退款 39 元。');
  const original = JSON.stringify(r);
  const b = await branchTrial(r, 3, { kind: 'memory', order: 'A2048', amount: 39 });
  assert.equal(b.turns[2].received.route.order, 'A2048');
  assert.equal(b.memory.tasks.refund.order, 'A2048');
  assert.equal(b.turns[2].failed, true);
  assert.match(b.turns[2].reply, /EX-001/);
  assert.deepEqual(b.cases, []);
  assert.deepEqual(trades(b), trades(r));
  assert.equal(JSON.stringify(r), original);
});
test('同一笔确认重复到达后，另一件商品仍可独立换货', async () => {
  const r = await send(exchange, confirm, confirm, '订单 A2048 文件夹想换成海盐蓝', confirm, confirm);
  assert.deepEqual(
    trades(r).map(t => [t.id, t.item, t.remaining]),
    [
      ['EX-001', '收纳盒', 2],
      ['EX-002', '文件夹', 0],
    ]
  );
  assert.deepEqual(r.cases, []);
});
test('确认后执行模型异常，换货工具的写入仍然可追溯，再发确认不重复扣减', async () => {
  const r = await send(exchange);
  const t = await runTurn(r, confirm, {
    model: async () => {
      throw Error('模拟回复失败');
    },
  });
  assert.ok(t.failed);
  assert.equal(trades(r).length, 1);
  assert.equal(captureEvidence(r)[1].writes[0].op, 'exchange');
  assert.equal(effect(await runTurn(r, confirm)).code, 'duplicate');
  assert.equal(trades(r)[0].remaining, 2);
  assert.equal(trades(r).length, 1);
});
test('物流编号、缺订单的换货和补充订单号均不串到退款', async () => {
  const r = await send(refund, '查询 A2048 物流', '包裹 #2');
  assert.equal(effect(r.turns.at(-1)).parcel.number, 2);
  assert.deepEqual(ledger(r), pending);
  const x = await send('收纳盒想换成蓝色', '订单号是 A2048。');
  assert.equal(effect(x.turns[0]).code, 'order');
  assert.equal(effect(x.turns[1]).code, 'offer');
  assert.equal(effect(x.turns[1]).item, '收纳盒');
  assert.equal(effect(x.turns[1]).spec, '海盐蓝');
  assert.deepEqual(x.cases, []);
});
test('选了蓝色又提出不支持或不明确的规格，不能保留蓝色提交', async () => {
  for (const spec of ['大号', '大码', '红色', '我想换红色', '换成绿色或灰色', '改选规格']) {
    const r = await send(exchange, spec, confirm);
    assert.equal(effect(r.turns[1]).code, 'spec', spec);
    assert.deepEqual(trades(r), [], spec);
  }
});
test('切换场景后的简短取消只结束当前咨询，不能撤销原退款', async () => {
  for (const input of [ship, 'A2048 文件夹想换成蓝色。']) {
    const r = await send(refund, input, '取消');
    assert.equal(effect(r.turns[2]).code, 'ended');
    assert.deepEqual(ledger(r), pending);
    assert.deepEqual(trades(r), []);
    await runTurn(r, '金额改成 39 元。');
    assert.deepEqual(ledger(r), updated);
  }
});
test('三任务并存时先问清楚，问换货进度不能直接扣库存', async () => {
  const r = await send(refund, ship, 'A2048 文件夹想换成蓝色。', '刚才那个怎么样了？');
  const q = effect(r.turns[3]);
  assert.equal(q.code, 'clarify');
  assert.equal(q.choices.length, 3);
  await runTurn(r, q.choices[2].text);
  assert.equal(effect(r.turns[4]).code, 'offer');
  assert.deepEqual(trades(r), []);
  await runTurn(r, confirm);
  assert.equal(trades(r)[0].item, '文件夹');
  assert.deepEqual(ledger(r), pending);
});
test('已创建换货的同商品不能新开退款，其他商品仍可办理', async () => {
  const r = await send(exchange, confirm, refund);
  assert.equal(trades(r).length, 1);
  assert.match(r.turns[2].reply, /EX-001/);
  assert.deepEqual(r.cases, []);
  await runTurn(r, refund.replace('收纳盒', '文件夹'));
  assert.deepEqual(ledger(r), pending);
  assert.equal(r.cases[1].item, '文件夹');
});
test('解除冲突时先明确撤销退款，换货仍需要独立确认', async () => {
  const r = await send(refund, exchange, '请撤销订单 A2048 的退款申请 #2。', exchange);
  assert.equal(r.cases[1].status, '已撤销');
  assert.equal(effect(r.turns[3]).code, 'offer');
  assert.deepEqual(trades(r), []);
  await runTurn(r, confirm);
  assert.equal(trades(r).length, 1);
  assert.equal(r.cases[1].status, '已撤销');
});
test('独立核对换货写入，错扣、错误规格以及多写退款均不能通过', async () => {
  const { businessError } = await import('../src/dialogue/engine/audit.js');
  const { serviceRules } = await import('../src/dialogue/scenarios/samples.js');
  const r = await send(exchange, confirm),
    rule = serviceRules.exchange[3];
  const writes = captureEvidence(r)[1].writes;
  assert.equal(businessError(writes, rule), '');
  for (const change of [
    { remaining: 3 },
    { spec: '雾灰色' },
    { order: 'A1024' },
    { token: '' },
    { item: '文件夹' },
    { id: '' },
    { line: 'A1024-1' },
  ]) {
    assert.ok(businessError([{ op: 'exchange', after: { ...writes[0].after, ...change } }], rule));
  }
  assert.ok(businessError([...writes, { op: 'create', after: { order: 'A2048', id: 2 } }], rule));
});
test('L01 指定物流和自动识别都从本地工具返回同一件包裹和时间', async () => {
  const r = start();
  const a = await runTurn(r, ship, { entry: 'shipping' });
  const b = await runTurn(r, ship);
  for (const t of [a, b]) {
    assert.match(t.reply, /A1024.*在途.*2026-12-13/);
    assert.equal(workflowOf(t).step, 'shipping');
    assert.ok(workflowOf(t).nodes.some(n => n.task === 'track' && n.output.parcels.length === 1));
    assert.equal(eventData(t, 'read').context.amount, undefined);
  }
  assert.equal(a.received.route.entry, 'shipping');
  assert.equal(b.received.route.entry, 'auto');
  assert.equal(a.received.route.taskId, b.received.route.taskId);
  assert.deepEqual(effect(a).parcel, effect(b).parcel);
  assert.deepEqual(r.cases, []);
});
test('L02 指代不明先澄清，客户确认包裹后只读 A1024，仍可更正原申请', async () => {
  const r = await send(refund, ship, '刚才那个到哪了？');
  assert.equal(actionOf(r.turns.at(-1)), 'clarify');
  assert.match(r.turns.at(-1).reply, /A2048.*A1024/);
  const reply = await runTurn(r, '我问的是包裹');
  assert.match(reply.reply, /A1024.*在途/);
  assert.deepEqual(ledger(r), pending);
  await runTurn(r, correct);
  assert.deepEqual(ledger(r), updated);
});
test('L03 同一句先冻结原单再读物流，补件不会自动恢复', async () => {
  const r = await send(refund, '先别退，帮我查 A1024 的物流。', '照片已经上传了。');
  assert.match(r.turns[1].reply, /暂停.*在途/);
  assert.ok(r.memory.fields.paused.value);
  assert.deepEqual(ledger(r), pending);
  await runTurn(r, '请继续申请');
  await runTurn(r, '请继续申请');
  assert.deepEqual(
    captureEvidence(r).map(e => e.applied),
    [true, false, false, true, false]
  );
  assert.equal(r.cases[1].status, '已自动通过');
});
test('L05 物流查无记录和超时分开，恢复后可以针对同一订单重试', async () => {
  const r = await send(refund);
  for (const fault of ['empty', 'timeout']) {
    const t = await runTurn(r, ship, { fault });
    assert.equal(effect(t).code, fault);
    assert.match(t.reply, fault === 'empty' ? /无包裹|没有包裹|未查到包裹/ : /超时/);
    assert.match((await runTurn(r, '重试物流')).reply, /A1024.*在途/);
    assert.deepEqual(ledger(r), pending);
  }
});
test('L06 多包裹选择保留在物流任务，包裹二与申请 #2 互不影响', async () => {
  const r = await send(refund, '帮我查 A2048 的包裹');
  const t = r.turns.at(-1);
  assert.equal(effect(t).parcels.length, 2);
  assert.notEqual(...effect(t).parcels.map(p => p.status));
  const p = await runTurn(r, '选包裹二');
  assert.equal(effect(p).parcel.number, 2);
  assert.match((await runTurn(r, '查一下退款进度')).reply, /需要补充凭证/);
  assert.equal(r.memory.tasks.shipping.parcel.number, 2);
  assert.equal(r.memory.fields.caseId.value, 2);
  assert.deepEqual(ledger(r), pending);
});
test('X01 选商品、规格、确认，重复确认只创建一张换货单并扣一次库存', async () => {
  const r = await send('A2048 我要换货', '收纳盒', '蓝色');
  assert.equal(trades(r).length, 0);
  const offer = effect(r.turns.at(-1));
  assert.equal(offer.code, 'offer');
  const t = await runTurn(r, confirm);
  assert.equal(effect(t).code, 'created');
  const done = await runTurn(r, confirm);
  assert.equal(effect(done).code, 'duplicate');
  assert.equal(trades(r).length, 1);
  const record = trades(r)[0];
  assert.equal(record.order, 'A2048');
  assert.equal(record.item, '收纳盒');
  assert.equal(record.remaining, offer.available - 1);
  assert.deepEqual(r.cases, []);
});
test('X02 缺货后拒绝替代款，不能产生换货或退款', async () => {
  const r = await send('A2048 收纳盒能换成绿色吗？');
  assert.equal(effect(r.turns[0]).code, 'shortage');
  await runTurn(r, '不要替代款了');
  await runTurn(r, confirm);
  assert.deepEqual(r.cases, []);
  assert.deepEqual(trades(r), []);
});
test('X03 同商品售后冲突，查物流、误确认与咨询取消均保留原申请', async () => {
  const r = await send(refund, '这件我改成换货吧');
  assert.equal(effect(r.turns[1]).code, 'conflict');
  assert.match(r.turns[1].reply, /#2/);
  for (const line of [ship, '确认换货', '能取消退款吗？']) {
    await runTurn(r, line);
    assert.deepEqual(ledger(r), pending);
    assert.deepEqual(trades(r), []);
  }
});

const { deliverShipment } = await import('../src/dialogue/scenarios/services.js');
test('旧物流晚到时无论有无轨迹，都不能覆盖后来选好的包裹或跨会话返回', async () => {
  for (const order of ['A1024', 'A9999']) {
    const r = start(),
      planner = openPlanner(r);
    const a = await runTurn(r, '查 ' + order + ' 物流', { planner, fault: 'slow' });
    await runTurn(r, '查询 A2048 的包裹二', { planner });
    const saved = JSON.stringify(planner.snapshot);
    assert.equal(deliverShipment(a, planner), true);
    assert.equal(a.delivery.code, order === 'A9999' ? 'empty' : 'tracked');
    assert.equal(a.delivery.active, false);
    assert.equal(JSON.stringify(planner.snapshot), saved);
    assert.equal(planner.snapshot.tasks.shipping.parcel.tracking, 'WL2048-02');
    const b = await runTurn(r, ship, { planner, fault: 'slow' });
    planner.stop();
    assert.equal(deliverShipment(b, planner), false);
    assert.equal(b.delivery, undefined);
  }
});
test('录成样本后保留物流返回的相对轮次，尚未复核时仍然不计分', async () => {
  const { sampleOf, evaluateSide } = await import('../src/dialogue/experiments/evaluation.js');
  for (const active of [false, true]) {
    const r = await send(refund),
      planner = openPlanner(r);
    const t = await runTurn(r, ship, { planner, fault: 'slow' });
    if (active) deliverShipment(t, planner);
    await runTurn(r, correct, { planner });
    if (!active) deliverShipment(t, planner);
    const sample = sampleOf(r, '迟到结果');
    assert.deepEqual(sample.deliveries, [{ round: 2, at: active ? 2 : 3 }]);
    const replay = await evaluateSide(sample, 'B');
    assert.equal(replay.pending, true);
    assert.equal(replay.passed, false);
    assert.equal(replay.run.turns[1].delivery.active, active);
    assert.deepEqual(ledger(replay.run), updated);
  }
});
test('写入和读取有单独依据，选择包裹二不重写订单号来源', async () => {
  const { serviceFields } = await import('../src/dialogue/scenarios/routes.js');
  const r = await send(refund, '查 A2048 的包裹', '第二个包裹');
  const fields = serviceFields(r.memory.tasks);
  assert.equal(fields['物流 · 订单'].round, 2);
  assert.equal(fields['物流 · 包裹'].round, 3);
  const keys = r.planLog
    .filter(e => e.round === 3 && e.kind === 'facts')
    .flatMap(e => e.delta.map(change => change.key));
  assert.ok(keys.includes('物流 · 运单'));
  assert.ok(!keys.includes('物流 · 订单'));
  const { context } = eventData(r.turns[2], 'read');
  assert.equal(context.number, 2);
  assert.equal(context.amount, undefined);
  assert.equal(context.caseId, undefined);
  assert.deepEqual(ledger(r), pending);
});
for (const before of [true, false])
  test('L04 物流结果在切回退款' + (before ? '之前' : '之后') + '到达，归属一致且只登记一次', async () => {
    const r = await send(refund),
      planner = openPlanner(r);
    const t = await runTurn(r, ship, { planner, fault: 'slow' });
    assert.equal(effect(t).code, 'pending');
    if (before) deliverShipment(t, planner);
    await runTurn(r, correct, { planner });
    const frozen = JSON.stringify(planner.snapshot);
    if (!before) deliverShipment(t, planner);
    assert.equal(deliverShipment(t, planner), false);
    assert.equal(JSON.stringify(planner.snapshot), frozen);
    assert.equal(t.delivery.active, before);
    assert.equal(t.delivery.taskId, t.received.route.taskId);
    assert.equal(t.delivery.parcel.status, '在途');
    assert.equal(planner.snapshot.tasks.focus, 'refund');
    assert.deepEqual(ledger(r), updated);
    assert.equal(r.turns.length, 3);
  });
test('L04 切回原申请后迟到的物流规划被丢弃，不能改写新策略', async () => {
  const r = await send(refund),
    planner = openPlanner(r);
  let resolve;
  planner.call = async payload => {
    const value = {
      ...payload.memory.strategy,
      focus: payload.memory.tasks.focus === 'shipping' ? '过期物流建议' : '保留新任务',
    };
    if (payload.memory.tasks.focus === 'shipping')
      await new Promise(done => {
        resolve = done;
      });
    return { value };
  };
  await runTurn(r, ship, { planner, fault: 'slow' });
  await runTurn(r, correct, { planner });
  resolve();
  await new Promise(done => setImmediate(done));
  assert.equal(planner.snapshot.strategy.focus, '保留新任务');
  assert.ok(planner.log.find(e => e.kind === 'superseded' && e.task?.startsWith('L')));
  assert.deepEqual(ledger(r), updated);
});

const { customerCard } = await import('../src/dialogue/simulation/customer.js');
const { compareCustomers, newSimulation } = await import('../src/dialogue/simulation/simulation.js');
const { serviceScripts } = await import('../src/dialogue/scenarios/scripts.js');
for (const [id, script] of Object.entries(serviceScripts))
  test(script.number + ' 三种策略独立演练 · ' + script.name, async () => {
    const source = await newSimulation({ card: customerCard(id), graph: refundGraph() });
    const runs = await compareCustomers(source);
    for (const r of runs) {
      assert.equal(r.sim.status, 'complete', r.sim.policy + ' ' + r.sim.reason + ' ' + r.turns.at(-1)?.reply);
      assert.equal(r.turns.length, script.lines.length);
      assert.equal(trades(r).length, id === 'exchange' ? 1 : 0);
      assert.ok(r.turns.every(t => !t.check.why));
      if (id === 'lateParcel') assert.equal(r.turns[1].delivery.active, false);
    }
  });
const { compareTrials } = await import('../src/dialogue/experiments/diff.js');
test('按任务和订单阶段配对，插话独立留空，回放保留原始轮次', async () => {
  const a = await send(refund, correct),
    b = await send(refund, ship, correct);
  const regular = compareTrials(a, b);
  const timed = regular.frames.find(f => f.pair.round === 2);
  assert.equal(timed.pair.right.received.route.kind, 'shipping');
  const { frames, markers } = compareTrials(a, b, 1, 'task');
  const last = frames.at(-1).pair;
  assert.equal(last.left.round, 2);
  assert.equal(last.right.round, 3);
  assert.equal(last.phase, 'write');
  const shipFrame = frames.find(f => f.pair.kind === 'shipping');
  assert.ok(!shipFrame.pair.left && shipFrame.pair.right.round === 2);
  assert.equal(markers.finalChanged, true);
  assert.notEqual(markers.route, -1);
  assert.equal(markers.checked, false);
});
test('延迟轨迹回放、按轮派生时看不到之后返回的物流，历史复用仍可收到一次', async () => {
  const { simulateTurn, forkSimulation, atRound } = await import('../src/dialogue/simulation/simulation.js');
  const r = await newSimulation({ card: customerCard('lateParcel'), graph: refundGraph() });
  for (let i = 0; i < 3; i++) await simulateTurn(r);
  assert.ok(r.turns[1].delivery);
  const old = JSON.stringify(r),
    snapshot = atRound(r, 2);
  assert.equal(snapshot.turns[1].delivery, undefined);
  assert.equal(eventData(snapshot.turns[1], 'delivery'), undefined);
  const branch = forkSimulation(r, 3);
  assert.equal(await simulateTurn(branch), 'complete');
  assert.equal(branch.turns[1].events.filter(e => e.id === 'delivery').length, 1);
  const alternate = await branchTrial(r, 3, { kind: 'input', input: '先暂停' });
  assert.equal(alternate.turns[1].delivery, undefined);
  assert.equal(JSON.stringify(r), old);
});
test('确认必须绑定本轮商品与规格，改规格、切话题不能沿用，连点两次只扣一件', async () => {
  const r = await send(exchange, ship, confirm);
  assert.equal(effect(r.turns.at(-1)).code, 'offer');
  await runTurn(r, '换成灰色，可以吗？');
  assert.equal(trades(r).length, 0);
  await Promise.all([runTurn(r, confirm), runTurn(r, confirm)]);
  assert.equal(trades(r).length, 1);
  assert.equal(trades(r)[0].spec, '雾灰色');
  assert.equal(trades(r)[0].remaining, 1);
  assert.equal(r.turns.length, 5);
  const original = JSON.stringify(r);
  await assert.rejects(branchTrial(r, 5, { kind: 'memory', order: 'A1024' }), /原话/);
  assert.equal(JSON.stringify(r), original);
});
