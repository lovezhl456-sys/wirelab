import { routeInfo } from './scenarios.js';
import { fieldNames, intents, stepLabels } from '../engine/planner.js';
import { el as element } from '../../shared/dom.js';

export const display = value =>
  value === undefined ? '—' : typeof value === 'boolean' ? (value ? '是' : '否') : String(value);
export const fieldValue = (key, value) => {
  if (key === 'caseId') return '#' + value;
  if (key === 'intent' && intents[value]) return intents[value];
  if (key === 'amount' && value != null) return value + ' 元';
  return display(value);
};
export function memoryTable(fields, round, selectRound) {
  const entries = Object.entries(fields);
  if (!entries.length) return element('p', '还没有可用的会话记忆。', 'lab-muted');
  const table = element('table', null, 'lab-table'),
    head = table.createTHead().insertRow();
  for (const label of ['字段', '值', '来源']) {
    const cell = element('th', label);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const [key, entry] of entries) {
    const row = body.insertRow();
    row.insertCell().textContent = fieldNames[key] || key;
    const value = row.insertCell(),
      label = fieldValue(key, entry.value);
    if (round && ['amount', 'order', 'evidence'].includes(key)) {
      const b = element('button', label, 'field-jump');
      b.title = '追溯' + fieldNames[key];
      b.onclick = () => selectRound(round, key);
      value.append(b);
    } else value.textContent = label;
    row.insertCell().textContent = '第 ' + entry.round + ' 轮';
  }
  return table;
}
export function appendRun(body, remote) {
  if (remote?.runId) {
    const link = element('a', '查看模型运行 ↗', 'lab-run-link');
    link.href = '../model-ui/logs.html?runId=' + encodeURIComponent(remote.runId);
    link.target = '_blank';
    link.rel = 'noopener';
    body.append(link);
  }
  if (remote?.modelId) body.append(element('p', remote.modelId, 'lab-muted'));
}
export const roundLabel = round => (round ? '第 ' + round + ' 轮' : '会话开始');
export function strategyCard(strategy, compact = false) {
  const card = element('div', null, 'lab-strategy' + (compact ? ' is-compact' : ''));
  card.append(
    element(
      'small',
      '策略 v' +
        strategy.revision +
        ' · ' +
        (strategy.source === 'model' ? '规划模型' : '本地规划') +
        ' · ' +
        roundLabel(strategy.round),
      'lab-muted'
    )
  );
  card.append(
    element('strong', strategy.goal),
    element('p', strategy.focus, 'lab-focus'),
    element('p', strategy.guidance)
  );
  if (!compact) {
    const stages = element('ol', null, 'lab-strategy-stages');
    for (const stage of strategy.stages) stages.append(element('li', stage));
    card.append(stages);
  }
  return card;
}
export function changeTable(changes, labels, format = fieldValue) {
  const table = element('table', null, 'lab-table linkage-changes');
  const headings = table.createTHead().insertRow(),
    body = table.createTBody();
  for (const label of ['字段', '变更前', '变更后']) {
    const heading = element('th', label);
    heading.scope = 'col';
    headings.append(heading);
  }
  for (const { key, before, after } of changes) {
    const row = body.insertRow();
    row.insertCell().textContent = labels[key] || key;
    row.insertCell().textContent = before === undefined ? '—' : format(key, before);
    row.insertCell().textContent =
      after === undefined ? (before === undefined ? '—' : '已移除') : format(key, after);
  }
  return table;
}
export function strategyValue(key, value) {
  if (key === 'askPriority') return stepLabels[value] || value;
  if (key === 'source') return value === 'model' ? '规划模型' : '本地规划';
  return Array.isArray(value) ? value.join('、') : display(value);
}
export function queryContext(body, data) {
  if (data.route) body.append(routeInfo(data.route));
  if (!data.query) return;
  if (data.route?.kind === 'exchange') {
    body.append(
      element(
        'p',
        '换货上下文 · ' +
          [data.context.order, data.context.item, data.context.spec].filter(Boolean).join(' / '),
        'lab-quote'
      )
    );
    return;
  }
  const order = data.query.order;
  const parcel = data.context?.number != null ? ' · 包裹 ' + data.context.number : '';
  body.append(
    element(
      'p',
      '本轮只读 · ' + (intents[data.query.kind] || '咨询') + (order ? ' ' + order : '') + parcel,
      'lab-quote'
    )
  );
}
export function contextFields(body, data, round, selectRound) {
  if (!data.query || !data.context) {
    body.append(element('strong', '读取的记忆字段'), memoryTable(data.fields, round, selectRound));
    return;
  }
  const table = element('table', null, 'lab-table scene-context');
  for (const [key, value] of Object.entries(data.context)) {
    if (value == null || value === '') continue;
    const tr = table.insertRow();
    tr.insertCell().textContent = key === 'item' ? '换货商品' : fieldNames[key] || key;
    tr.insertCell().textContent = fieldValue(key, value);
  }
  body.append(element('strong', '交给执行模型的上下文'), table);
  if (Object.keys(data.fields).length) {
    const retained = element('details', null, 'linkage-choices');
    retained.append(element('summary', '保留的退款记忆 · 独立于本轮上下文'), memoryTable(data.fields));
    body.append(retained);
  }
}

export function renderDelta(body, delta) {
  for (const change of delta) {
    const row = element('p', null, 'lab-delta');
    row.append(
      element('span', fieldNames[change.key] || change.key),
      element('del', fieldValue(change.key, change.before)),
      element('span', '→'),
      element('ins', fieldValue(change.key, change.after))
    );
    body.append(row);
  }
}
