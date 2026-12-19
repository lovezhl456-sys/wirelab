import { types, example, uid, buildGraph, snapshot } from '../workflow/graph.js';
import { size, port, curve, clamp } from './geometry.js';
import { $ } from '../shared/dom.js';
import { mountGraph } from './graph-view.js';
import { drawBoard } from './renderer.js';
import { createPointerHandlers } from './pointer.js';
import { createConnections } from './connections.js';
import { Effects } from './effects/layers.js';
import { EditTools } from './editor.js';
import { Playground } from './effects/playground.js';
import { bindCanvasEvents } from './events.js';

export class Board {
  // 由应用入口按挂载顺序注入，基础画布不导入退款、子流程和工作台的实现。
  /** @type {() => Promise<void>} */
  prepareWorkflow;
  /** @type {import('../refund/session.js').RefundSession} */
  refund;
  /** @type {import('../studio/node-lab.js').NodeLab} */
  lab;
  /** @type {import('../subflow/workspace.js').SubflowWorkspace} */
  subflows;
  /** @type {import('./drafts.js').CanvasDrafts} */
  autosave;
  /** @type {import('./breakpoints.js').EdgeBreakpoints} */
  edgeBreaks;
  /** @type {import('../studio/controller.js').WorkflowStudio} */
  studio;

  suspended = false;
  covered = false;
  offscreen = false;

  constructor(options, notify, session) {
    this.session = session;

    this.options = options;
    this.notify = notify;
    this.canvas = $('canvas');
    this.nodesEl = $('node-world');
    this.wireWorld = $('wire-world');
    this.lineLayer = $('lines');
    this.drafts = $('drafts');
    this.mobile = matchMedia('(max-width:700px)').matches;
    this.view = { x: 0, y: 0, k: 1 };
    this.edgeViews = new Map();
    this.nodeViews = new Map();
    this.back = [];
    this.forward = [];
    this.physicsGraph = { id: 0 };
    this.key = 0;
    this.pointers = new Map();
    this.tool = 'select';
    this.lastTime = 0;
    this.frame = 0;
    this.busy = false;
    this.persistentEdit = false;
    this.effects = new Effects(this);
    this.playground = new Playground(this);
    this.edit = new EditTools(this);
    this.input = createPointerHandlers(this);
    this.connections = createConnections(this);
    this.wake = bindCanvasEvents(this);
  }
  async init() {
    this.graph = await buildGraph(example(this.mobile));
    this.session.signal.throwIfAborted();
    mountGraph(this);
    this.fit();
  }
  screenPoint(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  world(point) {
    return { x: (point.x - this.view.x) / this.view.k, y: (point.y - this.view.y) / this.view.k };
  }
  center(n) {
    const { w, h } = size(this.mobile);
    return { x: n.x + w / 2, y: n.y + h / 2 };
  }
  displayed(n) {
    const origin = this.layout?.positions.get(n.id);
    if (!origin) {
      const p = this.playground.display(n.id, n);
      return p === n ? n : { ...p, type: n.type, config: n.config };
    }
    const t = this.layout.progress;
    return {
      type: n.type,
      config: n.config,
      x: origin.x + (n.x - origin.x) * t,
      y: origin.y + (n.y - origin.y) * t,
    };
  }
  positions() {
    for (const n of this.graph.nodes) {
      const el = this.nodeViews.get(n.id),
        p = this.displayed(n);
      el.style.left = p.x + 'px';
      el.style.top = p.y + 'px';
      el.classList.toggle('selected', this.selected === n.id || this.edit.multiNodes.has(n.id));
      el.classList.toggle('dragging', this.gesture?.type === 'node' && this.gesture.id === n.id);
    }
  }
  transform() {
    this.autosave?.changed(false);
    const { x, y, k } = this.view;
    this.wireWorld.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + k + ')');
    this.edit.layer.setAttribute('transform', this.wireWorld.getAttribute('transform'));
    this.nodesEl.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + k + ')';
    this.playground.world.setAttribute('transform', this.wireWorld.getAttribute('transform'));
    this.canvas.style.backgroundPosition = x + 'px ' + y + 'px';
    this.canvas.style.backgroundSize = 21 * k + 'px ' + 21 * k + 'px';
    $('zoom').textContent = Math.round(k * 100) + '%';
    this.requestDraw();
  }
  fit(ns = this.graph?.nodes, follow = false) {
    const { w, h } = size(this.mobile),
      r = this.canvas.getBoundingClientRect();
    if (!ns?.length || !r.width || !r.height) return;
    const loX = Math.min(...ns.map(n => n.x)),
      hiX = Math.max(...ns.map(n => n.x + w));
    const loY = Math.min(...ns.map(n => n.y)),
      hiY = Math.max(...ns.map(n => n.y + h));
    const side = follow ? 22 : this.mobile ? 17 : 40,
      top = follow ? 50 : this.mobile ? 34 : 65,
      bottom = follow ? 50 : this.mobile ? 56 : 78;
    const maxZoom = follow ? (this.mobile ? 1 : 1.12) : this.mobile ? 1.05 : 1.35;
    const k = clamp(
      Math.min((r.width - 2 * side) / (hiX - loX), (r.height - top - bottom) / (hiY - loY), maxZoom),
      0.22,
      1.5
    );
    this.view = {
      x: (r.width - (hiX - loX) * k) / 2 - loX * k,
      y: top + (r.height - top - bottom - (hiY - loY) * k) / 2 - loY * k,
      k,
    };
    this.fitted = follow ? null : this.view;
    this.transform();
  }
  zoom(factor, p = { x: this.canvas.clientWidth / 2, y: this.canvas.clientHeight / 2 }) {
    const w = this.world(p),
      k = clamp(this.view.k * factor, 0.22, 2.7);
    this.view = { x: p.x - w.x * k, y: p.y - w.y * k, k };
    this.transform();
  }
  requestDraw() {
    if (
      !this.suspended &&
      !this.session.signal.aborted &&
      !this.covered &&
      !this.offscreen &&
      !document.hidden &&
      !this.frame
    )
      this.frame = requestAnimationFrame(t => {
        this.frame = 0;
        drawBoard(this, t);
      });
  }
  draftPath(g) {
    const fixed = port(this.graph.byId.get(g.origin.id), g.origin.dir, this.mobile, g.origin.key);
    const loose = g.match
      ? port(this.graph.byId.get(g.match.id), g.match.dir, this.mobile, g.match.key)
      : g.point;
    const bends = g.replaceId ? this.graph.edges.find(e => e.id === g.replaceId)?.points || [] : [];
    const points = g.origin.dir === 'out' ? [fixed, ...bends, loose] : [loose, ...bends, fixed];
    return points
      .slice(1)
      .map((p, i) => {
        const d = curve(points[i], p, this.mobile);
        return i ? d.replace(/^M/, 'L') : d;
      })
      .join(' ');
  }
  setTool(tool) {
    if (this.tool === 'play') this.playground.leave();
    this.cancelGesture();
    this.tool = tool;
    this.canvas.dataset.tool = tool;
    this.edit.clearMulti();
    if (this.graph) this.positions();
    for (const id of ['select', 'multi', 'pan', 'cut']) {
      const b = $('tool-' + id);
      b.classList.toggle('active', id === tool);
      b.setAttribute('aria-pressed', String(id === tool));
    }
    this.requestDraw();
  }
  adjusted() {
    this.cancelGesture();
    this.physicsGraph = { id: this.physicsGraph.id + 1 };
    this.requestDraw();
  }
  refreshHistory() {
    $('undo').disabled = !this.back.length || this.busy;
    $('redo').disabled = !this.forward.length || this.busy;
  }
  historyEntry(data) {
    return {
      data,
      view: { ...this.view },
      width: this.canvas.clientWidth,
      height: this.canvas.clientHeight,
      scene: this.autosave?.scene,
      copy: this.autosave?.copy,
    };
  }
  visibleBounds(nodes) {
    const { w, h } = size(this.mobile),
      { x, y, k } = this.view;
    return nodes.every(
      n =>
        x + n.x * k >= 0 &&
        y + n.y * k >= 0 &&
        x + (n.x + w) * k <= this.canvas.clientWidth &&
        y + (n.y + h) * k <= this.canvas.clientHeight
    );
  }
  remember(before) {
    this.back.push(this.historyEntry(before));
    if (this.back.length > 50) this.back.shift();
    this.forward = [];
    this.persistentEdit = true;
    this.refreshHistory();
    this.subflows?.statusChanged();
    this.autosave?.changed();
  }
  async install(next, msg, before = null, fit = false, previousPositions = null, removed = null) {
    if (this.busy || this.session.signal.aborted || this.refund?.editLocked()) return false;
    this.busy = true;
    this.refreshHistory();
    try {
      const reframe =
        previousPositions && this.visibleBounds(previousPositions.nodes) && !this.visibleBounds(next.nodes);
      const graph = await buildGraph(next);
      if (this.session.signal.aborted) return false;
      this.effects.graphChanged(next, removed);
      this.playground.reset();
      this.lab?.stop();
      this.graph = graph;
      this.layout = null;
      this.edit.clearMulti();
      this.connections.dismissDrop();
      if (previousPositions && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
        const changed = previousPositions.nodes.filter(p => {
          const n = graph.byId.get(p.id);
          return n && (n.x !== p.x || n.y !== p.y);
        });
        if (changed.length)
          this.layout = {
            positions: new Map(changed.map(p => [p.id, p])),
            start: performance.now(),
            progress: 0,
          };
      }
      if (before) this.remember(before);
      if (!graph.byId.has(this.selected)) this.selected = null;
      this.selectedEdge = null;
      this.hoverEdge = null;
      this.pending = null;
      this.replug = null;
      this.knot = null;
      this.physicsGraph = { id: this.physicsGraph.id + 1 };
      mountGraph(this);
      this.refund?.syncGraph();
      this.studio?.graphChanged();
      if (fit || reframe) this.fit();
      this.notify(msg);
      return true;
    } catch (e) {
      this.notify(e.message);
      return false;
    } finally {
      this.busy = false;
      if (!this.session.signal.aborted) this.refreshHistory();
      // 在手机侧栏添加节点时画布可能在屏外，工具栏状态不能依赖下一帧绘制。
      if (!this.session.signal.aborted && this.offscreen && this.graph) this.edit.refresh();
    }
  }
  async undo(redo = false) {
    if (this.busy) return;
    this.cancelGesture();
    const src = redo ? this.forward : this.back,
      dst = redo ? this.back : this.forward;
    if (!src.length) return;
    const current = this.historyEntry(snapshot(this.graph)),
      next = src[src.length - 1];
    const switchScene =
      next.scene &&
      (next.scene !== this.autosave?.scene || next.copy !== this.autosave?.copy || next.location);
    const ok = switchScene
      ? await this.autosave.open(next.scene, () => next.data, redo ? '已重做' : '已撤销', { entry: next })
      : await this.install(next.data, redo ? '已重做' : '已撤销');
    if (ok) {
      src.pop();
      dst.push(current);
      this.back = redo ? dst : src;
      this.forward = redo ? src : dst;
      if (next.width === this.canvas.clientWidth && next.height === this.canvas.clientHeight) {
        this.view = { ...next.view };
        this.transform();
      } else this.fit();
      this.refreshHistory();
      this.autosave?.changed();
    }
  }
  reset() {
    if (this.busy) return;
    this.cancelGesture();
    return this.install(example(this.mobile), '已还原示例，可撤销', snapshot(this.graph), true);
  }
  add(type = 'ask') {
    if (this.busy || this.refund?.editLocked()) return;
    this.cancelGesture();
    const before = snapshot(this.graph),
      { w, h } = size(this.mobile);
    const coord = this.world({ x: this.canvas.clientWidth * 0.55, y: this.canvas.clientHeight * 0.65 });
    let x = coord.x - w / 2,
      y = coord.y - h / 2;
    for (
      let i = 0;
      i < 14 && before.nodes.some(n => Math.abs(n.x - x) < w * 0.68 && Math.abs(n.y - y) < h * 0.8);
      i++
    ) {
      x += i % 2 ? -(w * 0.54) : w * 0.8;
      y += h * 0.53;
    }
    const id = uid(type),
      next = { ...before, nodes: [...before.nodes, { id, type, x, y }] };
    this.selected = id;
    return this.install(next, '已添加游离的' + types[type].title, before, true);
  }
  cancelGesture(clearPointers = true) {
    $('wire-feedback').hidden = true;
    this.lastSubflowTap = null;
    this.connections.dismissDrop();
    this.playground.cancel();
    const g = this.gesture;
    if (g?.type === 'node' && this.graph) {
      const n = this.graph.byId.get(g.id);
      if (n) {
        n.x = g.x;
        n.y = g.y;
      }
    }
    if (g?.type === 'knot')
      g.edge.points.splice(
        0,
        g.edge.points.length,
        ...structuredClone(g.before.edges.find(e => e.id === g.edge.id).points)
      );
    this.gesture = null;
    this.pending = null;
    this.replug = null;
    this.canvas.classList.remove('drag-pan');
    if (clearPointers) this.pointers.clear();
    if (this.graph) this.positions();
    this.requestDraw();
  }
}
