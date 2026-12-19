import { svg, port, curve, clamp } from '../canvas/geometry.js';
import { edgeKey } from './archive.js';
import { types } from '../workflow/graph.js';

function textNode(parent, value, attrs) {
  const el = svg('text', attrs);
  el.textContent = value;
  parent.append(el);
  return el;
}
export class HistoryCanvas {
  constructor(el, onSelect, onOpen) {
    this.el = el;
    this.onOpen = onOpen;
    el.addEventListener('dblclick', e => {
      const id = e.target.closest('[data-node]')?.dataset.node;
      if (onOpen && this.nodes?.get(id)?.type === 'subflow') {
        e.preventDefault();
        onOpen(id);
      }
    });
    el.addEventListener('click', e => {
      const id = e.target.closest('[data-node]')?.dataset.node;
      if (id) onSelect(id);
    });
    el.addEventListener('keydown', e => {
      const id = e.target.closest('[data-node]')?.dataset.node;
      if (id && ['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        if (e.key === 'Enter' && onOpen && this.nodes?.get(id)?.type === 'subflow') onOpen(id);
        else onSelect(id);
      }
    });
    el.addEventListener('pointerdown', e => {
      if (
        e.button !== 0 ||
        !this.view ||
        e.target.closest('[data-node]') ||
        (e.target.closest('.historical-edge') && el.parentElement.querySelector('.studio-lens'))
      )
        return;
      const m = el.getScreenCTM();
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, view: [...this.view], scale: m.a };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
      const d = this.drag;
      if (d?.id !== e.pointerId) return;
      const [x, y, w, h] = d.view;
      this.setView([x - (e.clientX - d.x) / d.scale, y - (e.clientY - d.y) / d.scale, w, h]);
    });
    el.addEventListener('lostpointercapture', () => (this.drag = null));
    el.addEventListener(
      'wheel',
      e => {
        if (!this.view) return;
        e.preventDefault();
        const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(el.getScreenCTM().inverse());
        this.zoom(Math.exp(-e.deltaY * 0.002), pt);
      },
      { passive: false }
    );
  }
  mount(a, b) {
    const nodes = new Map((a?.nodes || []).map(n => [n.id, n]));
    for (const n of b?.nodes || []) if (!nodes.has(n.id)) nodes.set(n.id, n);
    this.nodes = nodes;
    this.paths = [];
    this.nodeEls = new Map();
    this.selected = null;
    const inactive = svg('g'),
      active = svg('g');
    this.layers = { inactive, active };
    this.el.replaceChildren(inactive, active);
    const all = new Map([...(b?.edges || []), ...(a?.edges || [])].map(e => [edgeKey(e), e]));
    const edgeIds = s => new Map((s?.edges || []).map(e => [edgeKey(e), e.id]));
    const left = edgeIds(a),
      right = edgeIds(b);
    for (const [key, e] of all) {
      const source = nodes.get(e.from),
        target = nodes.get(e.to);
      if (!source || !target) continue;
      const vertical = (a || b)?.mobilePorts;
      const pts = [
        port(source, 'out', false, e.fromPort, vertical ? 'bottom' : undefined),
        ...(e.points || []),
        port(target, 'in', false, 'in', vertical ? 'top' : undefined),
      ];
      const d = pts
        .slice(1)
        .map((p, i) => (i ? curve(pts[i], p, false).replace(/^M/, 'L') : curve(pts[i], p, false)))
        .join(' ');
      const path = svg('path', {
        d,
        class: 'historical-edge unused',
        'data-from': e.from,
        'data-to': e.to,
        'data-port': e.fromPort,
      });
      inactive.append(path);
      this.paths.push({ edge: e, path, a: left.get(key), b: right.get(key), kind: 'unused' });
    }
    for (const n of nodes.values()) {
      const g = svg('g', {
        transform: 'translate(' + n.x + ' ' + n.y + ')',
        class: 'historical-node',
        'data-node': n.id,
        role: 'button',
        tabindex: 0,
        'aria-label': n.label,
      });
      g.append(svg('rect', { width: 154, height: 68, rx: 11 }));
      g.append(
        svg('rect', {
          x: 11,
          y: 16,
          width: 4,
          height: 36,
          rx: 2,
          fill: 'var(--' + (types[n.type]?.tone || 'teal') + ')',
          class: 'type-stripe',
        })
      );
      const title = textNode(g, n.label, { x: 23, y: 31, class: 'hn-name' });
      if (n.label.length > 9) {
        title.setAttribute('textLength', '124');
        title.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      }
      textNode(
        g,
        n.type === 'subflow' && this.onOpen ? '子流程 ↗' : n.subtitle || types[n.type]?.title || '节点',
        { x: 23, y: 51, class: 'hn-type' }
      );
      this.nodeEls.set(n.id, g);
      this.el.append(g);
    }
    const ext = this.el.getBBox();
    this.bounds = [ext.x - 25, ext.y - 28, Math.max(100, ext.width + 50), Math.max(90, ext.height + 56)];
    this.fit();
    this.diffTag = textNode(this.el, '首个分歧', {
      'text-anchor': 'middle',
      class: 'hn-diff',
      display: 'none',
    });
  }
  draw(a, b, comparing, diff) {
    if (!this.paths || this.leftNodes !== a?.nodes || this.rightNodes !== b?.nodes) {
      this.leftNodes = a?.nodes;
      this.rightNodes = b?.nodes;
      this.mount(a, b);
      this.marked = null;
    }
    const left = new Set(a?.used),
      right = new Set(b?.used),
      counts = { common: 0, a: 0, b: 0 };
    for (const v of this.paths) {
      const kind = left.has(v.a)
        ? !comparing || right.has(v.b)
          ? 'common'
          : 'a'
        : right.has(v.b)
          ? 'b'
          : 'unused';
      if (kind !== 'unused') counts[kind]++;
      if (kind === v.kind) continue;
      const layer = kind === 'unused' ? this.layers.inactive : this.layers.active;
      if (v.path.parentNode !== layer) layer.append(v.path);
      v.path.setAttribute('class', 'historical-edge ' + kind);
      v.kind = kind;
    }
    if (diff !== this.marked) {
      this.nodeEls.get(this.marked)?.classList.remove('first-difference');
      this.nodeEls.get(diff)?.classList.add('first-difference');
      this.marked = diff;
      const n = this.nodes.get(diff);
      this.diffTag.setAttribute('display', n ? 'inline' : 'none');
      if (n) {
        this.diffTag.setAttribute('x', n.x + 77);
        this.diffTag.setAttribute('y', n.y - 8);
      }
    }
    return counts;
  }
  setView(v) {
    this.view = v;
    this.el.setAttribute('viewBox', v.join(' '));
  }
  fit() {
    if (this.bounds) this.setView([...this.bounds]);
  }
  zoom(factor, p) {
    if (!this.view) return;
    const [x, y, w, h] = this.view,
      width = clamp(w / factor, this.bounds[2] / 8, this.bounds[2] * 2),
      ratio = width / w;
    const cx = p?.x ?? x + w / 2,
      cy = p?.y ?? y + h / 2;
    this.setView([cx + (x - cx) * ratio, cy + (y - cy) * ratio, width, h * ratio]);
  }
  focusView(id) {
    const n = this.nodes?.get(id);
    if (!n) return;
    const w = Math.min(this.bounds[2], 490),
      h = (w * this.el.clientHeight) / Math.max(1, this.el.clientWidth);
    return [n.x + 77 - w / 2, n.y + 34 - h / 2, w, h];
  }
  focus(id) {
    const view = this.focusView(id);
    if (view) this.setView(view);
  }
  reveal(ids) {
    const nodes = ids.map(id => this.nodes.get(id)).filter(Boolean);
    if (!nodes.length || !this.view) return;
    const [x, y, w, h] = this.view,
      left = Math.min(...nodes.map(n => n.x)) - 10,
      right = Math.max(...nodes.map(n => n.x)) + 164;
    const top = Math.min(...nodes.map(n => n.y)) - 10,
      bottom = Math.max(...nodes.map(n => n.y)) + 78;
    if (x <= left && y <= top && x + w >= right && y + h >= bottom) return;
    const scale = Math.max(1, (right - left) / w, (bottom - top) / h);
    this.setView([(left + right - w * scale) / 2, (top + bottom - h * scale) / 2, w * scale, h * scale]);
  }
  select(id) {
    if (this.selected === id) return;
    this.nodeEls?.get(this.selected)?.classList.remove('inspected');
    this.selected = id;
    this.nodeEls?.get(id)?.classList.add('inspected');
  }
}
