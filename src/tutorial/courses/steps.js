// 目录只读取配置。运行时再查找当前正式界面上的控件，兼容动态渲染的节点和弹窗。
export const anchor = id => '[data-tour-id="' + id + '"]';
export const q = selector => document.querySelector(selector);
export const all = selector => [...document.querySelectorAll(selector)];
export const visible = selector => !!q(selector)?.getClientRects().length;
export const active = selector => q(selector)?.getAttribute('aria-pressed') === 'true';
export const textOf = selector => q(selector)?.textContent || '';
export const node = id => '.node[data-id="' + id + '"] .node-content';
export const edge = (from, to) => '.edge[data-from="' + from + '"][data-to="' + to + '"]';
export const field = key => '#lab-fields [data-field="' + key + '"]';

export const click = (id, target, next, help, test, opts = {}) => ({
  id,
  target,
  title: next,
  help,
  next,
  test,
  ...opts,
});
export const fill = (id, target, next, help, value, test, opts = {}) =>
  click(id, target, next, help, test || ((ctx, el) => el.value === String(value)), {
    value: typeof value === 'function' ? value : String(value),
    ...opts,
  });
export const gesture = (id, target, next, help, path, test, opts = {}) =>
  click(id, target, next, help, test, { gesture: path, ...opts });
export const touchNode = (id, label, help, test, opts = {}) =>
  gesture('select-' + id, node(id), label, help, { kind: 'point' }, test, opts);
export const touchEdge = (from, to, label, help, test, opts = {}) =>
  gesture('edge-' + from + '-' + to, edge(from, to), label, help, { kind: 'edge' }, test, opts);

export function course(topic, layout, title, icon, intro, finish, steps, options = {}) {
  return { topic, layout, title, icon, intro, finish, steps, ...options };
}
