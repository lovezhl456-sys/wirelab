import { types, snapshot, uid, splitEdge } from '../workflow/graph.js';
import { svg, size, openInsertionSpace, nearestPoint, measurePath, overlaps, crosses } from './geometry.js';

export class EditTools {
  constructor(board) {
    this.board = board;
    this.multiNodes = new Set();
    this.multiEdges = new Set();
    this.bar = document.getElementById('edit-tools');
    this.bar.onclick = event => {
      const button = event.target.closest('[data-action]');
      if (button) this.act(button.dataset.action);
    };
    this.layer = svg('g', { class: 'edit-handles' });
    document.getElementById('handle-surface').append(this.layer);
  }
  get edge() {
    return this.board.graph?.edges.find(e => e.id === this.board.selectedEdge);
  }
  get node() {
    return this.board.graph?.byId.get(this.board.selected);
  }
  clear() {
    const b = this.board;
    this.clearMulti();
    b.cancelGesture();
    b.selected = b.selectedEdge = b.knot = null;
    b.positions();
    b.requestDraw();
  }
  clearMulti() {
    this.multiNodes.clear();
    this.multiEdges.clear();
  }
  toggle(group, id) {
    if (group.has(id)) group.delete(id);
    else group.add(id);
  }
  box(a, z) {
    const b = this.board,
      left = Math.min(a.x, z.x),
      right = Math.max(a.x, z.x),
      top = Math.min(a.y, z.y),
      bottom = Math.max(a.y, z.y);
    const inside = p => p.x >= left && p.x <= right && p.y >= top && p.y <= bottom;
    const { w, h } = size(b.mobile);
    this.clearMulti();
    for (const n of b.graph.nodes)
      if (n.x <= right && n.x + w >= left && n.y <= bottom && n.y + h >= top) this.multiNodes.add(n.id);
    for (const [id, v] of b.edgeViews) {
      const shape = measurePath(v.body);
      if (!overlaps(shape.bounds, left, top, right, bottom)) continue;
      const corners = [
        { x: left, y: top },
        { x: right, y: top },
        { x: right, y: bottom },
        { x: left, y: bottom },
      ];
      if (
        shape.points.some(
          (p, i, pts) =>
            inside(p) || (i > 0 && corners.some((c, k) => crosses(pts[i - 1], p, c, corners[(k + 1) % 4])))
        )
      )
        this.multiEdges.add(id);
    }
  }
  refresh() {
    const b = this.board,
      e = this.edge,
      n = this.node;
    const total = this.multiNodes.size + this.multiEdges.size;
    const type = total
      ? 'multiple'
      : b.replug
        ? 'replug'
        : e
          ? b.knot != null
            ? 'knot'
            : 'edge'
          : n
            ? 'node'
            : '';
    const connected = !!n && b.connectedNodes.has(n.id);
    const key = [total, type, e?.id, n?.id, n?.type, b.tool, b.knot, b.replug?.side, connected, b.busy].join(
      '/'
    );
    if (key !== this.barKey) {
      this.barKey = key;
      this.bar.hidden = !type;
      document.getElementById('board-hint').hidden = !!type;
      document.getElementById('selection-name').textContent = total
        ? '已选 ' + total + ' 项'
        : n
          ? types[n.type].title
          : type === 'knot'
            ? '转向点'
            : type === 'replug'
              ? '请选择新端口'
              : '连线';
      const actions = total
        ? 'delete clear'
        : type === 'node'
          ? 'copy detach delete clear'
          : type === 'edge'
            ? 'break source target bend split delete clear'
            : type === 'knot'
              ? 'delete clear'
              : 'clear';
      for (const button of this.bar.querySelectorAll('[data-action]')) {
        button.hidden =
          button.dataset.action === 'open-child'
            ? type !== 'node' || n.type !== 'subflow' || b.tool !== 'select'
            : !actions.split(' ').includes(button.dataset.action);
        button.disabled = b.busy || (button.dataset.action === 'detach' && !connected);
        if (button.dataset.action === 'delete')
          button.textContent = total
            ? '删除 ' + total + ' 项'
            : type === 'knot'
              ? '删除转向点'
              : type === 'node'
                ? '删除节点'
                : '删除连线';
      }
    }
    const path = e && b.edgeViews.get(e.id)?.body;
    if (
      !path?.getAttribute('d') ||
      b.tool !== 'select' ||
      b.pending ||
      b.replug ||
      (b.gesture && b.gesture.type !== 'knot' && b.gesture.type !== 'edge')
    ) {
      if (this.layer.childElementCount) this.layer.replaceChildren();
      return;
    }
    while (this.layer.childElementCount > 2 + e.points.length) this.layer.lastElementChild.remove();
    const length = path.getTotalLength(),
      offset = Math.min(length * 0.28, (b.mobile ? 32 : 20) / b.view.k);
    this.knob('from', path.getPointAtLength(offset), '拖动改接起点');
    this.knob('to', path.getPointAtLength(length - offset), '拖动改接终点');
    (e.points || []).forEach((point, index) => this.knob(String(index), point, '拖动转向点'));
  }
  knob(key, p, title) {
    const b = this.board;
    const endpoint = key === 'from' || key === 'to';
    const index = endpoint ? (key === 'from' ? 0 : 1) : Number(key) + 2;
    let g = this.layer.children[index];
    if (!g) {
      g = svg('g', { class: 'edit-knob', 'data-knob': key });
      const tip = svg('title');
      tip.textContent = title;
      g.append(tip, svg('circle', { class: 'halo', r: b.mobile ? 13 : 10 }));
      g.append(
        endpoint
          ? svg('circle', { class: 'dot', r: 4.6 })
          : svg('rect', {
              class: 'dot',
              x: -4.5,
              y: -4.5,
              width: 9,
              height: 9,
              rx: 1.5,
              transform: 'rotate(45)',
            })
      );
      this.layer.append(g);
    }
    g.classList.toggle('active', String(b.knot) === key);
    g.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ') scale(' + 1 / b.view.k + ')');
  }
  async act(action, point) {
    const b = this.board,
      e = this.edge,
      n = this.node;
    if (b.busy || !b.graph || b.gesture) return;
    if (action === 'break') {
      b.edgeBreaks.open(e);
      return;
    }
    if (action === 'open-child') {
      await b.lab.enter(n?.id);
      return;
    }
    if (action === 'clear') {
      this.clear();
      return;
    }
    if (action === 'delete' && (this.multiNodes.size || this.multiEdges.size)) {
      const before = snapshot(b.graph),
        next = {
          nodes: before.nodes.filter(n => !this.multiNodes.has(n.id)),
          edges: before.edges.filter(
            e => !this.multiEdges.has(e.id) && !this.multiNodes.has(e.from) && !this.multiNodes.has(e.to)
          ),
        };
      await b.install(
        next,
        '已删除 ' +
          (before.nodes.length - next.nodes.length) +
          ' 个节点、' +
          (before.edges.length - next.edges.length) +
          ' 条线，可撤销',
        before,
        false,
        null,
        true
      );
      return;
    }
    if (!e && !n) return;
    if (e && (action === 'source' || action === 'target')) {
      this.arm(e, action === 'source' ? 'from' : 'to');
      return;
    }
    const before = snapshot(b.graph),
      next = structuredClone(before);
    let message = '',
      keep = null,
      newKnot = null;
    if (action === 'delete') {
      if (e && b.knot != null) {
        next.edges.find(x => x.id === e.id).points.splice(b.knot, 1);
        keep = e.id;
        message = '已删除转向点';
      } else if (e) {
        next.edges = next.edges.filter(x => x.id !== e.id);
        message = '已删除连线';
      } else {
        next.nodes = next.nodes.filter(x => x.id !== n.id);
        next.edges = next.edges.filter(x => x.from !== n.id && x.to !== n.id);
        message = '已删除节点及其 ' + (before.edges.length - next.edges.length) + ' 条连线';
      }
    } else if (n && action === 'detach') {
      next.edges = next.edges.filter(x => x.from !== n.id && x.to !== n.id);
      if (next.edges.length === before.edges.length) return;
      message = '已断开节点的全部连线';
    } else if (n && action === 'copy') {
      const item = { ...before.nodes.find(x => x.id === n.id), id: uid(n.type), x: n.x + 32, y: n.y + 42 };
      next.nodes.push(item);
      b.selected = item.id;
      message = '已复制节点，副本可自由接线';
    } else if (e && (action === 'split' || action === 'bend')) {
      const v = b.edgeViews.get(e.id),
        path = v.body;
      const p = point ? nearestPoint(path, point).point : path.getPointAtLength(path.getTotalLength() / 2);
      const idx = b.connections.segmentAt(e.id, p);
      if (action === 'bend') {
        next.edges.find(x => x.id === e.id).points.splice(idx, 0, { x: p.x, y: p.y });
        keep = e.id;
        newKnot = idx;
        message = '已添加转向点，拖动菱形可调整走线';
      } else {
        const { w, h } = size(b.mobile),
          item = { id: uid('ask'), type: 'ask', x: p.x - w / 2, y: p.y - h / 2 };
        next.nodes.push(item);
        splitEdge(next, e.id, item.id, idx);
        openInsertionSpace(next, e, item.id, b.mobile);
        b.selected = item.id;
        message = '已在线上插入追问节点';
      }
    } else return;
    if (
      await b.install(
        next,
        message + '，可撤销',
        before,
        false,
        action === 'split' ? before : null,
        action === 'delete' || action === 'detach'
      )
    ) {
      b.selectedEdge = keep;
      b.knot = newKnot;
      b.requestDraw();
    }
  }
  arm(edge, side) {
    const b = this.board;
    b.cancelGesture();
    b.knot = null;
    b.selected = null;
    b.selectedEdge = edge.id;
    b.replug = {
      id: edge.id,
      side,
      origin:
        side === 'from' ? { id: edge.to, dir: 'in' } : { id: edge.from, dir: 'out', key: edge.fromPort },
    };
    b.notify(side === 'from' ? '点选新的输出端口，Esc 取消' : '点选新的输入端口，Esc 取消');
    b.canvas.focus({ preventScroll: true });
    b.requestDraw();
  }
  async finish(pair, id) {
    const b = this.board,
      e = b.graph.edges.find(x => x.id === id);
    b.replug = null;
    b.pending = null;
    if (!pair || !e || (pair.from === e.from && pair.to === e.to && pair.fromPort === e.fromPort)) {
      b.notify('保留原连接');
      b.requestDraw();
      return;
    }
    const before = snapshot(b.graph),
      tone = types[b.graph.byId.get(pair.from).type].tone;
    const edges = before.edges.map(edge => (edge.id === id ? { ...edge, ...pair, tone } : edge));
    if (await b.install({ ...before, edges }, '已改接连线，可撤销', before)) {
      b.selectedEdge = id;
      b.requestDraw();
    }
  }
}
