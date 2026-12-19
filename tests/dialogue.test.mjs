import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
globalThis.window = { Rete: require('../vendor/rete-2.0.5.min.js') };
test.beforeEach(t =>
  t.mock.method(globalThis, 'fetch', async path => ({
    ok: true,
    json: async () => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8')),
  }))
);
const { examples, runDialogue } = await import('../src/dialogue/engine/execution.js');
const { ConversationPlanner } = await import('../src/dialogue/engine/planner.js');
const { linkageDetails, linkageSnapshot, planningTransfer } = await import(
  '../src/dialogue/views/linkage.js'
);
const event = (result, id) => result.turn.events.find(entry => entry.id === id);
const loop = () => new Promise(resolve => setImmediate(resolve));

function start() {
  const planner = new ConversationPlanner();
  planner.start();
  return planner;
}
async function turn(planner, input, round, model) {
  const observation = planner.observeCustomer(input, round),
    memory = planner.snapshot;
  const result = await runDialogue({
    input,
    memory,
    observation,
    round,
    signal: new AbortController().signal,
    model,
    onWorkflow: feedback => planner.observeExecution(feedback, round),
  });
  planner.observeExecution(result.feedback, round);
  return result;
}
const plan = (focus, override = {}) => ({
  runId: 'fake-plan',
  value: {
    goal: '协助完成退款',
    stages: ['收集资料', '处理退款'],
    focus,
    guidance: '优先复用已知资料。',
    askPriority: 'order',
    ...override,
  },
});

test('会话开始就有跨轮策略，工作流逐轮使用策略和带来源的事实快照', async () => {
  const planner = start();
  assert.equal(planner.snapshot.strategy.revision, 1);
  assert.equal(planner.log[0].round, 0);
  assert.equal(planner.snapshot.strategy.stages.length, 3);
  const first = await turn(planner, examples[0].text, 1);
  assert.match(first.turn.reply, /订单号/);
  const next = await turn(planner, examples[1].text, 2);
  assert.match(next.turn.reply, /补传/);
  assert.equal(planner.snapshot.strategy.focus, '等待补交凭证');
  const third = await turn(planner, examples[2].text, 3);
  assert.match(third.turn.reply, /通过/);
  assert.deepEqual(
    third.turn.events.map(e => e.id),
    ['write', 'read', 'workflow', 'reply']
  );
  const read = event(third, 'read').data;
  assert.deepEqual(read.fields.amount, { value: 180, round: 1 });
  assert.deepEqual(read.fields.order, { value: 'A2048', round: 2 });
  assert.deepEqual(read.fields.evidence, { value: '已声明提交', round: 3 });
  assert.equal(read.strategy.focus, '核对订单与凭证');
  assert.equal(planner.snapshot.strategy.focus, '跟进处理结果');
  assert.ok(event(third, 'workflow').data.nodes.some(node => node.name === '核对凭证声明'));
  const progress = await turn(planner, examples[3].text, 4);
  assert.match(progress.turn.reply, /已自动通过/);
});

test('切换订单清理旧资料与结果，歧义不会覆盖原记忆', async () => {
  const planner = start();
  await turn(planner, '订单 A2048，申请退款 180 元，已上传照片。', 1);
  await turn(planner, 'A2048 或 A1024 都可能，申请退款 39 元。', 2);
  assert.equal(planner.snapshot.fields.order.value, 'A2048');
  assert.equal(planner.snapshot.fields.amount.value, 180);
  const changed = await turn(planner, '换成订单 A1024 继续处理。', 3);
  assert.match(changed.turn.reply, /多少元/);
  assert.deepEqual(planner.snapshot.fields.order, { value: 'A1024', round: 3 });
  for (const field of ['amount', 'evidence', 'receipt'])
    assert.equal(planner.snapshot.fields[field], undefined);
});

test('后台规划慢于工作流时，工作流继续回复，迟到策略不能覆盖新事实', async () => {
  const planner = start(),
    calls = [];
  planner.setModel(payload => new Promise(resolve => calls.push({ payload, resolve })), 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.trigger.round, 0);
  const runs = [];
  const first = await turn(planner, examples[0].text, 1, async payload => {
    runs.push(payload);
    return { value: { action: 'ask' } };
  });
  assert.match(first.turn.reply, /订单号/);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].strategy.round, 0);
  assert.equal(runs[0].context.amount, 180);
  assert.equal(calls.length, 1);
  calls[0].resolve(plan('旧开场'));
  await loop();
  assert.ok(planner.log.some(entry => entry.kind === 'superseded'));
  const pendingFeedback = linkageDetails({ turns: [first.turn], planLog: planner.log, round: 1 }, 'feedback')
    .records[0];
  assert.equal(pendingFeedback.plan, undefined);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].payload.memory.fields.amount.value, 180);
  assert.match(calls[1].payload.trigger.reason, /客户提供/);
  calls[1].resolve(plan('等待订单号'));
  await loop();
  assert.equal(planner.snapshot.strategy.focus, '等待订单号');
  assert.equal(planner.snapshot.strategy.source, 'model');
  assert.equal(event(first, 'read').data.strategy.round, 0);
  const completedFeedback = linkageDetails(
    { turns: [first.turn], planLog: planner.log, round: 1 },
    'feedback'
  ).records[0];
  assert.equal(completedFeedback.plan.revision, planner.snapshot.strategy.revision);
  assert.equal(completedFeedback.plan.updated, true);
});

test('同样的闲聊与工作流结果沿用策略，执行反馈不会替换已读快照', async () => {
  const planner = start();
  await turn(planner, '你好。', 1);
  const generation = planner.generation;
  const next = await turn(planner, '谢谢。', 2);
  assert.equal(planner.generation, generation);
  assert.deepEqual(event(next, 'read').data.strategy, planner.snapshot.strategy);
  assert.equal(planner.log.filter(entry => entry.kind === 'feedback').length, 1);
  assert.equal(
    planningTransfer(planner.log.find(entry => entry.kind === 'strategy' && !entry.updated)),
    null
  );
});

test('联动图按轮保留实际读版本，回看未读快照时不带入当前记忆', async () => {
  const planner = start();
  const first = await turn(planner, examples[0].text, 1);
  const second = await turn(planner, examples[1].text, 2);
  const unread = { round: 3, events: [], memory: planner.snapshot, failed: true };
  const data = {
    memory: planner.snapshot,
    turns: [first.turn, second.turn, unread],
    planLog: planner.log,
    plannerBusy: true,
    mode: 'local',
  };
  const live = linkageSnapshot({ ...data, round: null });
  const history = linkageSnapshot({ ...data, round: 1 });
  const failed = linkageSnapshot({ ...data, round: 3 });
  const read = event(first, 'read').data;
  assert.equal(live.memory.status, '记忆 v' + planner.snapshot.version);
  assert.equal(live.planner.busy, true);
  assert.equal(history.memory.status, '记忆 v' + read.version);
  assert.equal(history.planner.status, '策略 v' + read.strategy.revision);
  assert.equal(history.planner.busy, false);
  assert.ok(history.events.every(row => row.round === 1));
  assert.ok(history.events.some(row => row.edge === 'read'));
  assert.equal(failed.memory.status, '未读取');
  assert.equal(failed.executor.detail, '此轮未读取快照');
});

test('三条连线的详情使用真实变更、当轮上下文和触发记录', async () => {
  const planner = start();
  const first = await turn(planner, examples[0].text, 1);
  const second = await turn(planner, examples[1].text, 2);
  const third = await turn(planner, examples[2].text, 3);
  const data = { turns: [first.turn, second.turn, third.turn], planLog: planner.log, round: null };
  const playback = linkageSnapshot({ ...data, memory: planner.snapshot, mode: 'local' }).transfers;
  assert.ok(playback.every(entry => entry.round === 3));
  const edges = playback.map(entry => entry.edge);
  assert.equal(edges[0], 'write');
  const readIndex = edges.indexOf('read');
  assert.ok(readIndex > 0 && edges.indexOf('feedback') > readIndex);
  const writes = linkageDetails(data, 'write').records;
  const strategy = writes.find(entry => entry.kind === 'strategy');
  const evidence = writes.flatMap(entry => entry.delta).find(change => change.key === 'evidence');
  assert.equal(evidence.after, '已声明提交');
  assert.ok(strategy.delta.some(change => change.key === 'focus' && change.before !== change.after));
  const read = linkageDetails(data, 'read').records[0];
  assert.equal(read.input, examples[2].text);
  assert.equal(read.data.version, event(third, 'read').data.version);
  assert.ok(read.data.version < planner.snapshot.version);
  assert.deepEqual(read.data.fields.order, { value: 'A2048', round: 2 });
  assert.deepEqual(read.options, event(third, 'workflow').data.options);
  const feedback = linkageDetails(data, 'feedback').records;
  assert.equal(feedback.length, 1);
  assert.equal(feedback[0].outcome, '已自动通过');
  assert.ok(feedback[0].changes.some(change => change.key === 'receipt' && change.after === '已自动通过'));
  assert.equal(feedback[0].plan.revision, strategy.strategy.revision);
  const old = { ...data, round: 1, planLog: [] };
  assert.ok(linkageDetails(old, 'write').records[0].delta.some(change => change.key === 'amount'));
  assert.equal(linkageDetails(old, 'read').records[0].data.fields.order, undefined);
  assert.deepEqual(linkageDetails(old, 'feedback').records, []);
});

test('停止旧会话后，新旧会话策略与事实隔离', async () => {
  const planner = start();
  let resolve;
  planner.setModel(
    () =>
      new Promise(done => {
        resolve = done;
      }),
    0
  );
  const current = start();
  planner.stop();
  const oldVersion = planner.snapshot.version;
  resolve(plan('旧会话'));
  await loop();
  assert.equal(planner.snapshot.version, oldVersion);
  assert.equal(current.snapshot.strategy.revision, 1);
  assert.deepEqual(current.snapshot.fields, {});
});

const application = '订单 A2048 未提供照片，申请退款 180 元。';
test('先别退优先于照片声明，询问与暂停均不办理，明确继续才核验', async () => {
  const p = start();
  await turn(p, application, 1);
  const pause = await turn(p, '先别退了，我已经上传了照片，只想问一下。', 2);
  assert.match(pause.turn.reply, /暂停/);
  assert.equal(event(pause, 'workflow').data.nodes.length, 0);
  assert.equal(p.snapshot.fields.evidence.value, '已声明提交');
  assert.equal(p.snapshot.fields.receipt.value, '需要补充凭证');
  assert.match((await turn(p, '照片已经上传了', 3)).turn.reply, /暂停/);
  assert.match((await turn(p, '能撤销吗？', 4)).turn.reply, /撤销/);
  assert.match((await turn(p, '先暂停，但请继续申请', 5)).turn.reply, /确认/);
  assert.match((await turn(p, '请继续申请', 6)).turn.reply, /通过/);
  const again = await turn(p, '请继续申请', 7);
  assert.equal(event(again, 'workflow').data.nodes.length, 0);
  assert.equal(p.cases.filter(c => !c.seed).length, 1);
});
test('同一笔 A1024 通过、撤销及进度共享状态，重复申请不新建', async () => {
  const p = start(),
    text = '订单 A1024 想退 39 元，请帮我处理。';
  await turn(p, text, 1);
  await turn(p, text, 2);
  const result = await turn(p, '订单 A1024，撤销这笔退款申请。', 3);
  assert.match(result.turn.reply, /无法撤销.*已自动通过/);
  assert.match((await turn(p, '刚才那笔退款到哪了？', 4)).turn.reply, /已自动通过/);
  assert.equal(p.cases.length, 1);
  assert.equal(p.cases[0].id, p.snapshot.fields.caseId.value);
});
test('样本可撤销，重复撤销与进度不回滚，咨询不撤销', async () => {
  const p = start();
  assert.match((await turn(p, '订单 A2048，能撤销吗？', 1)).turn.reply, /撤销/);
  assert.match((await turn(p, '查退款进度', 2)).turn.reply, /审核中/);
  for (const [i, input] of ['请撤销', '再撤销一次', '进度怎么样了'].entries())
    assert.match((await turn(p, input, i + 3)).turn.reply, /已撤销/);
});
test('订单切换后歧义先选申请，选择后只使用对应状态', async () => {
  const p = start();
  await turn(p, application, 1);
  const id = p.snapshot.fields.caseId.value;
  await turn(p, '订单 A1024 退款 39 元。', 2);
  assert.match((await turn(p, '再看下 A2048 的进度。', 3)).turn.reply, /请选择/);
  const result = await turn(p, '申请 #' + id, 4);
  assert.match(result.turn.reply, /需要补充凭证/);
  assert.equal(p.snapshot.fields.amount.value, 180);
  assert.equal(p.snapshot.fields.evidence.value, '尚未提交');
});
test('事实引用原始事件，兼容过去错误使用策略版本的执行事件', async () => {
  const p = start();
  const first = await turn(p, application, 1);
  const data = { turns: [first.turn], planLog: p.log, round: 1 };
  const writes = () =>
    linkageDetails(data, 'write').records.filter(e => e.delta?.some(d => d.key === 'evidence'));
  assert.equal(writes().length, 1);
  assert.equal(writes()[0].id, event(first, 'write').data.writeId);
  delete event(first, 'write').data.writeId;
  event(first, 'write').data.version = event(first, 'read').data.version;
  assert.equal(writes().length, 1);
});
test('绑定 220 元版决定实际路径和咨询话术，追问无虚构节点', async () => {
  const { refundGraph } = await import('../src/workflow/refund/flow.js');
  const graph = refundGraph();
  graph.nodes.find(n => n.id === 'risk').config.limit = 220;
  const p = start();
  async function bound(input, round) {
    const observation = p.observeCustomer(input, round);
    return runDialogue({
      graph,
      input,
      observation,
      memory: p.snapshot,
      round,
      signal: new AbortController().signal,
    });
  }
  assert.match((await bound('退款规则是什么？', 1)).turn.reply, /220/);
  assert.equal(event(await bound('我想申请退款', 2), 'workflow').data.nodes.length, 0);
  const result = await bound(application, 3);
  assert.match(result.turn.reply, /通过/);
  const nodes = event(result, 'workflow').data.nodes,
    risk = nodes.find(n => n.id === 'risk');
  assert.equal(nodes[0].id, 'lookup');
  assert.equal(risk.input.amount, 180);
  assert.equal(risk.port, 'else');
  assert.equal(risk.sent[0], 'rf-risk-else-receipt');
  assert.ok(nodes.some(n => n.scope[0] === 'receipt' && n.id === 'format'));
  assert.ok(!nodes.some(n => n.id === 'evidence'));
});

test('缺少出口的画布明确提示，内置可用，已固定快照不随草稿变动', async () => {
  const { refundGraph } = await import('../src/workflow/refund/flow.js');
  const { validateDialogueGraph } = await import('../src/workflow/refund/binding.js');
  const g = refundGraph();
  assert.doesNotThrow(() => validateDialogueGraph(g));
  const broken = structuredClone(g);
  broken.edges = broken.edges.filter(e => e.from !== 'risk' || e.fromPort !== 'else');
  assert.throws(() => validateDialogueGraph(broken), /需核对凭证.*生成退款回执/);
  const badChild = structuredClone(g);
  badChild.nodes.find(n => n.id === 'receipt').child.edges.pop();
  assert.throws(() => validateDialogueGraph(badChild), /返回回执/);
  const saved = structuredClone(g);
  g.nodes.find(n => n.id === 'risk').config.limit = 220;
  const p = start(),
    observation = p.observeCustomer(application, 1);
  const response = await runDialogue({
    input: application,
    round: 1,
    memory: p.snapshot,
    graph: saved,
    bound: true,
    observation,
    signal: new AbortController().signal,
  });
  assert.match(response.turn.reply, /需要补充凭证/);
  assert.equal(event(response, 'workflow').data.nodes.find(n => n.id === 'risk').port, 'out');
});
test('同单另办的多笔申请可按编号撤销，不影响其他申请和旧快照', async () => {
  const p = start();
  const a = await turn(p, application, 1);
  const id = event(a, 'workflow').data.caseId;
  const b = await turn(p, 'A2048 再申请一笔退款 35 元。', 2);
  const second = event(b, 'workflow').data.caseId;
  assert.notEqual(second, id);
  const old = p.snapshot;
  assert.match((await turn(p, '撤销申请 #' + id, 3)).turn.reply, /已撤销/);
  assert.equal(old.fields.receipt.value, '已自动通过');
  const restored = new ConversationPlanner(
    JSON.parse(JSON.stringify({ memory: p.snapshot, cases: p.cases, log: p.log }))
  );
  assert.match((await turn(restored, '查询退款进度 #' + second, 4)).turn.reply, /已自动通过/);
  assert.equal(restored.snapshot.fields.amount.value, 35);
  assert.equal(restored.snapshot.fields.amount.round, 2);
  assert.match((await turn(restored, '查询退款进度 #' + id, 5)).turn.reply, /已撤销/);
  assert.equal(restored.snapshot.fields.amount.round, 1);
});
test('叫停、撤销咨询和互斥操作都不能触发撤销或申请', async () => {
  for (const s of ['先别退了', '不想退了', '暂停办理', '能取消退款吗', '不要撤销', '先暂停，但继续申请']) {
    const p = start();
    const result = await turn(p, '订单 A2048 退款 180 元，已上传照片。' + s, 1);
    assert.equal(event(result, 'workflow').data.nodes.length, 0, s);
    assert.equal(p.cases.length, 0);
  }
});
test('重复发送另办请求不能重复创建，询问能否继续不会解锁', async () => {
  const p = start();
  const input = '订单 A1024 再申请一笔退款 39 元。';
  await turn(p, input, 1);
  await turn(p, input, 2);
  assert.equal(p.cases.length, 1);
  await turn(p, '暂停', 3);
  assert.match((await turn(p, '可以继续申请吗？', 4)).turn.reply, /暂停/);
});
test('执行发生异常可追溯到实际失败子节点，未创建申请', async () => {
  const { refundGraph } = await import('../src/workflow/refund/flow.js');
  const graph = refundGraph();
  graph.nodes.find(n => n.id === 'receipt').child.nodes.find(n => n.id === 'format').config.pattern =
    '退款 {{amunt}}';
  const p = start(),
    observation = p.observeCustomer(application, 1);
  const result = await runDialogue({
    input: application,
    round: 1,
    memory: p.snapshot,
    graph,
    bound: true,
    observation,
    signal: new AbortController().signal,
  });
  assert.equal(result.turn.failed, true);
  const nodes = event(result, 'error').data.nodes;
  assert.ok(nodes.some(n => n.id === 'format' && n.failed && n.scope[0] === 'receipt'));
  assert.ok(!nodes.some(n => n.id === 'reply'));
  assert.equal(p.cases.length, 0);
});
