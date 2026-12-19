import { $ } from '../shared/dom.js';
import { types } from '../workflow/graph.js';

const sign = { gte: '≥', gt: '>', lte: '≤', lt: '<', eq: '=', ne: '≠', exists: '存在' };
const numeric = new Set(['gte', 'gt', 'lte', 'lt']);
const label = n => n?.label || types[n?.type]?.title || n?.id;
const keyOf = (scope, e) => JSON.stringify([scope, e.id, e.from, e.fromPort || 'out', e.to]);
export function makeRule(mode, field = '', op = '', value = '') {
  if (mode === 'always') return { mode };
  field = field.trim();
  value = value.trim();
  if (
    mode !== 'condition' ||
    !Object.hasOwn(sign, op) ||
    !field
      .split('.')
      .every(
        k =>
          /^[\p{L}_$][\p{L}\d_$]*$|^\d+$/u.test(k) && !['__proto__', 'constructor', 'prototype'].includes(k)
      )
  )
    throw Error('请填写有效字段名，例如 amount。');
  if (op !== 'exists' && !value) throw Error('请填写比较值。');
  if (numeric.has(op) && !Number.isFinite(Number(value))) throw Error('大小比较需要有限数值。');
  return { mode, field, op, value: op === 'exists' ? '' : value };
}
export const describe = rule =>
  rule.mode === 'always'
    ? '每次经过'
    : rule.field + ' ' + sign[rule.op] + (rule.op === 'exists' ? '' : ' ' + rule.value);
export function matchesRule(rule, data) {
  if (rule.mode === 'always') return true;
  let actual = data;
  for (const key of rule.field.split('.')) {
    if (actual === null || typeof actual !== 'object' || !Object.hasOwn(actual, key)) return false;
    actual = actual[key];
  }
  if (rule.op === 'exists') return true;
  if (numeric.has(rule.op)) {
    if (typeof actual !== 'number' || !Number.isFinite(actual)) return false;
    const v = Number(rule.value);
    return { gte: actual >= v, gt: actual > v, lte: actual <= v, lt: actual < v }[rule.op];
  }
  if (actual !== null && typeof actual === 'object') return false;
  const equal =
    typeof actual === 'number'
      ? Number.isFinite(Number(rule.value)) && actual === Number(rule.value)
      : String(actual) === rule.value;
  return rule.op === 'eq' ? equal : !equal;
}

export class EdgeBreakpoints {
  constructor(board) {
    this.b = board;
    this.rules = new Map();
    this.dialog = $('break-dialog');
    $('break-close').onclick = () => this.dialog.close();
    $('break-mode').onchange = $('break-op').onchange = () => this.formState();
    $('break-form').onsubmit = e => {
      e.preventDefault();
      this.save(false);
    };
    $('break-remove').onclick = () => this.save(true);
    $('break-release').onclick = () => this.release();
    $('sub-break-release').onclick = () => this.release();
  }
  scope() {
    return this.b.lab?.parents.map(p => p.id) || [];
  }
  activate(key) {
    this.storageKey = key + '.breakpoints';
    this.configured = false;
    this.rules.clear();
    try {
      const raw = this.b.session.local().getItem(this.storageKey);
      if (raw !== null) {
        this.importRules(JSON.parse(raw));
        this.configured = true;
      }
    } catch {
      this.b.notify('连线断点配置读取失败。');
    }
    this.mark();
  }
  importRules(entries) {
    if (!Array.isArray(entries)) return;
    for (const [key, r] of entries) {
      if (typeof key === 'string' && r)
        try {
          this.rules.set(key, makeRule(r.mode, r.field, r.op, r.value));
        } catch {}
    }
  }
  inherit(entries) {
    if (!this.configured) {
      this.importRules(entries);
      this.mark();
    }
  }
  exportRules() {
    return [...this.rules];
  }
  moveTo(key) {
    this.storageKey = key + '.breakpoints';
    if (this.configured || this.rules.size)
      this.b.session.local().setItem(this.storageKey, JSON.stringify(this.exportRules()));
  }
  mark() {
    const scope = this.scope(),
      b = this.b;
    for (const view of b.edgeViews.values()) {
      const r = this.rules.get(keyOf(scope, view.edge));
      view.group.classList.toggle('has-breakpoint', !!r);
      if (!view.breakMark && r) {
        const mark = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        mark.setAttribute('r', '4.5');
        mark.setAttribute('class', 'break-dot');
        view.group.append(mark);
        view.breakMark = mark;
      }
      if (view.breakMark) view.breakMark.setAttribute('display', r ? 'inline' : 'none');
      if (r) view.group.setAttribute('aria-description', '连线断点 · ' + describe(r));
      else view.group.removeAttribute('aria-description');
      if (r) this.position(view);
    }
    b.edit.barKey = null;
    b.requestDraw();
  }
  position(v) {
    if (!v.breakMark || !v.drawn || v.markedShape === v.drawn) return;
    v.markedShape = v.drawn;
    const p = v.body.getPointAtLength(v.body.getTotalLength() * 0.5);
    v.breakMark.setAttribute('cx', p.x);
    v.breakMark.setAttribute('cy', p.y);
  }
  open(e) {
    if (!e) return;
    this.editKey = keyOf(this.scope(), e);
    const b = this.b,
      r = this.rules.get(this.editKey);
    $('break-title').textContent = label(b.graph.byId.get(e.from)) + ' → ' + label(b.graph.byId.get(e.to));
    $('break-mode').value = r?.mode || 'always';
    $('break-field').value = r?.field || 'amount';
    $('break-op').value = r?.op || 'gte';
    $('break-value').value = r?.value ?? '100';
    $('break-error').textContent = '';
    $('break-remove').hidden = !r;
    this.formState();
    this.dialog.showModal();
  }
  formState() {
    $('break-condition').hidden = $('break-mode').value === 'always';
    $('break-value').hidden = $('break-op').value === 'exists';
  }
  save(remove) {
    try {
      const next = new Map(this.rules);
      if (remove) next.delete(this.editKey);
      else
        next.set(
          this.editKey,
          makeRule($('break-mode').value, $('break-field').value, $('break-op').value, $('break-value').value)
        );
      this.rules = next;
      this.configured = true;
      this.mark();
      let message = remove ? '已移除连线断点' : '已设置连线断点 · ' + describe(next.get(this.editKey));
      try {
        this.b.session.local().setItem(this.storageKey, JSON.stringify([...next]));
      } catch {
        message += ' · 仅当前页面生效';
      }
      this.b.notify(message);
      this.dialog.close();
    } catch (error) {
      $('break-error').textContent = error.message;
    }
  }
  attach(io, { clock, record, path = [] }) {
    const signal = io.signal,
      send = io.edge;
    io.edge = (e, scope, frame, delivery, data) => {
      send(e, scope, frame, delivery, data);
      if (!this.rules.size) return;
      const scopeIds = [...path, ...scope.map(n => n.id)],
        r = this.rules.get(keyOf(scopeIds, e));
      if (!r || !matchesRule(r, data)) return;
      const graph =
        scope.at(-1)?.child ||
        (this.b.refund?.controller ? this.b.refund.executionGraph : this.b.lab.executionGraph);
      const names = new Map(graph.nodes.map(n => [n.id, label(n)])),
        route = [...scope.map(label), names.get(e.from) + ' → ' + names.get(e.to)].join(' › ');
      const item = {
        scope: JSON.stringify(scope.map(n => n.id)),
        edge: e.id,
        from: e.from,
        to: e.to,
        port: e.fromPort || 'out',
        label: route,
        condition: describe(r),
        data: structuredClone(data),
        at: Date.now(),
        visit: frame?.visit,
      };
      const owner = record();
      if (owner) {
        (owner.edgeHits ??= []).push(item);
        this.b.refund.route.store.save(owner);
      }
      return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const previous = clock.mode;
        const finish = (mode, stop = false) => {
          signal.removeEventListener('abort', abort);
          this.hit = null;
          item[stop ? 'stopped' : 'released'] = Date.now();
          if (owner) this.b.refund.route.store.save(owner);
          $('edge-stop-panel').hidden = true;
          this.b.edgeViews.get(e.id)?.group.classList.remove('break-hit');
          this.b.nodeViews.get(scope[0]?.id)?.classList.remove('child-break-hit');
          this.b.subflows?.changed();
          if (stop) {
            reject(signal.reason);
            return;
          }
          resolve();
          clock.resume(mode || (previous === 'stepping' ? 'stepping' : 'running'));
        };
        const abort = () => finish(null, true);
        this.hit = { ...item, absolute: scopeIds, clock, finish };
        signal.addEventListener('abort', abort, { once: true });
        clock.pause();
        $('edge-stop-panel').hidden = false;
        $('break-hit-name').textContent = route + ' · ' + item.condition;
        $('break-payload').textContent = JSON.stringify(data, null, 2);
        $('break-inspect').open = false;
        if (!scope.length) {
          this.b.effects.pulseEdge(e.id);
          this.b.edgeViews.get(e.id)?.group.classList.add('break-hit');
        } else this.b.nodeViews.get(scope[0].id)?.classList.add('child-break-hit');
        this.b.subflows?.changed();
        this.b.notify('命中连线断点 · ' + route);
      });
    };
    return io;
  }
  release(mode) {
    this.hit?.finish(mode);
  }
  inspect(id) {
    if (this.hit?.edge === id) {
      $('break-inspect').open = true;
      return true;
    }
    return false;
  }
}
