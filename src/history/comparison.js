import { edgeKey, portName } from './archive.js';

export function toggleRunPick(picks, id) {
  const index = picks.indexOf(id);
  if (index >= 0) picks.splice(index, 1);
  else if (picks.length === 2) picks[1] = id;
  else picks.push(id);
}
function stepsOf(run) {
  if (run.timeline?.length || Object.keys(run.pending || {}).length)
    return [
      ...(run.timeline || []),
      ...Object.values(run.pending || {}).map(s => ({
        ...s,
        status: ['stopped', 'error'].includes(run.state) ? '已停止' : s.status,
      })),
    ];
  // 早期历史只有实际发出的连线。可以重放这些出口，输入输出一律标为未记录。
  const steps = [];
  const events = run.events?.length
    ? run.events
    : Object.entries(run.scopes).flatMap(([scope, g]) => g.used.map(id => [scope, id]));
  for (const [scope, id] of events) {
    const graph = run.scopes[scope],
      e = graph?.edges.find(edge => edge.id === id);
    if (!e) continue;
    let s = steps.at(-1);
    if (!s || s.scope !== scope || s.node !== e.from || s.port !== e.fromPort) {
      const n = graph.nodes.find(n => n.id === e.from),
        choice = graph.choices?.[e.from];
      s = {
        scope,
        node: e.from,
        kind: 'node',
        legacy: true,
        port: e.fromPort,
        status: '已记录出线',
        sent: [],
        why: choice?.reason || '已记录出口「' + portName(n, e.fromPort) + '」',
      };
      steps.push(s);
    }
    s.sent.push(id);
  }
  return steps;
}
export const visitKey = step => JSON.stringify([step.scope, step.node, step.kind, step.round || 0]);
function keyed(steps, identify) {
  const seen = new Map();
  return steps.map(step => {
    const base = identify(step),
      i = seen.get(base) || 0;
    seen.set(base, i + 1);
    return { key: base + '/' + i, step };
  });
}
function routing(run, step) {
  const edges = run.scopes[step.scope].edges.filter(e => e.from === step.node);
  const sent = new Set(step.sent);
  return {
    selected: new Set(
      edges.filter(e => (step.ports || [step.port]).includes(e.fromPort || 'out')).map(edgeKey)
    ),
    sent: new Set(edges.filter(e => sent.has(e.id)).map(edgeKey)),
  };
}
function splitHere(a, b, left, right) {
  if (!left?.port || !right?.port) return false;
  const x = routing(a, left),
    y = routing(b, right);
  if ((x.selected.size && !x.sent.size) || (y.selected.size && !y.sent.size)) return false;
  return [...x.sent].some(key => !y.selected.has(key)) || [...y.sent].some(key => !x.selected.has(key));
}
export function alignRuns(a, b, identify = visitKey) {
  const left = keyed(stepsOf(a), identify),
    right = b ? keyed(stepsOf(b), identify) : [],
    matched = new Set(left.map(x => x.key));
  const counterpart = new Map(right.map(x => [x.key, x.step])),
    before = new Map();
  let gap = [];
  for (const { key, step } of right) {
    if (!matched.has(key)) {
      gap.push(step);
      continue;
    }
    before.set(key, gap);
    gap = [];
  }
  const frames = [];
  function add(x, y) {
    const ref = x || y;
    frames.push({ a: x, b: y, node: ref.node, scope: ref.scope, split: splitHere(a, b, x, y) });
  }
  // 共享节点按 A 的提交顺序配对。另一侧独有的步骤插在重新汇合的位置之前。
  for (const { key, step } of left) {
    for (const s of before.get(key) || []) add(null, s);
    add(step, counterpart.get(key) || null);
  }
  for (const s of gap) add(null, s);
  return frames;
}
function leaves(data) {
  const found = new Map();
  function visit(value, path) {
    if (value !== null && typeof value === 'object' && Object.keys(value).length) {
      for (const [k, v] of Object.entries(value)) visit(v, [...path, Array.isArray(value) ? Number(k) : k]);
      return;
    }
    const label =
      path.map((k, i) => (typeof k === 'number' ? '[' + k + ']' : (i ? '.' : '') + k)).join('') || '值';
    found.set(JSON.stringify(path), { label, value: JSON.stringify(value) });
  }
  if (data !== undefined) visit(data, []);
  return found;
}
export function fieldRows(a, b) {
  const left = leaves(a),
    right = leaves(b);
  return [...new Set([...left.keys(), ...right.keys()])]
    .map(k => {
      const x = left.get(k),
        y = right.get(k);
      return {
        key: k,
        label: (x || y).label,
        a: x?.value,
        b: y?.value,
        changed: a !== undefined && b !== undefined && x?.value !== y?.value,
      };
    })
    .sort((x, y) => Number(y.changed) - Number(x.changed));
}
// 只比较能配对且两侧均已保存输出的步骤；另一侧尚未执行不能算字段被删除。
export function indexOutputs(frames) {
  const fields = new Map(),
    changes = new Map();
  let comparable = 0;
  frames.forEach(({ a, b }, i) => {
    if (a?.output === undefined || b?.output === undefined) return;
    comparable++;
    for (const row of fieldRows(a.output, b.output)) {
      fields.set(row.key, row.label);
      if (row.changed && !changes.has(row.key)) changes.set(row.key, i);
    }
  });
  return { fields, changes, comparable };
}
export function firstOutput(index, watched) {
  let position = -1;
  const labels = [];
  for (const [key, step] of index.changes) {
    if (watched.size && !watched.has(key)) continue;
    if (position < 0 || step < position) {
      position = step;
      labels.length = 0;
    }
    if (step === position) labels.push(index.fields.get(key));
  }
  return { position, labels };
}
