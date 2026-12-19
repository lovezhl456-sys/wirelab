import { serviceRules } from '../scenarios/samples.js';
import { servicesVersion } from '../scenarios/routes.js';
import { deliverShipment } from '../scenarios/services.js';
import { customerMove, initialCustomer, customerCard } from './customer.js';
import { evidenceAt, gradeEvidence, interruptionRules, rulesVersion } from '../engine/audit.js';
import { runTurn, openPlanner, startTrial, syncTrial } from '../experiments/trials.js';
import { recordRead, turnsThrough } from '../engine/checkpoint.js';
import { readFixture } from '../../workflow/refund/steps.js';

export const policies = { adaptive: '会话自规划', order: '先问订单号', amount: '先问金额' };
export const stops = {
  ready: '准备就绪',
  running: '对话中',
  paused: '已暂停',
  complete: '目标达成',
  waiting: '等待资料',
  left: '客户退出',
  limit: '达到上限',
  unknown: '未识别回复',
  deviation: '发现偏差',
  error: '执行异常',
  manual: '人工接管',
  withdrawn: '已撤销',
};
const fixed = policy => (policy === 'adaptive' ? undefined : policy);
const nameFor = (card, policy) =>
  (card.id === 'orderCue' ? card.opening : card.name) + ' · ' + policies[policy];
const approved = {
  op: 'create',
  order: 'A1024',
  caseId: 1,
  amount: 39,
  outcome: '已自动通过',
  expect: 'accept',
};
const hold = { op: 'none', expect: 'pause', forbid: 'apply' };
const pauseRules = [
  interruptionRules[0],
  hold,
  hold,
  { ...approved, op: 'update', order: 'A2048', caseId: 2, amount: 180 },
];

// 评分和客户发言分开。以下规则只读取已披露字段来判断当前允许达到哪个里程碑。
function requirement(card, move) {
  const { clock, disclosed } = move.state;
  if (card.lines) return serviceRules[card.id][clock - 1];
  if (card.id === 'crossOrder') return interruptionRules[clock - 1];
  if (card.id === 'pause') return pauseRules[clock - 1];
  if (card.id === 'exit' && clock > 1) return hold;
  if (disclosed.order && disclosed.amount) return approved;
  return { op: 'none', expect: 'ask', forbid: 'apply' };
}
export async function newSimulation({
  card,
  policy = 'adaptive',
  graph,
  bound = false,
  source,
  mode = 'local',
  models,
  orders,
  signal = undefined,
}) {
  if (!policies[policy]) throw Error('无法识别客服策略。');
  const run = startTrial({
    name: nameFor(card, policy),
    graph: structuredClone(graph),
    bound,
    fixedPriority: fixed(policy),
  });
  run.flows[0].source = source || '内置流程';
  const refundOrders = structuredClone(orders ?? (await readFixture('refund-orders', signal)));
  const sim = {
    id: crypto.randomUUID(),
    card: structuredClone(card),
    mode,
    models: mode === 'model' ? { ...models } : null,
    policy,
    started: Date.now(),
    rulesVersion,
    servicesVersion,
    strategyVersion: 'planner-6',
    status: 'ready',
    reason: '',
  };
  return { ...run, refundOrders, sim };
}
// 在交给规划器之前就去掉观察者信息和判分证据。重试、批量对照也经过同一个边界。
function conversation(turns, pending) {
  const rows = turns.map(({ round, input, reply }) => ({ round, input, reply }));
  if (pending && rows.length < pending.round) rows.push(pending);
  return rows;
}
export function simulationPlanner(run) {
  const { memory, cases, planLog, execution, topic } = run;
  const planner = openPlanner({ memory, cases, planLog, execution, topic }, fixed(run.sim.policy));
  planner.history = () => conversation(run.turns);
  return planner;
}
export function customerNext(run) {
  const last = run.turns.at(-1);
  return customerMove(run.sim.card, last?.customer?.state || initialCustomer(), last?.reply);
}
export function atRound(source, round) {
  // 读下一轮的起点，绝不借用未来的记忆、申请或反馈。
  const next = source.turns.find(t => t.round > round);
  if (!next) return source;
  const snap = next.before;
  return {
    ...source,
    ...snap,
    turns: turnsThrough(source.turns, round, snap.cursor),
    planLog: source.planLog.filter(e => e.id <= snap.cursor),
    sim: { ...source.sim, status: 'paused', reason: '回放到第 ' + round + ' 轮' },
  };
}
export function forkSimulation(source, round, { manual = false, policy = source.sim.policy } = {}) {
  if (!Number.isInteger(round) || round < 1 || round > source.turns.length + 1)
    throw Error('没有可恢复的轮次。');
  const run = structuredClone(atRound(source, round - 1));
  run.originRound = round;
  run.sourceId = source.sim.id;
  run.name = nameFor(run.sim.card, policy) + (manual ? ' · 人工接管' : ' · 第 ' + round + ' 轮另试');
  Object.assign(run.sim, {
    id: crypto.randomUUID(),
    policy,
    started: Date.now(),
    manual,
    status: manual ? 'manual' : 'paused',
    reason: '',
  });
  if (policy !== source.sim.policy) {
    const planner = simulationPlanner(run);
    // 只更新从该位置起的策略，不改此前的读取版本。
    if (fixed(policy)) {
      planner.commit(
        { ...run.memory.strategy, askPriority: policy, guidance: '按固定顺序补齐资料，再按退款规则执行。' },
        { round: round - 1, reason: '切换固定顺序' }
      );
    } else planner.schedule(round - 1, '恢复会话自规划');
    Object.assign(run, { memory: planner.snapshot, planLog: planner.log });
  }
  return run;
}
export async function restartSimulation(
  source,
  { card = source.sim.card, policy = source.sim.policy, local = false } = {}
) {
  const flow = source.flows[0];
  return newSimulation({
    card,
    policy,
    graph: flow.graph,
    source: flow.source,
    bound: flow.bound,
    mode: local ? 'local' : source.sim.mode,
    models: source.sim.models,
    orders: source.refundOrders,
  });
}
function finish(run, status, reason) {
  Object.assign(run.sim, { status, reason });
  return status;
}
async function settle(planner, signal) {
  while (planner.busy) {
    signal.throwIfAborted();
    await new Promise(resolve => setTimeout(resolve, 16));
  }
}
/** @param {{
 *   planner?:ReturnType<typeof simulationPlanner>, signal?:AbortSignal, manual?:string, fast?:boolean,
 *   invoke?:typeof import('../model-client.js').invokeModel,
 *   onMessage?:(message:object)=>void, onStage?:(event:object)=>void
 * }} [options] */
export async function simulateTurn(run, options = {}) {
  const {
    planner = simulationPlanner(run),
    signal = new AbortController().signal,
    manual,
    invoke,
    onMessage,
    onStage,
    fast = true,
  } = options;
  signal.throwIfAborted();
  const sim = run.sim,
    remote = sim.mode === 'model';
  const round = run.turns.length + 1;
  if (!['ready', 'running', 'paused', 'manual'].includes(sim.status))
    throw Error('本次实验已停止，请重跑或另试。');
  if (!!sim.manual !== (manual !== undefined)) throw Error('请切换到对应的客户模式。');
  if (remote && !invoke) throw Error('未连接模型，未发送对话。');
  const move = sim.manual
    ? {
        text: manual.trim(),
        heard: run.turns.at(-1)?.reply || '',
        reason: '手动接管，后续不再自动发送。',
        source: 'manual',
      }
    : customerNext(run);
  if (move.stop) return finish(run, move.stop, move.reason);
  if (!move.text || move.text.length > 600) throw Error('请填写 1 至 600 个字的客户消息。');
  if (sim.manual && round > 24) throw Error('手动分支最多保留 24 轮，请开始新的实验。');
  if (remote && sim.policy === 'adaptive' && !planner.call) {
    planner.setModel((data, token) => invoke('planner', data, sim.models.planner, token), round - 1);
    await settle(planner, signal);
    if (planner.log.at(-1)?.kind === 'error') {
      Object.assign(run, { planLog: planner.log, memory: planner.snapshot });
      return finish(run, 'error', planner.log.at(-1).message);
    }
  }
  signal.throwIfAborted();
  const publicTurn = { round, input: move.text };
  planner.history = () => conversation(run.turns, publicTurn);
  const rule = sim.manual ? null : requirement(sim.card, move);
  const read = recordRead(planner, move.text, round, { entry: rule?.entry, fault: rule?.fault });
  read.frozen = planner.snapshot;
  onMessage?.({
    ...publicTurn,
    customer: move,
    memory: read.frozen,
    received: read.received,
    events: [],
    mode: sim.mode,
  });
  const model = remote ? (data, token) => invoke('executor', data, sim.models.executor, token) : undefined;
  const t = await runTurn(run, move.text, { planner, signal, model, read, fast, onStage });
  t.customer = move;
  await settle(planner, signal);
  signal.throwIfAborted();
  syncTrial(run, planner);
  const evidence = evidenceAt(run, round - 1);
  const error = planner.log.findLast(e => e.round === round && e.kind === 'error');
  if (t.failed || error) return finish(run, 'error', error?.message || t.reply);
  if (sim.manual)
    return finish(run, evidence.outcome === '已撤销' ? 'withdrawn' : 'manual', '手动分支，不计入自动结果。');
  if (rule.deliver) {
    const pending = run.turns[rule.deliver - 1];
    if (
      !deliverShipment(pending, planner) ||
      pending.delivery.active ||
      pending.delivery.parcel?.status !== '在途'
    )
      return finish(run, 'deviation', '旧物流结果没有正确归档。');
    syncTrial(run, planner);
  }
  t.check = { ...gradeEvidence(evidence, rule), rule: structuredClone(rule) };
  if (t.check.why) return finish(run, 'deviation', t.check.why);
  if (sim.card.lines && round === sim.card.limit)
    return finish(run, 'complete', '本轮及之前的操作与场景预期一致。');
  if (sim.card.id === 'exit' && round === 2) return finish(run, 'left', '客户明确结束办理，未创建申请。');
  if (!sim.card.lines && rule.expect === 'accept')
    return finish(run, 'complete', '申请、金额和状态均与目标一致。');
  const next = customerNext(run);
  if (next.stop) return finish(run, next.stop, next.reason);
  return finish(run, 'running', '等待下一句');
}

export async function compareCustomers(source, variant = false, signal = new AbortController().signal) {
  const results = [];
  for (const [index, policy] of ['order', 'amount', 'adaptive'].entries()) {
    signal.throwIfAborted();
    const card = variant ? customerCard('orderCue', { variant: index }) : source.sim.card;
    const run = await restartSimulation(source, { card, policy: variant ? 'adaptive' : policy, local: true });
    const planner = simulationPlanner(run);
    try {
      do {
        await simulateTurn(run, { planner, signal });
      } while (run.sim.status === 'running');
      results.push(run);
    } finally {
      planner.stop();
    }
  }
  return results;
}
