import { el as element } from '../../shared/dom.js';
import {
  display,
  roundLabel,
  appendRun,
  memoryTable,
  contextFields,
  queryContext,
  strategyCard,
  renderDelta,
} from './fields.js';

export function renderEvent(event, round, selectRound) {
  const item = element('details', null, 'lab-event');
  item.dataset.stage = event.id;
  const line = element('summary'),
    labels = element('span', null, 'lab-event-label');
  labels.append(element('strong', event.title), element('span', event.summary, 'lab-event-summary'));
  line.append(labels, element('span', '⌄', 'lab-caret'));
  item.append(line);
  const body = element('div', null, 'lab-event-body'),
    data = event.data;
  if (event.id === 'write' || event.id === 'receipt') {
    renderDelta(body, data.delta);
    if (!data.delta.length) body.append(element('p', '本轮未改动已有字段。', 'lab-muted'));
  } else if (event.id === 'read') {
    queryContext(body, data);
    if (data.strategy) body.append(strategyCard(data.strategy, true));
    if (data.step) body.append(element('p', '本轮入口 · ' + data.step, 'lab-muted'));
    contextFields(body, data, round, selectRound);
  } else if (event.id === 'delivery') {
    body.append(
      element('p', data.reply),
      element('p', data.active ? '更新原任务' : '已切换任务，仅保留本轮结果', 'lab-muted')
    );
  } else if (event.id === 'workflow') {
    if (data.nodes.length) {
      const nodes = element('ol', null, 'lab-node-list');
      for (const node of data.nodes) {
        const entry = element('li');
        entry.append(element('strong', node.name), element('span', display(node.result)));
        nodes.append(entry);
      }
      body.append(nodes);
    } else body.append(element('p', data.options[0].reply));
  } else if (event.id === 'plan') {
    body.append(element('p', data.input, 'lab-quote'));
    if (data.allowed?.length)
      body.append(
        element(
          'p',
          '参考记忆 v' + data.previousVersion + ' · 可选下一步 ' + data.allowed.join('、'),
          'lab-muted'
        )
      );
    if (data.suggested && !data.allowed?.includes(data.suggested))
      body.append(
        element('p', '模型建议「' + data.suggested + '」。工作流按已具备的资料安排下一步。', 'lab-muted')
      );
    if (Object.keys(data.extracted).length) {
      body.append(
        memoryTable(
          Object.fromEntries(Object.entries(data.extracted).map(([key, value]) => [key, { value, round }]))
        )
      );
    }
  } else if (event.id === 'reply') {
    body.append(element('p', data.reply));
  }
  if (event.remote?.value?.answer) body.append(element('p', event.remote.value.answer, 'lab-decision'));
  appendRun(body, event.remote);
  if (body.childElementCount) item.append(body);
  else item.classList.add('without-detail');
  item.open = event.id === 'read' || event.id === 'error';
  return item;
}
export function renderPlanning(list, opened, state, planner) {
  if (state.memory.strategy) list.append(strategyCard(state.memory.strategy));
  const history = element('div', null, 'lab-timeline');
  if (planner?.busy)
    history.append(element('p', '正在更新策略 · ' + planner.activeTrigger.reason, 'lab-pending'));
  for (const entry of [...state.planLog].reverse()) {
    const details = element('details', null, 'lab-event');
    details.dataset.stage = { error: 'error', facts: 'write', feedback: 'workflow' }[entry.kind] || 'plan';
    details.dataset.key = String(entry.id);
    details.open = !!opened.get(details.dataset.key);
    const title = {
      facts: '写入事实 · 记忆 v' + entry.version,
      strategy: entry.updated
        ? '提交策略 v' + entry.strategy?.revision
        : '沿用策略 v' + entry.strategy?.revision,
      delivery: '物流结果晚到',
      feedback: '工作流反馈',
      superseded: '较早的规划返回 · 已收到新进展',
      error: '策略更新失败',
    }[entry.kind];
    const line = element('summary'),
      label = element('span', null, 'lab-event-label'),
      body = element('div', null, 'lab-event-body');
    label.append(
      element('strong', title),
      element(
        'span',
        entry.round ? roundLabel(entry.round) + ' · ' + entry.reason : entry.reason,
        'lab-event-summary'
      )
    );
    line.append(label, element('span', '⌄', 'lab-caret'));
    details.append(line);
    if (entry.kind === 'facts') {
      renderDelta(body, entry.delta);
    }
    if (entry.kind === 'strategy' && entry.strategy) body.append(strategyCard(entry.strategy, true));
    if (entry.kind === 'feedback' || entry.kind === 'delivery') body.append(element('p', entry.summary));
    if (entry.message) body.append(element('p', entry.message));
    if (entry.remote?.value?.answer) body.append(element('p', entry.remote.value.answer, 'lab-decision'));
    appendRun(body, entry.remote);
    details.append(body);
    history.append(details);
  }
  list.append(history);
}
