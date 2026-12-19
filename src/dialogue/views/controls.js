import { serviceFields } from '../scenarios/routes.js';
import { fieldRows } from '../../history/comparison.js';
import { fieldNames, strategyFields } from '../engine/planner.js';

import { $, el } from '../../shared/dom.js';
export function box(cls, ...items) {
  const b = el('div', null, cls);
  b.append(...items);
  return b;
}
export function notice(text = '', error = false) {
  const n = $('trial-notice');
  n.hidden = !text;
  n.textContent = text;
  n.classList.toggle('bad', error);
}
export function button(text, action, cls = '') {
  const b = el('button', text, cls);
  b.type = 'button';
  b.onclick = async () => {
    if (b.disabled) return;
    let waiting = false;
    try {
      const result = action(b);
      if (result?.then) {
        waiting = true;
        b.disabled = true;
        await result;
      }
    } catch (e) {
      if (e.name !== 'AbortError') notice(e.message || '操作失败', true);
    } finally {
      if (waiting) b.disabled = false;
    }
  };
  return b;
}
export function field(label, control) {
  const wrap = el('label', null, 'trial-field');
  wrap.append(el('span', label), control);
  control.setAttribute('aria-label', label);
  return wrap;
}
export function input(value = '', multi = false) {
  const node = el(multi ? 'textarea' : 'input');
  node.value = value;
  node.maxLength = multi ? 600 : 80;
  return node;
}
export function select(options, value) {
  const s = el('select');
  for (const [key, label] of options) s.add(new Option(label, key));
  if (value != null) s.value = value;
  return s;
}
export const hint = text => el('p', text, 'trial-hint');
export function dataView(a, b, titles = ['A · 原记录', 'B · 新分支'], onlyChanged = false) {
  const table = el('table', null, 'trial-data'),
    head = table.createTHead().insertRow(),
    body = table.createTBody();
  for (const title of ['字段', ...titles]) head.append(el('th', title));
  const format = v => (v === undefined ? '—' : String(JSON.parse(v)));
  for (const r of fieldRows(a, b)) {
    if (onlyChanged && !r.changed) continue;
    const names = {
      revision: '修订号',
      round: '轮次',
      reply: '回复',
      step: '执行入口',
      action: '回复动作',
      outcome: '处理结果',
      priority: '追问顺序',
      input: '原话',
      text: '文本',
      decision: '决定',
      replyText: '回执',
    };
    const label = r.label
      .split('.')
      .map(k => fieldNames[k] || strategyFields[k] || names[k] || k)
      .join(' · ');
    const row = body.insertRow();
    row.classList.toggle('different', r.changed);
    for (const t of [label, format(r.a), format(r.b)]) row.insertCell().textContent = t;
  }
  return body.rows.length ? table : hint(onlyChanged ? '没有字段变化' : '此步未记录字段');
}
export function disclosure(title, ...children) {
  const d = el('details', null, 'trial-more');
  d.append(el('summary', title), ...children);
  return d;
}
export function memoryValues(memory) {
  if (!memory) return;
  return {
    ...Object.fromEntries(
      Object.entries({ ...memory.fields, ...serviceFields(memory.tasks) }).map(([k, f]) => [k, f.value])
    ),
    策略: memory.strategy,
  };
}
export function roundPicker(run, round, onPick) {
  const picker = select(
    run.turns.map(t => [t.round, '第 ' + t.round + ' 轮 · ' + t.input.slice(0, 21)]),
    round
  );
  picker.setAttribute('aria-label', '实验轮次');
  picker.onchange = () => onPick(+picker.value);
  return picker;
}

export function caseTableView(evidence) {
  const table = el('table', null, 'trial-data case-ledger'),
    head = table.createTHead().insertRow();
  for (const s of ['订单 / 申请', '写入前', '写入后']) head.append(el('th', s));
  const rows = table.createTBody();
  const label = c => (c ? c.amount + ' 元 · ' + c.status : '无此申请');
  for (const { before, after } of evidence.cases || []) {
    const row = rows.insertRow(),
      target = after || before;
    row.classList.toggle('different', !!evidence.writes?.some(w => (w.after || w.before).id === target.id));
    row.insertCell().textContent = target.order + ' #' + target.id;
    row.insertCell().textContent = label(before);
    row.insertCell().textContent = label(after);
  }
  for (const w of evidence.writes || []) {
    if (w.op !== 'exchange') continue;
    const { id, item, spec, before, remaining } = w.after;
    const row = rows.insertRow();
    row.classList.add('different');
    for (const label of [
      id + ' · ' + item + ' · ' + spec,
      '库存 ' + before + ' 件',
      '库存 ' + remaining + ' 件',
    ])
      row.insertCell().textContent = label;
  }
  return table;
}
