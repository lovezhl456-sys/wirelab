import { captureScope } from '../history/archive.js';

// 节点实验台的真实调用也可从子流程回看。独立标记让它们不进入退款列表和统计。
export function observeLab(io, workspace, basePath, store, changed) {
  const record = {
    id: crypto.randomUUID(),
    kind: 'node-test',
    workspace,
    basePath,
    started: Date.now(),
    state: 'partial',
    scopes: {},
    timeline: [],
    pending: {},
    events: [],
    outcome: '节点试运行',
  };
  const byFrame = new WeakMap(),
    key = scope => JSON.stringify(scope.map(n => n.id));
  let called = false;
  const touch = () => {
    if (called) {
      store.save(record);
      changed();
    }
  };
  io.enterGraph = (graph, scope) => {
    record.scopes[key(scope)] ??= captureScope(graph, io.mobile);
    touch();
  };
  io.begin = (n, scope, input, frame) => {
    if (n.type === 'subflow') called = true;
    const s = {
      scope: key(scope),
      node: n.id,
      visit: frame.visit,
      call: scope.at(-1)?.visit,
      kind: 'node',
      begin: Date.now() - record.started,
      status: '执行中',
      input: structuredClone(input),
      sent: [],
    };
    byFrame.set(frame, s);
    record.pending[frame.visit] = s;
    touch();
  };
  const finish = (frame, status, why, output, port, ports) => {
    const s = byFrame.get(frame);
    if (!s) return;
    Object.assign(s, { status, why, port, ports, end: Date.now() - record.started });
    if (output !== undefined) s.output = structuredClone(output);
    delete record.pending[frame.visit];
    record.timeline.push(s);
    touch();
  };
  io.end = (n, scope, result, frame) =>
    finish(frame, '已完成', result.reason || result.summary, result.data, result.port, result.ports);
  io.failed = (frame, error) => finish(frame, '执行失败', error.message);
  io.partial = (frame, status) => {
    byFrame.get(frame).kind = 'arrival';
    finish(frame, '等待汇合', status);
  };
  io.merged = (frame, input) => {
    byFrame.get(frame).input = structuredClone(input);
  };
  io.iteration = (frame, round, total, input, output) => {
    const parent = byFrame.get(frame),
      time = Date.now() - record.started;
    record.timeline.push({
      scope: parent.scope,
      call: parent.call,
      node: parent.node,
      kind: 'round',
      round,
      begin: time,
      end: time,
      input: structuredClone(input),
      output: structuredClone(output),
      status: '已完成',
      why: '完成第 ' + round + ' / ' + total + ' 轮',
      sent: [],
    });
    touch();
  };
  const choose = io.choose;
  io.choose = (n, status, choices, scope, frame) => {
    const pending = byFrame.get(frame);
    if (pending) {
      pending.status = '等待人工';
      pending.why = status;
      touch();
    }
    return choose(n, status, choices, scope, frame);
  };
  const edge = io.edge;
  io.edge = (e, scope, frame) => {
    edge(e, scope, frame);
    byFrame.get(frame)?.sent.push(e.id);
    const section = record.scopes[key(scope)];
    if (!section.used.includes(e.id)) {
      section.used.push(e.id);
      record.events.push([key(scope), e.id]);
    }
    touch();
  };
  return {
    record,
    finish(state) {
      record.state = state;
      record.ended = Date.now();
      if (called) store.save(record, true);
      changed();
    },
  };
}
