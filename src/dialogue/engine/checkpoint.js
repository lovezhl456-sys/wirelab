// 记忆与申请由规划器以不可变方式更新。只保留边界值，不把整段对话逐轮嵌套。
export function checkpoint(planner) {
  return {
    memory: planner.snapshot,
    cases: planner.cases,
    execution: planner.execution,
    topic: planner.topic,
    cursor: planner.sequence,
  };
}

export function recordRead(planner, input, round, options) {
  const before = checkpoint(planner);
  const observation = planner.observeCustomer(input, round, options);
  const { cases, current, ...received } = observation;
  return { before, observation, received: { ...received, currentId: current?.id, cursor: planner.sequence } };
}

export function sealTurn(turn, planner) {
  turn.after = planner.snapshot;
  turn.endCursor = planner.sequence;
}

export const eventData = (turn, id) => turn?.events.find(e => e.id === id)?.data;
export const workflowOf = turn => eventData(turn, 'workflow') || eventData(turn, 'error') || {};
export const graphOf = (run, round) => run.flows.findLast(f => f.round <= round)?.graph;
export const canFork = t =>
  !!(t?.before?.memory && Array.isArray(t.before.cases) && t.received && eventData(t, 'read') && t.memory);

// 晚到结果属于原消息，但产生时间可能在派生点之后。回放和另试都按当时的事件序号截断。
export function turnsThrough(turns, round, cursor) {
  return turns
    .filter(t => t.round <= round)
    .map(t => {
      if (!t.delivery || t.delivery.cursor <= cursor) return t;
      const { delivery, events, ...original } = t;
      return { ...original, events: events.filter(e => e.id !== 'delivery') };
    });
}
