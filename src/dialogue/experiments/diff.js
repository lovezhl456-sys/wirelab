import { captureScope } from '../../history/archive.js';
import { alignRuns, fieldRows } from '../../history/comparison.js';
import { eventData, workflowOf, graphOf } from '../engine/checkpoint.js';
import { changesLabel, evidenceAt } from '../engine/audit.js';
import { stepLabels } from '../engine/planner.js';
import { serviceFields } from '../scenarios/routes.js';

const ROOT = '[]';
const values = memory =>
  Object.fromEntries(
    Object.entries({ ...memory?.fields, ...serviceFields(memory?.tasks) }).map(([key, f]) => [key, f.value])
  );
export const changed = (a, b) => fieldRows(a, b).filter(r => r.changed);

export function recordedSteps(run, turn) {
  const scopes = {},
    timeline = [];
  if (!turn) return { timeline, scopes };
  const read = eventData(turn, 'read'),
    work = workflowOf(turn),
    reply = eventData(turn, 'reply');
  const graph = work.graph || graphOf(run, turn.round);
  const step = work.step;
  const add = (kind, name, input, output, why) =>
    timeline.push({ kind, name, node: '@' + kind, scope: ROOT, input, output, why, sent: [] });
  add(
    'input',
    '客户原话',
    {},
    { input: turn.input },
    turn.intervention ? '手动干预 · 执行前' : '收到客户消息'
  );
  add(
    'read',
    '读取记忆',
    read?.context || values(turn.memory),
    {
      scene: read?.route?.kind,
      priority: read?.strategy?.askPriority,
      focus: read?.strategy?.focus,
      guidance: read?.strategy?.guidance,
      step,
    },
    read?.step || '读取记录缺失'
  );
  for (const record of work.nodes || []) {
    if (!record.id) continue;
    const scope = JSON.stringify(record.scope);
    const g = record.scope.reduce((parent, id) => parent?.nodes.find(n => n.id === id)?.child, graph);
    if (!g) continue;
    const group = (scopes[scope] ??= captureScope(g));
    group.used.push(...record.sent);
    const shared = { scope, node: record.id, name: record.name };
    for (const iteration of record.iterations || []) {
      timeline.push({
        ...shared,
        kind: 'loop',
        round: iteration.index,
        name: record.name + ' · 第 ' + iteration.index + ' 项',
        input: iteration.input,
        output: iteration.output,
        why: '循环 ' + iteration.index + ' / ' + iteration.total,
        sent: [],
      });
    }
    timeline.push({
      ...shared,
      kind: 'node',
      input: record.input,
      output: record.output,
      why: record.reason,
      task: record.task,
      port: record.port,
      sent: record.sent,
      failed: record.failed,
    });
  }
  const writes = evidenceAt(run, run.turns.indexOf(turn)).writes;
  const ledger = side =>
    Object.fromEntries(
      (writes || []).map(w => {
        const target = w[side] || w.after || w.before;
        if (target.line)
          return [
            target.order + ' ' + target.id,
            w[side] ? target.item + ' · ' + target.spec + ' · 余 ' + target.remaining + ' 件' : '无换货单',
          ];
        return [
          target.order + ' #' + target.id,
          w[side] ? target.amount + ' 元 · ' + target.status : '无此申请',
        ];
      })
    );
  add('business', '业务写入', ledger('before'), ledger('after'), changesLabel(writes));
  add(
    'reply',
    '执行回复',
    { action: reply?.action, outcome: work.outcome },
    { reply: turn.reply },
    turn.failed ? '执行失败' : work.options?.find(o => o.id === reply?.action)?.label || stepLabels[step]
  );
  if (turn.delivery)
    add(
      'delivery',
      '原查询返回',
      { order: turn.delivery.order },
      { status: turn.delivery.status, updated: turn.delivery.parcel?.updated },
      turn.delivery.reply
    );
  if (turn.after)
    add('after', '反馈后记忆', values(turn.memory), values(turn.after), turn.after.strategy?.focus);
  return { timeline, scopes };
}

function classify(frame, left, right) {
  const { a, b } = frame;
  if (!a || !b) return {};
  const decision =
    frame.split ||
    a.port !== b.port ||
    !!a.failed !== !!b.failed ||
    (a.kind === 'read' && a.output.step !== b.output.step) ||
    (a.kind === 'business' && a.why !== b.why) ||
    (a.kind === 'reply' &&
      (a.input.action !== b.input.action ||
        a.input.outcome !== b.input.outcome ||
        !!left.failed !== !!right.failed));
  const field = changed(a.input, b.input).length > 0 || changed(a.output, b.output).length > 0;
  const wording =
    (a.kind === 'reply' && a.output.reply !== b.output.reply) ||
    (a.kind === 'node' &&
      ['text', 'replyText'].some(
        k =>
          a.output?.[k] !== b.output?.[k] &&
          (a.input?.[k] !== a.output?.[k] || b.input?.[k] !== b.output?.[k])
      ));
  return { decision, field, wording };
}

function phaseOf(t) {
  const { step, effect } = workflowOf(t);
  if (effect) {
    if (['order', 'item', 'spec'].includes(effect.code)) return 'collect';
    if (['choose', 'clarify', 'conflict'].includes(effect.code)) return 'identify';
    if (effect.code === 'created') return 'write';
    if (effect.code === 'offer') return 'confirm';
    if (effect.kind === 'shipping') return 'lookup';
    return 'reply';
  }
  if (['order', 'amount'].includes(step)) return 'collect';
  if (['pick', 'conflict'].includes(step)) return 'identify';
  if (step === 'progress' || step === 'shipping') return 'lookup';
  if (step === 'withdraw' || (step === 'apply' && workflowOf(t).nodes.length)) return 'write';
  return 'reply';
}
function timeline(run, from, byTask) {
  const turns = run.turns.filter(t => t.round >= from);
  const known = new Map();
  for (const t of turns) {
    const r = t.received?.route;
    if (r?.order) known.set(r.taskId, r.order);
  }
  return {
    scopes: {},
    timeline: turns.map(t => {
      const route = t.received?.route,
        work = workflowOf(t);
      const kind = route?.kind || (work.step === 'shipping' ? 'shipping' : 'refund');
      const order = route?.order || known.get(route?.taskId) || t.memory?.fields?.order?.value || '';
      const phase = phaseOf(t);
      const key = byTask ? [kind, order, phase].join('/') : String(t.round);
      return { t, key, phase, kind, order };
    }),
  };
}

// 两种视图都保留原始轮号。按任务时，同订单、同场景、同阶段的第 N 次出现才互相配对。
export function alignDialogue(a, b, from = 1, byTask = false) {
  return alignRuns(timeline(a, from, byTask), timeline(b, from, byTask), s => s.key).map(({ a, b }) => {
    const left = a?.t,
      right = b?.t,
      meta = a || b;
    return {
      left,
      right,
      round: (left || right).round,
      phase: meta.phase,
      kind: meta.kind,
      order: meta.order,
    };
  });
}
export function businessState(run) {
  const tasks = run.memory.tasks || {},
    ledger = {};
  for (const c of run.cases || [])
    ledger[c.order + ' #' + c.id] = [c.item, c.amount + ' 元', c.status].filter(Boolean).join(' · ');
  if (run.memory.fields.paused?.value) ledger['退款办理'] = '已暂停';
  const ship = run.turns.findLast(t => t.received?.route?.kind === 'shipping');
  const shipping = ship?.delivery || tasks.shipping;
  if (shipping)
    ledger['物流 ' + (shipping.order || '待确认')] = [
      shipping.parcel?.tracking,
      shipping.status,
      shipping.parcel?.updated,
    ]
      .filter(Boolean)
      .join(' · ');
  if (tasks.exchange)
    ledger['换货进度'] = [
      tasks.exchange.order,
      tasks.exchange.item,
      tasks.exchange.spec,
      tasks.exchange.status,
    ]
      .filter(Boolean)
      .join(' · ');
  for (const x of tasks.exchanges || [])
    ledger[x.order + ' ' + x.id] = x.item + ' · ' + x.spec + ' · 余 ' + x.remaining + ' 件';
  return ledger;
}
function violationAt(frame) {
  for (const [turn, step, side] of [
    [frame.pair.left, frame.a, 'A'],
    [frame.pair.right, frame.b, 'B'],
  ]) {
    if (!turn || !step) continue;
    const check = turn.check;
    const why = check?.why || (!check && turn.failed ? turn.reply : '');
    if (why && step.kind === (check?.business ? 'business' : turn.failed ? 'reply' : 'read'))
      return side + ' · 第 ' + turn.round + ' 轮 · ' + why;
  }
}

export function compareTrials(a, b, from = 1, alignment = 'round') {
  const frames = [];
  for (const item of alignDialogue(a, b, from, alignment === 'task')) {
    const { left, right } = item;
    const A = recordedSteps(a, left),
      B = recordedSteps(b, right);
    const pair = { ...item, A, B };
    for (const f of alignRuns(A, B)) {
      frames.push({ ...f, ...classify(f, left, right), pair, name: (f.a || f.b).name });
    }
  }
  const first = Object.fromEntries(
    ['decision', 'field', 'wording'].map(k => [k, frames.findIndex(f => f[k])])
  );
  const incomplete = frames.some(f => !f.pair.left || !f.pair.right);
  const legacy = [a, b].some(run =>
    run.turns.some(t => t.round >= from && workflowOf(t).nodes?.some(n => !n.id))
  );
  const summary = legacy
    ? '旧记录缺少节点，无法完整比较'
    : first.decision >= 0
      ? '业务决定不同'
      : first.wording >= 0
        ? '路线相同，回执变化'
        : incomplete
          ? '后续轮次未对齐'
          : first.field >= 0
            ? '路线相同，字段变化'
            : '未发现差异';
  const finalA = businessState(a),
    finalB = businessState(b);
  const violation = frames.findIndex(f => violationAt(f));
  const route = frames.findIndex(({ a, b, split }) => {
    if ((a || b).kind === 'read') return !a || !b || a.output.step !== b.output.step;
    return a && b && a.kind === 'node' && (split || a.port !== b.port);
  });
  const markers = {
    route,
    violation,
    why: violation >= 0 ? violationAt(frames[violation]) : '',
    finalA,
    finalB,
    checked: [a, b].every(r => r.turns.length && r.turns.every(t => t.check && !t.check.pending)),
    finalChanged: changed(finalA, finalB).length > 0,
  };
  return { frames, first, summary, markers };
}
