import { controlTypes, outputSlots, slotFraction } from '../workflow/node-types.js';
import { types } from '../workflow/graph.js';
import { svg } from './geometry.js';
import { icon } from '../shared/icons.js';
import { $ } from '../shared/dom.js';

export function mountGraph(board) {
  board.lastSubflowTap = null;
  board.lastObstacles = null;
  board.nodesEl.replaceChildren();
  board.lineLayer.replaceChildren();
  board.nodeViews.clear();
  board.edgeViews.clear();
  board.connectedNodes = new Set(board.graph.edges.flatMap(e => [e.from, e.to]));
  for (const n of board.graph.nodes) {
    const def = types[n.type];
    const el = document.createElement('div');
    el.className = 'node';
    el.dataset.id = n.id;
    el.dataset.type = n.type;
    el.setAttribute('role', 'group');
    el.tabIndex = 0;
    const title = n.label || def.title;
    el.setAttribute('aria-label', title + '，可拖动节点');
    el.style.setProperty('--tone', 'var(--' + def.tone + ')');
    const content = document.createElement('button');
    content.className = 'node-content';
    content.type = 'button';
    content.setAttribute('aria-label', '选择' + title);
    content.innerHTML =
      '<i class="node-icon">' + icon(def.icon) + '</i><span><strong></strong><small></small></span>';
    el.append(content);
    content.querySelector('strong').textContent = title;
    if (n.type === 'subflow') {
      content.title = '双击进入「' + title + '」，也可按 Enter';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'subflow-open';
      open.textContent = '↗';
      open.title = '打开子流程「' + title + '」';
      open.setAttribute('aria-label', open.title);
      el.append(open);
    }
    const free = !board.connectedNodes.has(n.id);
    el.dataset.free = String(free);
    el.querySelector('small').textContent =
      free && !controlTypes[n.type] ? '游离 · 可接入' : n.config?.caption || def.role;
    for (const [key, socket] of Object.entries({ ...n.inputs, ...n.outputs })) {
      const dir = n.inputs[key] ? 'in' : 'out';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'port';
      b.dataset.dir = dir;
      b.dataset.key = key;
      if (n.config?.docks?.[key]) b.dataset.dock = n.config.docks[key];
      const multi = dir === 'out' && Object.keys(n.outputs).length > 1;
      const portLabel = n.config?.portLabels?.[key] || socket.label;
      if (multi) {
        b.classList.add('split-port');
        b.dataset.label = portLabel;
        b.style.setProperty('--slot', slotFraction(n, key) * 100 + '%');
      }
      const label = (n.label || def.title) + '的' + portLabel + '端口';
      b.title = label;
      b.setAttribute('aria-label', label);
      el.append(b);
    }
    board.nodesEl.append(el);
    board.nodeViews.set(n.id, el);
  }
  for (const e of board.graph.edges) {
    const group = svg('g', {
      class: 'edge',
      tabindex: 0,
      role: 'button',
      'aria-label':
        '连线：' +
        types[board.graph.byId.get(e.from).type].title +
        ' · ' +
        outputSlots(board.graph.byId.get(e.from))[e.fromPort || 'out'] +
        ' 到 ' +
        (board.graph.byId.get(e.to).label || types[board.graph.byId.get(e.to).type].title),
      'data-edge': e.id,
      'data-from': e.from,
      'data-to': e.to,
    });
    group.style.setProperty('--wire', 'var(--' + e.tone + ')');
    const light = svg('path', { class: 'light' }),
      body = svg('path', { class: 'body', id: 'path-' + e.id }),
      flow = svg('path', { class: 'hover-flow' }),
      hit = svg('path', { class: 'hit' });
    group.append(light, body, flow, hit);
    board.lineLayer.append(group);
    board.edgeViews.set(e.id, { edge: e, group, body, paths: [light, body, flow, hit], key: ++board.key });
  }
  board.plus = svg('g', { class: 'wire-plus', 'aria-hidden': 'true' });
  board.plus.append(
    svg('rect', { x: -12, y: -12, width: 24, height: 24, rx: 7 }),
    svg('path', { d: 'M-5 0H5M0-5V5' })
  );
  board.lineLayer.append(board.plus);
  board.positions();
  board.refreshHistory();
  board.edgeBreaks?.mark();
  board.subflows?.cards();
  board.subflows?.statusChanged();
  $('counts').textContent = board.graph.nodes.length + ' 节点  /  ' + board.graph.edges.length + ' 连线';
  board.requestDraw();
}
