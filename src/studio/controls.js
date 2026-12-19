import { $, el } from '../shared/dom.js';
export function dataTable(headers) {
  const table = el('table', null, 'studio-table'),
    row = table.createTHead().insertRow();
  for (const name of headers) {
    const th = el('th', name);
    th.scope = 'col';
    row.append(th);
  }
  table.createTBody();
  return table;
}
// 动态工具没有固定 DOM id。锚点由业务控件声明，修改按钮文字时无需同步修改教程。
export function toolControl(id, element) {
  element.dataset.tourId = 'studio.' + id;
  return element;
}
export function action(text, fn, attrs = {}) {
  const n = el('button', text);
  n.type = 'button';
  Object.assign(n, attrs);
  n.addEventListener('click', async () => {
    try {
      await fn(n);
    } catch (e) {
      message(e.message);
    }
  });
  return n;
}
export function message(text) {
  $('studio-status').textContent = text;
}
export function select(label, options, value, onChange) {
  const n = el('select');
  n.setAttribute('aria-label', label);
  for (const [key, text] of options) n.add(new Option(text, key));
  if (value != null) n.value = value;
  n.onchange = async () => {
    try {
      await onChange(n.value);
    } catch (e) {
      message(e.message);
    }
  };
  return n;
}
export function slider(label, min, max, value, fn) {
  const n = el('input');
  Object.assign(n, { type: 'range', min, max, value });
  n.setAttribute('aria-label', label);
  n.oninput = () => fn(Number(n.value));
  return n;
}
export function saved(board, key, fallback, valid = () => true) {
  try {
    const value = JSON.parse(board.session.local().getItem('wirelab.studio.' + key));
    return Array.isArray(value) ? value.filter(valid) : fallback;
  } catch {
    return fallback;
  }
}
export function save(board, key, data) {
  try {
    board.session.local().setItem('wirelab.studio.' + key, JSON.stringify(data));
  } catch {
    message('浏览器空间不足，本次修改只保留在当前页面');
  }
}
