import { ConversationPlanner } from '../engine/planner.js';
import { runDialogue } from '../engine/execution.js';
import { task, validateDialogueGraph } from '../../workflow/refund/binding.js';
import { recordRead, sealTurn, graphOf, canFork, turnsThrough } from '../engine/checkpoint.js';
import { identifyTask } from '../scenarios/routes.js';

export function captureRun(state, binding, name) {
  return structuredClone({
    ...state,
    name,
    flows: [{ round: 1, graph: binding.graph, bound: !!binding.id, source: binding.id || '内置示例' }],
  });
}

export function trialGraph(original, edit) {
  const graph = structuredClone(edit.graph || original);
  validateDialogueGraph(graph);
  if (edit.limit !== undefined) {
    if (edit.limit === '' || !Number.isFinite(+edit.limit) || +edit.limit < 0)
      throw Error('请填写有效的核验阈值。');
    task(graph, 'risk').config.limit = +edit.limit;
  }
  if (edit.pattern != null) {
    const format = task(graph, 'receipt').child.nodes.find(n => n.id === 'format' && n.type === 'template');
    if (!format || !edit.pattern.trim()) throw Error('请检查回执模板。');
    format.config.pattern = edit.pattern;
  }
  return graph;
}

function intervene(planner, observation, edit, round) {
  const memory = planner.snapshot,
    fields = { ...memory.fields },
    delta = [];
  function change(key, value) {
    const before = fields[key]?.value;
    if (before === value) return;
    delta.push({ key, before, after: value });
    if (value === undefined) delete fields[key];
    else fields[key] = { value, round, manual: true };
  }
  if (edit.order != null) {
    const order = edit.order.trim().toUpperCase();
    if (!/^[A-Z]{0,4}\d{3,}$/.test(order)) throw Error('请填写有效的订单号。');
    if (order !== fields.order?.value) {
      change('order', order);
      for (const key of ['caseId', 'receipt', 'amount', 'full', 'evidence', 'item']) change(key);
      observation.current = undefined;
      observation.facts = { order };
    }
  }
  if (edit.amount != null) {
    if (!/^\d+(?:\.\d{1,2})?$/.test(String(edit.amount)) || !(+edit.amount > 0))
      throw Error('请输入大于零、最多两位小数的金额。');
    change('amount', Number(edit.amount));
    change('full', false);
    observation.facts.amount = Number(edit.amount);
  }
  if (edit.evidence != null) change('evidence', edit.evidence || undefined);
  let strategy = memory.strategy;
  const strategyChanges = {};
  for (const [key, value] of [
    ['askPriority', edit.priority],
    ['focus', edit.focus],
    ['guidance', edit.guidance],
  ]) {
    if (value == null || value === strategy?.[key]) continue;
    if (!value.trim()) throw Error('策略字段不能为空。');
    delta.push({ key, before: strategy?.[key], after: value.trim() });
    strategyChanges[key] = value.trim();
  }
  if (Object.keys(strategyChanges).length) {
    strategy = {
      ...strategy,
      ...strategyChanges,
      round,
      source: 'manual',
      revision: (strategy?.revision || 0) + 1,
    };
  }
  if (!delta.length) throw Error('请先调整记忆或策略字段。');
  const version = memory.version + 1;
  let tasks = memory.tasks;
  if (observation.route && !observation.query && delta.some(d => d.key === 'order')) {
    const route = identifyTask(
      { ...observation.route, order: fields.order.value },
      fields,
      tasks,
      round,
      true
    );
    observation.route = route;
    tasks = { ...tasks, request: route.request, refund: { id: route.taskId, order: route.order } };
  }
  planner.memory = { ...memory, version, fields, strategy, tasks };
  planner.record({ kind: 'intervention', reason: '手动干预', round, version, delta });
  return delta;
}

export function startTrial({ graph, bound = false, name, fixedPriority }) {
  const planner = new ConversationPlanner({ fixedPriority });
  planner.start();
  return { name, turns: [], flows: [{ round: 1, graph, bound }], ...stateOf(planner) };
}

function stateOf(p) {
  return { memory: p.snapshot, cases: p.cases, planLog: p.log, execution: p.execution, topic: p.topic };
}

export function openPlanner(run, fixedPriority) {
  return new ConversationPlanner({ ...run, log: run.planLog, history: () => run.turns, fixedPriority });
}

const running = new WeakMap();
/**
 * @typedef {object} TrialOptions
 * @property {ReturnType<typeof openPlanner>} [planner]
 * @property {ReturnType<typeof recordRead> & {frozen?:object}} [read]
 * @property {AbortSignal} [signal]
 * @property {(payload:object, signal:AbortSignal)=>Promise<object>} [model]
 * @property {object[]} [intervention]
 * @property {boolean} [forceReceipt]
 * @property {(event:object)=>void} [onStage]
 * @property {boolean} [fast]
 * @property {string} [entry]
 * @property {string} [fault]
 */

/** @param {TrialOptions} [options] */
export function runTurn(run, input, options = {}) {
  const previous = running.get(run);
  if (previous)
    return previous.input === input ? previous.job : Promise.reject(Error('上一轮尚未结束，请稍后再试。'));
  const job = executeTurn(run, input, options).finally(() => running.delete(run));
  running.set(run, { input, job });
  return job;
}

/** @param {TrialOptions} [options] */
async function executeTurn(run, input, options = {}) {
  const {
    planner = openPlanner(run),
    read,
    signal = new AbortController().signal,
    model,
    intervention,
    forceReceipt = false,
    onStage,
    fast = true,
    entry,
    fault,
  } = options;
  signal.throwIfAborted();
  const round = (run.turns.at(-1)?.round ?? 0) + 1;
  const { before, observation, received } = read || recordRead(planner, input, round, { entry, fault });
  const memory = read?.frozen ?? planner.snapshot,
    flow = run.flows.findLast(f => f.round <= round);
  const result = await runDialogue({
    input,
    memory,
    observation,
    round,
    signal,
    model,
    graph: flow.graph,
    bound: forceReceipt || flow.bound,
    current: () => planner.snapshot,
    refundOrders: run.refundOrders,
    onStage,
    fast,
    onWorkflow: feedback => planner.observeExecution(feedback, round),
  });
  signal.throwIfAborted();
  const turn = { ...result.turn, before, received, intervention, mode: model ? 'model' : 'local' };
  run.turns.push(turn);
  planner.observeExecution(result.feedback, round);
  syncTrial(run, planner);
  return turn;
}

export function syncTrial(run, planner) {
  Object.assign(run, stateOf(planner));
  if (run.turns.length) sealTurn(run.turns.at(-1), planner);
}

export async function branchTrial(source, round, edit, signal) {
  const turn = source.turns.find(t => t.round === round);
  if (!canFork(turn)) throw Error('缺少当轮执行前的完整快照，只能回看。');
  const input = edit.kind === 'input' ? edit.input.trim() : turn.input;
  if (!input || input.length > 600) throw Error('客户原话需为 1 至 600 个字。');
  const fromInput = edit.kind === 'input';
  if (!fromInput && turn.received.route && turn.received.route.kind !== 'refund')
    throw Error('物流和换货从客户原话另试，请重新选择订单、包裹或规格。');
  const cursor = fromInput ? turn.before.cursor : turn.received.cursor;
  const run = structuredClone({
    refundOrders: source.refundOrders,
    name: edit.name || '第 ' + round + ' 轮分支',
    originRound: round,
    edit: edit.kind,
    turns: turnsThrough(source.turns, round - 1, cursor),
    flows: source.flows.filter(f => f.round <= round),
    planLog: source.planLog.filter(e => e.id <= cursor && e.round <= (fromInput ? round - 1 : round)),
    ...turn.before,
    memory: fromInput ? turn.before.memory : turn.memory,
  });
  if (edit.kind === 'flow') {
    const graph = trialGraph(graphOf(source, round), edit);
    const current = run.flows.at(-1);
    run.flows = run.flows.filter(f => f.round < round);
    run.flows.push({ round, graph, bound: current.bound, source: edit.source || '流程试验' });
  }
  const planner = openPlanner(run);
  planner.sequence = cursor;
  let read, intervention;
  if (!fromInput) {
    const received = structuredClone(turn.received);
    const observation = {
      ...structuredClone(received),
      cases: planner.cases,
      current: planner.cases.find(c => c.id === received.currentId),
    };
    intervention = structuredClone(turn.intervention);
    if (edit.kind === 'memory') {
      const changes = intervene(planner, observation, edit, round);
      intervention = [...(intervention || []), ...changes];
      Object.assign(received, {
        route: observation.route,
        currentId: observation.current?.id,
        facts: structuredClone(observation.facts),
        cursor: planner.sequence,
      });
    }
    read = { before: structuredClone(turn.before), received, observation };
  }
  await runTurn(run, input, { planner, read, intervention, signal });
  return run;
}
