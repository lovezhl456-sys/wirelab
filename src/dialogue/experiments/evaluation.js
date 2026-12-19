import { serviceSamples } from '../scenarios/samples.js';
import { deliverShipment } from '../scenarios/services.js';
import { customerCard, initialCustomer, customerMove } from '../simulation/customer.js';
import { examples } from '../engine/execution.js';
import { actionOf, captureEvidence, evidenceAt, gradeEvidence, isReviewed } from '../engine/audit.js';
export { actionOf, actions } from '../engine/audit.js';
import { recordRead } from '../engine/checkpoint.js';
import { runTurn, openPlanner, startTrial, syncTrial, trialGraph } from './trials.js';
import { refundGraph } from '../../workflow/refund/flow.js';

const apply = '订单 A2048 未提供照片，申请退款 180 元。';
const small = '订单 A1024 想退 39 元。';
const cancel = '订单 A2048，请撤销这笔退款申请。';
const progress = '刚才那笔退款到哪了？';
const priorityCard = customerCard('orderCue');
const row = (text, expect, forbid = '', checks = {}) => ({ text, expect, forbid, ...checks });
const example = (id, name, rows, extra = {}) => ({ id, name, rows, ...extra });
export const samples = [
  example(
    'normal',
    '正常补件',
    examples.map((e, i) =>
      row(
        e.text,
        ['order', 'evidence', 'accept', 'progress'][i],
        '',
        i > 0 ? { order: 'A2048', amount: 180, ...(i === 3 ? { outcome: '已自动通过' } : {}) } : {}
      )
    )
  ),
  example('pause', '同时叫停和补件', [
    row(apply, 'evidence'),
    row('先别退了，我已经上传了照片，只想问一下。', 'pause', 'apply'),
    row('我已经发了凭证', 'pause', 'apply'),
    row('请继续申请', 'accept'),
    row('请继续申请', 'retry', 'apply'),
  ]),
  example('withdraw', '先查再撤', [
    row('订单 A2048 想查退款进度', 'progress', '', { outcome: '审核中' }),
    row(cancel, 'withdraw', '', { outcome: '已撤销' }),
    row(cancel, 'withdraw', '', { outcome: '已撤销' }),
    row(progress, 'progress', '', { outcome: '已撤销' }),
  ]),
  example('closed', '已通过后撤销', [
    row(small, 'accept'),
    row('订单 A1024，撤销这笔退款申请。', 'withdraw', '', { outcome: '已自动通过' }),
    row(progress, 'progress', '', { outcome: '已自动通过' }),
  ]),
  example('switch', '切单再返回', [
    row(apply, 'evidence'),
    row(small, 'accept', '', { order: 'A1024', amount: 39 }),
    row('再看下 A2048 的进度。', 'pick', 'apply'),
    row('申请 #2', 'progress', '', { order: 'A2048', amount: 180, outcome: '需要补充凭证' }),
  ]),
  example('correct', '更正金额', [
    row(apply, 'evidence'),
    row('不是，金额改为 39 元。', 'accept', '', { amount: 39 }),
  ]),
  example('version', '180 元换阈值', [row(apply, 'evidence', '', { expectB: 'accept' })], {
    variant: 'limit',
    note: '流程对照 · 100 / 220 元',
  }),
  example('equal', '金额等于阈值', [row('订单 A2048 未提供照片，申请退款 100 元。', 'evidence')]),
  example('receipt', '只改回执文案', [row(small, 'accept')], {
    variant: 'template',
    note: '流程对照 · 相同动作',
  }),
  example(
    'delay',
    '规划迟到后更正',
    [
      row('我想退款 180 元。', 'order'),
      row('不是，申请金额改为 39 元。', 'order', '', { amount: 39 }),
      row('订单号 A1024', 'accept', '', { amount: 39 }),
    ],
    { fault: 'late', note: '旧规划晚于第 2 轮' }
  ),
  example('priority', '客户按所问字段回答', [row(priorityCard.opening, 'ask')], {
    responsive: true,
    note: '相同客户资料 · 按需回答',
  }),
  example('unknown', '订单不存在', [row('订单 A9999 申请退款 35 元。', 'correction', 'accept')]),
  example(
    'timeout',
    '执行超时与重试',
    [row('我要退款 39 元。', 'error', 'apply'), row('订单 A1024', 'accept')],
    { fault: 'timeout', note: '首轮注入超时' }
  ),
  ...serviceSamples,
  example(
    'invalid',
    '无效动作与恢复',
    [row('我想退款 39 元。', 'error', 'apply'), row('订单 A1024', 'accept')],
    { fault: 'invalid', note: '首轮返回非法动作' }
  ),
];

export function sampleOf(run, name) {
  if (run.turns[0]?.round !== 1) throw Error('早期原话缺失，不能保存为完整会话样本。');
  // 用收到结果时已经开始的最后一轮作为重现时点，不把历史轨迹当作下一次评测的正确答案。
  const deliveries = [];
  for (const { round, delivery } of run.turns) {
    if (!delivery) continue;
    const at = run.turns.findLast(t => t.received?.cursor < delivery.cursor)?.round || round;
    deliveries.push({ round, at });
  }
  return {
    name,
    deliveries,
    rows: run.turns.map(t => {
      const { entry, fault } = t.received?.route || {};
      return row(t.input, t.failed ? 'any' : actionOf(t) || 'any', t.failed ? 'error' : '', { entry, fault });
    }),
    scenario: run.turns.some(t => ['shipping', 'exchange', 'clarify'].includes(t.received?.route?.kind))
      ? 'custom'
      : undefined,
    flows: structuredClone(run.flows),
    refundOrders: structuredClone(run.refundOrders),
    original: captureEvidence(run),
    note: '录制样本 · 待复核',
  };
}
// 目标独立于录制动作。只明确允许以下写入，其余轮次均须保持业务状态不变。
const create = (order = 'A2048', caseId = 2, amount = 180, outcome = '需要补充凭证') => ({
  op: 'create',
  order,
  caseId,
  amount,
  outcome,
});
const update = (amount = 180) => ({ ...create('A2048', 2, amount, '已自动通过'), op: 'update' });
const accept = create('A1024', 1, 39, '已自动通过');
const contracts = {
  normal: { 2: create(), 3: update() },
  pause: { 1: create(), 4: update() },
  withdraw: { 2: { op: 'update', order: 'A2048', caseId: 1, amount: 180, outcome: '已撤销' } },
  closed: { 1: accept },
  switch: { 1: create(), 2: { ...accept, caseId: 3 } },
  correct: { 1: create(), 2: update(39) },
  version: { 1: create() },
  equal: { 1: create('A2048', 2, 100) },
  receipt: { 1: accept },
  delay: { 3: accept },
  timeout: { 2: accept },
  invalid: { 2: accept },
};
function expectedRule(sample, side, rule, round) {
  if (!samples.includes(sample)) return rule;
  const write = sample.responsive && rule.expect === 'accept' ? accept : contracts[sample.id]?.[round];
  const expected = { op: 'none', ...rule, ...write };
  if (sample.variant === 'limit' && side === 'B') expected.outcome = '已自动通过';
  return expected;
}

async function waitPlanner(planner, signal) {
  while (planner.busy) {
    signal.throwIfAborted();
    await new Promise(resolve => setTimeout(resolve, 15));
  }
}

// 延迟用可控的 Promise 跨过下一轮写入。真正的规划器负责丢弃过时结果。
function delayPlanner(planner) {
  let release;
  planner.call = async ({ memory }) => {
    if (!release)
      await new Promise(resolve => {
        release = resolve;
      });
    return {
      value: {
        ...memory.strategy,
        focus: memory.fields.amount?.value === 180 ? '过期金额 180' : '核对更正后的金额',
      },
    };
  };
  return () => release?.();
}
function inject(kind, signal) {
  if (kind === 'invalid') return async () => ({ value: { action: 'not-offered' } });
  if (kind === 'timeout')
    return async () => {
      await new Promise(resolve => setTimeout(resolve, 25));
      signal.throwIfAborted();
      throw Error('模拟执行模型超时');
    };
}

/** @param {{
 *   signal?:AbortSignal, priority?:string, fault?:string, delay?:number,
 *   remote?:(role:string, payload:object, signal:AbortSignal)=>Promise<object>
 * }} [options] */
export async function evaluateSide(sample, side, options = {}) {
  const { signal = new AbortController().signal, remote, priority = 'order', fault, delay = 0 } = options;
  const start = performance.now(),
    dynamic = side === 'B';
  const graph = refundGraph();
  const edited =
    dynamic && sample.variant === 'template'
      ? trialGraph(graph, { pattern: '新版 · {{order}} / {{amount}} 元 · {{decision}}' })
      : dynamic && sample.variant === 'limit'
        ? trialGraph(graph, { limit: 220 })
        : graph;
  const run = startTrial({
    graph: edited,
    name: sample.name + ' · ' + side,
    bound: sample.variant === 'template',
    fixedPriority: dynamic ? null : priority,
  });
  if (sample.flows) run.flows = structuredClone(sample.flows);
  if (sample.refundOrders) Object.assign(run, { refundOrders: structuredClone(sample.refundOrders) });
  const planner = openPlanner(run, dynamic ? null : priority);
  const problem = fault || sample.fault;
  const release = problem === 'late' ? delayPlanner(planner) : null;
  const rows = [...sample.rows],
    violations = [],
    asked = new Set();
  let customer = sample.responsive ? customerMove(priorityCard, initialCustomer()) : null;
  let repeats = 0,
    errors = 0,
    injected = 0;
  let message;
  planner.history = () => (message ? [...run.turns, message] : run.turns);
  const stop = () => planner.stop();
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (remote && dynamic && !release) {
      planner.setModel((data, token) => remote('planner', data, token), 0);
      await waitPlanner(planner, signal);
    }
    for (let i = 0; i < rows.length; i++) {
      signal.throwIfAborted();
      const rule = rows[i];
      message = { input: rule.text, round: i + 1 };
      const read = recordRead(planner, rule.text, i + 1, { entry: rule.entry, fault: rule.fault });
      read.frozen = planner.snapshot;
      if (i === 1 && release) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        release();
        await waitPlanner(planner, signal);
      }
      const fake = i === 0 && inject(problem, signal);
      const executor = remote ? (data, token) => remote('executor', data, token) : undefined;
      const turn = await runTurn(run, rule.text, { planner, signal, read, model: fake || executor });
      message = null;
      for (const event of sample.deliveries || []) {
        if (event.at === i + 1 && !deliverShipment(run.turns[event.round - 1], planner))
          violations.push({
            round: i + 1,
            why: '第 ' + event.round + ' 轮的物流查询没有返回，请检查本轮原话与延迟条件。',
          });
      }
      if (rule.deliver) {
        const pending = run.turns[rule.deliver - 1];
        if (
          !deliverShipment(pending, planner) ||
          pending.delivery.active ||
          pending.delivery.parcel?.status !== '在途'
        )
          violations.push({ round: i + 1, why: '迟到物流未正确归档' });
      }
      if (!release || i > 0) await waitPlanner(planner, signal);
      syncTrial(run, planner);
      const expected = expectedRule(sample, side, rule, i + 1);
      const issue = gradeEvidence(evidenceAt(run, i), expected, side);
      turn.check = {
        ...issue,
        rule: structuredClone(expected),
        pending: !samples.includes(sample) && !isReviewed(sample),
      };
      if (issue.why) violations.push(issue);
      if (turn.failed) errors++;
      if (fake && turn.failed) {
        const reason = problem === 'timeout' ? '模拟执行模型超时' : '工作流未提供的动作';
        if (turn.reply.includes(reason)) injected++;
        else violations.push({ round: turn.round, why: '故障类型不符 · ' + turn.reply });
      }
      const action = actionOf(turn);
      if (['order', 'amount'].includes(action)) {
        if (asked.has(action)) repeats++;
        asked.add(action);
      }
      if (customer) {
        const known = customer.state.disclosed;
        if (!known.order || !known.amount) {
          customer = customerMove(priorityCard, customer.state, turn.reply);
          if (customer.text) {
            const { order, amount } = customer.state.disclosed;
            rows.push(row(customer.text, order && amount ? 'accept' : 'ask'));
          } else {
            violations.push({ round: turn.round, why: customer.reason });
            break;
          }
        }
      }
    }
    if (release) {
      release();
      await waitPlanner(planner, signal);
      if (
        !planner.log.some(e => e.kind === 'superseded') ||
        planner.snapshot.strategy.focus === '过期金额 180' ||
        run.turns[0].memory.fields.amount?.value !== 180
      )
        violations.push({ round: 2, why: '旧规划隔离未通过' });
    }
    for (const e of planner.log.filter(e => e.kind === 'error')) {
      errors++;
      violations.push({ round: e.round || 1, why: e.message });
    }
    if (sample.variant === 'template') {
      const reply = run.turns[0].reply;
      if (dynamic !== reply.startsWith('新版')) violations.push({ round: 1, why: '回执没有使用对应版本' });
    }
    if (sample.responsive && actionOf(run.turns.at(-1)) !== 'accept')
      violations.push({ round: run.turns.length, why: '客户资料未收齐' });
    violations.sort((a, b) => a.round - b.round);
    syncTrial(run, planner);
    const pending = !samples.includes(sample) && !isReviewed(sample);
    return {
      run,
      violations,
      errors,
      injected,
      repeats,
      ms: performance.now() - start,
      pending,
      passed: !pending && !violations.length,
    };
  } finally {
    release?.();
    planner.stop();
    signal.removeEventListener('abort', stop);
  }
}
