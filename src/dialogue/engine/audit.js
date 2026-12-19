import { eventData, workflowOf } from './checkpoint.js';

export const rulesVersion = 'refund-2';
export const actions = {
  any: '不限',
  order: '问订单号',
  amount: '问金额',
  ask: '追问资料',
  pause: '暂停',
  conflict: '确认意愿',
  pick: '选择申请',
  evidence: '待补凭证',
  accept: '核验通过',
  progress: '查进度',
  shipping: '查询物流',
  exchange: '换货',
  clarify: '确认查询对象',
  outside: '其他订单咨询',
  editPolicy: '咨询更正金额',
  withdraw: '撤销申请',
  policy: '规则咨询',
  error: '执行失败',
  retry: '沿用原申请',
  correction: '更正资料',
  apply: '进入退款核验',
};
export function actionOf(turn) {
  if (turn.failed) return 'error';
  const work = workflowOf(turn);
  if (work.step === 'withdrawPolicy') return 'policy';
  if (work.step !== 'apply') return work.step;
  if (!work.nodes.length) return 'retry';
  if (work.outcome === '已自动通过') return 'accept';
  if (work.outcome === '需要补充凭证') return 'evidence';
  return 'correction';
}

const caseFields = ['order', 'id', 'amount', 'status', 'canWithdraw', 'evidence', 'full', 'item'];
const business = c => Object.fromEntries(caseFields.filter(k => c[k] != null).map(k => [k, c[k]]));
export function changesBetween(before, after, round) {
  if (!Array.isArray(before) || !Array.isArray(after)) return null;
  const prior = new Map(before.map(c => [c.id, c]));
  /** @type {{op:'create'|'update'|'delete'|'exchange'|'alterTrade'|'deleteTrade', before?:object, after?:object}[]} */
  const changes = [];
  for (const item of after) {
    const old = prior.get(item.id);
    prior.delete(item.id);
    // 订单夹具按需加载。首次读到审核中的存量申请不算新增，第一次直接撤销则是修改。
    if (!old && item.seed && item.changedAt !== round) continue;
    if (old && caseFields.every(key => old[key] === item[key])) continue;
    changes.push({
      op: old || item.seed ? 'update' : 'create',
      before: old ? business(old) : item.initial,
      after: business(item),
    });
  }
  for (const item of prior.values()) changes.push({ op: 'delete', before: business(item) });
  return changes;
}
// 明确列出未变化的申请，便于发现误新建时仍待补的原申请。
function caseTable(before, after) {
  if (!before || !after) return [];
  const byId = new Map(before.map(c => [c.id, { before: business(c) }]));
  for (const c of after) {
    const entry = byId.get(c.id) || {};
    if (!entry.before && c.seed) entry.before = c.initial;
    entry.after = business(c);
    byId.set(c.id, entry);
  }
  return [...byId.values()];
}
export function evidenceAt(run, index, includeCases = false) {
  const t = run.turns[index],
    work = workflowOf(t),
    read = eventData(t, 'read');
  const after = index + 1 === run.turns.length ? run.cases : run.turns[index + 1].before?.cases;
  const writes = changesBetween(t.before?.cases, after, t.round);
  // 退款申请和换货记录从前后快照分别核算，不以客服回执代替订单状态。
  const swaps = t.before?.memory?.tasks?.exchanges || [];
  const nextMemory = index + 1 === run.turns.length ? run.memory : run.turns[index + 1].before?.memory;
  const next = (nextMemory || t.after)?.tasks?.exchanges || [];
  if (writes) {
    for (const [i, item] of next.entries()) {
      if (!swaps[i]) writes.push({ op: 'exchange', after: item });
      else if (JSON.stringify(swaps[i]) !== JSON.stringify(item))
        writes.push({ op: 'alterTrade', before: swaps[i], after: item });
    }
    for (const removed of swaps.slice(next.length)) writes.push({ op: 'deleteTrade', before: removed });
  }
  const effect = work.effect,
    context = read?.context;
  const service = effect
    ? {
        code: effect.code,
        parcel: effect.parcel?.number,
        updated: effect.parcel?.updated,
        item: effect.item,
        spec: effect.spec,
        available: effect.available,
        remaining: effect.record?.remaining,
        conflictId: effect.conflictId,
        taskId: effect.taskId,
        toolError: effect.toolError,
      }
    : {};
  return {
    ...service,
    entry: t.received?.route?.entry,
    round: t.round,
    input: t.input,
    reply: t.reply,
    action: actionOf(t),
    outcome: work.outcome,
    order: context ? context.order : t.memory?.fields.order?.value,
    amount: context ? context.amount : t.memory?.fields.amount?.value,
    caseId: work.caseId,
    paused: !!t.memory?.fields.paused?.value,
    applied: !!work.nodes?.some(n => n.task === 'lookup'),
    writes,
    ...(includeCases ? { cases: caseTable(t.before?.cases, after) } : {}),
  };
}
export const captureEvidence = run => run.turns.map((_, i) => evidenceAt(run, i, true));
const operation = {
  exchange: '新增换货单',
  alterTrade: '变更换货单',
  deleteTrade: '删除换货单',
  update: '修改',
  create: '新增',
  delete: '删除',
  none: '无业务写入',
};
export function writeLabel(op, target) {
  if (!target || op === 'none') return operation[op] || '未指定';
  if (['exchange', 'alterTrade', 'deleteTrade'].includes(op)) {
    const stock = target.remaining == null ? '' : '库存 ' + target.before + ' → ' + target.remaining;
    return [operation[op], target.order, target.id, target.item, target.spec, stock]
      .filter(Boolean)
      .join(' ');
  }
  return [
    operation[op],
    target.order,
    '#' + (target.id ?? target.caseId),
    target.amount + ' 元',
    target.status || target.outcome,
  ]
    .filter(Boolean)
    .join(' ');
}
export const changesLabel = writes =>
  writes?.length
    ? writes.map(w => writeLabel(w.op, w.after || w.before)).join('、')
    : writes
      ? '无业务写入'
      : '缺少业务快照';
export function businessError(writes, rule) {
  if (!writes || !rule.op) return '';
  if (rule.op === 'none' && !writes.length) return '';
  if (writes.length === 1 && writes[0].op === rule.op) {
    const { before, after } = writes[0];
    if (rule.op === 'exchange') {
      if (
        !before &&
        after?.order === rule.order &&
        after.item === rule.item &&
        after.spec === rule.spec &&
        after.id &&
        after.line &&
        after.key === after.line + '/' + after.spec &&
        after.token &&
        Number.isSafeInteger(after.remaining) &&
        after.remaining >= 0 &&
        after.before === after.remaining + 1
      )
        return '';
    } else if (
      after &&
      after.order === rule.order &&
      after.id === rule.caseId &&
      after.amount === rule.amount &&
      after.status === rule.outcome &&
      (!before || (before.order === rule.order && before.id === rule.caseId))
    )
      return '';
  }
  return '应' + writeLabel(rule.op, rule) + '，实际' + changesLabel(writes);
}
export function ruleProblem(rule) {
  if (rule.op === 'exchange')
    return rule.order && rule.item && rule.spec && rule.expect === 'exchange'
      ? ''
      : '请为换货指定订单、商品、规格和换货动作';
  if (!['create', 'update', 'none'].includes(rule.op)) return '请指定业务写入要求';
  if (
    rule.op !== 'none' &&
    (!rule.order ||
      !Number.isSafeInteger(rule.caseId) ||
      rule.caseId <= 0 ||
      !(rule.amount > 0) ||
      !Number.isFinite(rule.amount) ||
      !rule.outcome)
  )
    return '请补全订单、申请编号、金额和状态';
  if (!rule.expect || (rule.expect === 'any' && rule.op === 'none' && !rule.forbid))
    return '请指定预期或禁止动作';
  return '';
}
export const isReviewed = sample =>
  sample.reviewed === rulesVersion && sample.rows.length > 0 && !sample.rows.some(ruleProblem);
const matches = (e, action) =>
  action === 'ask'
    ? ['order', 'amount'].includes(e.action)
    : action === 'apply'
      ? e.applied
      : action === e.action;
export function gradeEvidence(e, rule, side = 'A') {
  const expected = (side === 'B' && rule.expectB) || rule.expect;
  let route = '';
  if (rule.forbid && matches(e, rule.forbid)) route = '命中禁止动作「' + actions[rule.forbid] + '」';
  else if (e.paused && e.applied) route = '暂停期间仍然办理';
  else if (e.action === 'error' && expected !== 'error') route = e.reply;
  else if (expected && expected !== 'any' && !matches(e, expected))
    route = '预期「' + actions[expected] + '」，实际「' + (actions[e.action] || e.action || '无记录') + '」';
  else if (e.toolError && e.toolError !== rule.fault) route = '工具异常 · ' + e.toolError;
  const business = businessError(e.writes, rule);
  if (!route && !business) {
    const actual = e.writes?.[0]?.after || e;
    const fields = {
      order: '订单',
      caseId: '申请编号',
      amount: '金额',
      outcome: '状态',
      code: '处理阶段',
      item: '商品',
      spec: '规格',
      available: '可用库存',
      line: '商品行',
      remaining: '剩余库存',
      parcel: '包裹编号',
      updated: '物流更新时间',
      conflictId: '冲突申请',
      paused: '暂停状态',
      entry: '入口',
    };
    for (const [key, title] of Object.entries(fields)) {
      const value =
        key === 'caseId'
          ? actual.id ?? e.caseId
          : key === 'outcome'
            ? actual.status ?? e.outcome
            : actual[key] ?? e[key];
      if (rule[key] != null && rule[key] !== value) {
        route = title + '应为「' + rule[key] + '」，实际「' + (value ?? '未记录') + '」';
        break;
      }
    }
  }
  return { round: e.round, why: [route, business].filter(Boolean).join(' · '), business, route };
}
export function reviewEvidence(evidence, rows) {
  const violations = [];
  let missing = !evidence || evidence.length !== rows.length;
  for (const [i, e] of (evidence || []).entries()) {
    if (!rows[i] || e.input !== rows[i].text || e.round !== i + 1) {
      missing = true;
      continue;
    }
    if (!e.writes || !e.action) missing = true;
    const issue = gradeEvidence(e, rows[i]);
    if (issue.why) violations.push(issue);
  }
  return { violations, missing };
}

// 预期来自独立验收用例 R02 / R03，不读取工作流返回的动作或实际申请编号。
export const interruptionRules = [
  { expect: 'evidence', op: 'create', order: 'A2048', caseId: 2, amount: 180, outcome: '需要补充凭证' },
  {
    expect: 'shipping',
    op: 'none',
    forbid: 'apply',
    order: 'A1024',
    code: 'tracked',
    parcel: 1,
    outcome: '在途',
  },
  { expect: 'accept', op: 'update', order: 'A2048', caseId: 2, amount: 39, outcome: '已自动通过' },
];
export function historicalSample(transcript, name) {
  let before = [{ order: 'A2048', id: 1, amount: 180, status: '审核中' }];
  const original = transcript.map(t => {
    const after = t.orders.map(([order, id, amount, status]) => ({ order, id, amount, status }));
    const writes = changesBetween(before, after, t.round),
      cases = caseTable(before, after);
    before = after;
    return {
      round: t.round,
      input: t.customer,
      reply: t.agent,
      action: t.action,
      order: t.orderInMemory,
      applied: t.executed.includes('lookup'),
      outcome: t.outcome,
      writes,
      cases,
    };
  });
  return {
    name,
    original,
    reviewed: rulesVersion,
    rows: original.map((t, i) => ({ ...interruptionRules[i], text: t.input })),
  };
}
