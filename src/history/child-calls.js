// 父节点的执行帧决定此次调用的状态；整笔退款的最终状态可能与该子流程不同。
export function childCalls(run, live = false) {
  const calls = [],
    seen = new Set(),
    oldVisits = new Map(),
    prefix = run.basePath || [];
  const children = new Map(
    Object.entries(run.scopes).map(([scope, g]) => [
      scope,
      new Map(g.nodes.filter(n => n.type === 'subflow').map(n => [n.id, n])),
    ])
  );
  for (const s of [...(run.timeline || []), ...Object.values(run.pending || {})]) {
    const node = children.get(s.scope)?.get(s.node);
    if (!node || s.kind === 'round') continue;
    const local = [...JSON.parse(s.scope), s.node],
      scope = JSON.stringify(local);
    const pending = s.end == null;
    const status = !pending
      ? s.status
      : live
        ? s.status
        : run.state === 'stopped'
          ? '已停止'
          : run.state === 'error'
            ? '执行中断'
            : '未完成';
    const call = {
      scope,
      path: JSON.stringify([...prefix, ...local]),
      visit: s.visit,
      version: node.releaseVersion,
      status,
      begin: s.begin,
      end: s.end,
    };
    if (s.visit == null && oldVisits.has(scope)) {
      const group = oldVisits.get(scope);
      group.combined = (group.combined || 1) + 1;
      group.status = '旧记录 · ' + group.combined + ' 次调用合并展示';
      group.begin = Math.min(group.begin, s.begin);
      group.end = undefined;
    } else {
      calls.push(call);
      if (s.visit == null) oldVisits.set(scope, call);
    }
    seen.add(scope);
  }
  for (const scope of Object.keys(run.scopes)) {
    if (scope === '[]' || seen.has(scope)) continue;
    calls.push({ scope, path: JSON.stringify([...prefix, ...JSON.parse(scope)]), status: '已记录内部链路' });
  }
  return calls;
}
export function callSteps(run, call) {
  return [...(run.timeline || []), ...Object.values(run.pending || {})]
    .filter(s => s.scope === call.scope && (call.visit == null || s.call === call.visit))
    .sort((a, b) => (a.begin ?? 0) - (b.begin ?? 0));
}
