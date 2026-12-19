import { fieldNames, strategyFields } from '../engine/planner.js';
import { linkageDetails } from './linkage.js';
import { el as element } from '../../shared/dom.js';
import {
  roundLabel,
  appendRun,
  contextFields,
  queryContext,
  strategyCard,
  changeTable,
  strategyValue,
} from './fields.js';

export function renderLinkageDetail(edge, { $, turns, planLog, linkageRound, selectRound }) {
  const { title, scope, round, records } = linkageDetails({ turns, planLog, round: linkageRound }, edge);
  const panel = $('linkage-inspector'),
    list = $('linkage-inspector-body');
  const key = edge + ':' + round,
    signature = JSON.stringify(records);
  if (list.dataset.key === key && list.dataset.signature === signature) return;
  const opened = new Map(
    list.dataset.key === key
      ? [...list.querySelectorAll('[data-entry]')].map(row => [row.dataset.entry, row.open])
      : []
  );
  const focused = document.activeElement
    ?.closest('#linkage-inspector-body [data-entry]')
    ?.getAttribute('data-entry');
  list.dataset.key = key;
  list.dataset.signature = signature;
  panel.dataset.edgeType = edge;
  $('linkage-inspector-title').textContent = title;
  $('linkage-inspector-scope').textContent = scope;
  list.replaceChildren();
  if (!records.length) {
    const empty = {
      write: '这轮没有可查看的记忆写入。',
      read: '这轮还没有读取快照。',
      feedback: '这轮未记录到触发重新规划的工作流反馈。',
    };
    list.append(element('p', empty[edge], 'lab-muted'));
    return;
  }
  for (const [index, entry] of records.entries()) {
    const item = element('details', null, 'lab-event'),
      body = element('div', null, 'lab-event-body');
    item.dataset.entry = entry.id;
    item.dataset.stage = edge === 'feedback' ? 'workflow' : edge;
    item.open = opened.get(String(entry.id)) ?? index === 0;
    let label, summary;
    if (edge === 'write') {
      const isStrategy = entry.kind === 'strategy';
      label = isStrategy ? '提交策略 v' + entry.strategy.revision : '写入事实';
      summary = '记忆 v' + entry.version + ' · ' + entry.reason;
      if (!isStrategy && entry.reason !== '收到工作流结果') {
        const origin = turns.find(t => t.round === round);
        if (origin) body.append(element('p', roundLabel(round) + ' · ' + origin.input, 'lab-quote'));
      }
      if (entry.delta) {
        body.append(
          isStrategy
            ? changeTable(entry.delta, strategyFields, strategyValue)
            : changeTable(entry.delta, fieldNames)
        );
      } else {
        body.append(
          element('p', '这条历史记录保存了写入后的策略。', 'lab-muted'),
          strategyCard(entry.strategy)
        );
      }
      appendRun(body, entry.remote);
    } else if (edge === 'read') {
      const { data } = entry;
      label = entry.title;
      summary = entry.summary;
      body.append(element('strong', '客户原话'), element('p', entry.input, 'lab-quote'));
      if (data.step) body.append(element('p', '工作流入口 · ' + data.step, 'lab-muted'));
      queryContext(body, data);
      contextFields(body, data, round, selectRound);
      if (data.strategy) {
        body.append(
          strategyCard(data.strategy),
          element('p', '优先追问 · ' + strategyValue('askPriority', data.strategy.askPriority), 'lab-muted')
        );
      }
      if (entry.options?.length) {
        const options = element('details', null, 'linkage-choices'),
          rows = element('ul', null, 'lab-node-list');
        options.append(element('summary', '候选回复（' + entry.options.length + '）'));
        for (const choice of entry.options) {
          const row = element('li');
          row.append(
            element('strong', choice.label),
            element('code', choice.id),
            element('span', choice.reply)
          );
          rows.append(row);
        }
        options.append(rows);
        body.append(options);
      }
    } else {
      label = entry.summary;
      summary = entry.step ? '工作流入口 · ' + entry.step : '触发重新规划';
      if (entry.action && entry.action !== entry.summary)
        body.append(element('p', '回复动作 · ' + entry.action));
      if (entry.changes?.length) {
        body.append(
          element('strong', '触发原因'),
          changeTable(entry.changes, {
            ...fieldNames,
            step: '工作流入口',
            outcome: '业务结果',
            action: '回复动作',
          })
        );
      }
      const locate = element('button', '定位本轮工作流结果 ↗', 'lab-link-button');
      locate.onclick = () => selectRound(round, 'feedback');
      body.append(locate);
      const plan = entry.plan;
      const result =
        plan?.kind === 'strategy'
          ? (plan.updated ? '已提交策略 v' : '沿用策略 v') + plan.revision
          : plan?.kind === 'superseded'
            ? '本次规划被更新的会话进展取代'
            : plan?.kind === 'error'
              ? '规划失败 · ' + plan.message
              : entry.changes
                ? '已触发规划，暂未记录规划结果'
                : '此历史记录保存了反馈摘要';
      body.append(element('p', result, 'lab-muted'));
    }
    const line = element('summary'),
      text = element('span', null, 'lab-event-label');
    text.append(element('strong', label), element('span', summary, 'lab-event-summary'));
    line.append(text, element('span', '⌄', 'lab-caret'));
    item.append(line, body);
    list.append(item);
    if (focused === item.dataset.entry) line.focus({ preventScroll: true });
  }
}
