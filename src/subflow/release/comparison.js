import { alignRuns, fieldRows, visitKey } from '../../history/comparison.js';
import { portName } from '../../history/archive.js';
import { types } from '../../workflow/graph.js';
import { previewSample } from './preview.js';
import { releaseSamples, refundSamples } from '../../workflow/refund/flow.js';

const name = n => n.label || types[n.type]?.title || n.id;
const scopeId = scope => JSON.stringify(scope.map(n => n.id));

// 比较只收集本次沙盒的真实提交、迭代与发送事件，不接入历史数据库。
function sampleTrace() {
  const run = { timeline: [], scopes: {} },
    visits = new Map();
  const snapshot = data => structuredClone(data);
  return {
    run,
    begin(n, scope, input, frame, delivery) {
      const parent = visits.get(scope.at(-1)?.visit)?.lineage || [];
      const lineage = n.type === 'join' || !delivery ? [...parent, [n.id]] : delivery.lineage;
      visits.set(frame.visit, {
        scope: scopeId(scope),
        node: n.id,
        names: [...scope, n].map(name),
        kind: 'node',
        lineage,
        input: snapshot(input),
        sent: [],
        routes: [],
      });
    },
    hooks: {
      enterGraph(graph, scope) {
        run.scopes[scopeId(scope)] = graph;
      },
      merged(frame, data) {
        visits.get(frame.visit).input = snapshot(data);
      },
      iteration(frame, round, total, input, output) {
        run.timeline.push({
          ...visits.get(frame.visit),
          kind: 'round',
          round,
          input: snapshot(input),
          output: snapshot(output),
          sent: [],
          routes: [],
        });
      },
      end(n, scope, result, frame) {
        const step = visits.get(frame.visit);
        Object.assign(step, {
          output: snapshot(result.data),
          port: result.port,
          ports: result.ports,
          why: result.reason || result.summary,
        });
        run.timeline.push(step);
      },
      edge(e, scope, frame, delivery) {
        const step = visits.get(frame.visit),
          graph = run.scopes[step.scope];
        delivery.lineage = [...step.lineage, [e.fromPort || 'out', e.to]];
        step.sent.push(e.id);
        step.routes.push(
          portName(
            graph.nodes.find(n => n.id === e.from),
            e.fromPort || 'out'
          ) +
            ' → ' +
            name(graph.nodes.find(n => n.id === e.to))
        );
      },
      failed(frame, error) {
        const step = visits.get(frame.visit);
        step.error = error.message;
        run.timeline.push(step);
      },
    },
  };
}
function exits(step) {
  return [...new Set(step.ports || [step.port])].sort().join('/');
}
export function firstTraceDifference(left, right) {
  if (!left.timeline.length || !right.timeline.length) return null;
  // 同一节点被多路令牌重复调用时，按实际来路配对，避免把并行完成顺序当成输出变化。
  const repeated = new Set();
  for (const run of [left, right]) {
    const seen = new Set();
    for (const step of run.timeline) {
      const key = visitKey(step);
      if (seen.has(key)) repeated.add(key);
      seen.add(key);
    }
  }
  const identify = step => {
    const key = visitKey(step);
    return repeated.has(key) ? JSON.stringify([key, step.lineage]) : key;
  };
  for (const { a, b, split } of alignRuns(left, right, identify)) {
    let reason = '';
    const fields =
      a?.output !== undefined && b?.output !== undefined
        ? fieldRows(a.output, b.output).filter(f => f.changed)
        : [];
    if (!a || !b) reason = '执行节点变化';
    else if (a.error !== b.error) reason = '执行结果变化';
    else if (split || exits(a) !== exits(b)) reason = '选路变化';
    else if (fields.length) reason = '节点输出变化';
    if (reason) {
      const step = a || b;
      return { names: step.names, round: step.round, reason, a, b, fields };
    }
  }
  return null;
}
async function runSide(tree, ids, text, mobile, invalid) {
  const trace = sampleTrace();
  try {
    if (invalid) throw Error(invalid);
    const result = await previewSample(tree, ids, text, mobile, trace);
    return { result, trace: trace.run };
  } catch (error) {
    return {
      result: {
        ok: false,
        reached: false,
        error: error.message,
        runError: error.message,
        reply: '',
        problems: [],
      },
      trace: trace.run,
    };
  }
}

export async function compareSamples(draft, baseline, ids, mobile, invalid) {
  const rows = [];
  for (const { id, label } of releaseSamples) {
    const text = refundSamples[id];
    const [a, b] = await Promise.all([
      baseline ? runSide(baseline, ids, text, mobile) : null,
      runSide(draft, ids, text, mobile, invalid),
    ]);
    const before = a?.result,
      after = b.result;
    const diff = a ? firstTraceDifference(a.trace, b.trace) : null;
    const changed = !!before?.reply && !!after.reply && before.reply !== after.reply;
    rows.push({ id, label, text, before, after, diff, changed });
  }
  return rows;
}
