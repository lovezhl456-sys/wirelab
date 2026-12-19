import { icon } from '../shared/icons.js';
import { el } from '../shared/dom.js';
export function button(text, action, cls) {
  const b = el('button', text, cls);
  b.type = 'button';
  b.onclick = action;
  return b;
}
export function glyph(name) {
  const i = el('i');
  i.innerHTML = icon(name);
  return i;
}
export function closeButton(action) {
  const b = button('×', action, 'guide-close');
  b.setAttribute('aria-label', '退出教程');
  return b;
}
export function progress(n, total) {
  const meter = el('progress');
  meter.max = total;
  meter.value = n;
  meter.setAttribute('aria-label', '已完成 ' + n + ' / ' + total + ' 步');
  return meter;
}
