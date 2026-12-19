import { levelsOf } from '../workflow/graph.js';
import { svg } from '../canvas/geometry.js';
import { el } from '../shared/dom.js';

// 以执行深度分层，同一请求反复经过同一条边只计一笔。并发分支分别计入实际去向。
export function flowMap(runs, getLinks, onFilter, overviewWidth = 0) {
  const columns = [],
    links = new Map(),
    positions = new Map();
  for (const run of runs) {
    const walk = getLinks(run),
      ids = new Set(walk.flatMap(e => [e.from, e.to]));
    const rank = levelsOf(ids, walk);
    function place(id, label) {
      const level = rank.get(id),
        key = JSON.stringify([level, id]);
      if (!positions.has(key)) {
        const node = {
          label: label || id,
          x: overviewWidth ? 8 + (level * (overviewWidth - 32)) / 2 : 34 + level * 128,
          ids: new Set(),
          in: 0,
          out: 0,
        };
        positions.set(key, node);
        (columns[level] ??= []).push(node);
      }
      const node = positions.get(key);
      node.ids.add(run.id);
      return node;
    }
    for (const edge of walk) {
      const from = place(edge.from, edge.source),
        to = place(edge.to, edge.target);
      const key = JSON.stringify([from.x, edge.from, edge.port, to.x, edge.to]);
      if (!links.has(key)) links.set(key, { from, to, port: edge.port, label: edge.exit, ids: new Set() });
      links.get(key).ids.add(run.id);
    }
  }
  if (!positions.size) return el('p', '当前记录没有已传递的连线。');
  for (const e of links.values()) {
    e.from.out += e.ids.size;
    e.to.in += e.ids.size;
  }
  const w = overviewWidth || columns.length * 128 + 28,
    h = Math.max(200, ...columns.map(c => c.length * 62 + 45)),
    capacity = n => Math.max(n.in, n.out, n.ids.size);
  const unit = Math.min(
    ...columns.map(c => (h - 38 - c.length * 23) / c.reduce((sum, n) => sum + capacity(n), 0))
  );
  columns.forEach(c => {
    let y = (h - c.reduce((sum, n) => sum + capacity(n) * unit + 23, 0)) / 2 + 14;
    for (const n of c) {
      n.y = y;
      n.left = n.right = y;
      n.h = unit * capacity(n);
      y += n.h + 23;
    }
  });
  const wrap = el('div', null, 'actual-flow-wrap'),
    chart = svg('svg', {
      viewBox: '0 0 ' + w + ' ' + h,
      class: 'actual-flow-chart',
      role: 'group',
      'aria-label': '各条路径经过的请求数',
    });
  if (!overviewWidth) {
    chart.style.minWidth = w + 'px';
    wrap.tabIndex = 0;
    wrap.setAttribute('aria-label', '实际连线，可横向滚动');
  }
  wrap.append(chart);
  for (const e of links.values()) {
    const x = e.from.x + 9,
      end = e.to.x,
      width = e.ids.size * unit,
      y = e.from.right + width / 2,
      z = e.to.left + width / 2,
      m = (x + end) / 2,
      caption = e.from.label + ' → ' + e.to.label + (e.label ? ' · ' + e.label : '');
    const g = svg('g', {
      tabindex: 0,
      role: 'button',
      'aria-label': caption + ' · ' + e.ids.size + ' 笔',
      class: 'counted-branch',
    });
    const line = svg('path', {
      d: 'M' + x + ' ' + y + ' C' + m + ' ' + y + ' ' + m + ' ' + z + ' ' + end + ' ' + z,
      fill: 'none',
      'stroke-width': width,
      class: 'flow-band ' + (e.port === 'else' ? 'col-0' : 'col-1'),
    });
    g.append(line, svg('circle', { cx: m, cy: (y + z) / 2, r: 4, fill: 'transparent' }));
    const title = svg('title');
    title.textContent = g.getAttribute('aria-label');
    g.append(title);
    const open = () => {
      chart.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
      g.setAttribute('aria-pressed', 'true');
      onFilter(caption, [...e.ids]);
    };
    g.onclick = open;
    g.onkeydown = ev => {
      if (['Enter', ' '].includes(ev.key)) {
        ev.preventDefault();
        open();
      }
    };
    chart.append(g);
    e.from.right += width;
    e.to.left += width;
  }
  for (const n of positions.values()) {
    chart.append(svg('rect', { x: n.x, y: n.y, width: 9, height: n.h, rx: 3, class: 'band-node' }));
    const t = svg('text', {
      x: n.x + (overviewWidth && n.x > w / 2 ? 8 : 0),
      y: n.y - 3,
      'text-anchor': overviewWidth && n.x > w / 2 ? 'end' : 'start',
    });
    t.textContent = n.label + ' ' + n.ids.size;
    chart.append(t);
  }
  return wrap;
}
