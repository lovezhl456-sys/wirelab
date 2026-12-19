import { example } from '../workflow/graph.js';
import { nearestPoint, endpoint } from './geometry.js';
import { onWake } from '../../vendor/physics-host.js';

// 监听器由本次挂载拥有，切课时停止观察画布和调度动画。
export function bindCanvasEvents(board) {
  const { signal } = board.session;
  board.reducedMotion = matchMedia('(prefers-reduced-motion:reduce)');
  board.reducedMotion.addEventListener('change', () => board.requestDraw(), { signal });
  window.addEventListener(
    'blur',
    () => {
      if (!board.suspended && (!board.guided || board.gesture)) board.cancelGesture();
    },
    { signal }
  );
  board.canvas.addEventListener('contextmenu', event => {
    if (board.tool === 'play') {
      event.preventDefault();
      return;
    }
    const edge = event.target.closest('.edge'),
      node = event.target.closest('.node');
    if (!edge && !node) return;
    event.preventDefault();
    board.cancelGesture();
    board.selected = node?.dataset.id;
    board.selectedEdge = edge?.dataset.edge;
    board.knot = null;
    board.canvas.focus({ preventScroll: true });
    board.positions();
    board.requestDraw();
  });
  board.canvas.addEventListener('dblclick', event => {
    if (!board.selectedEdge || board.tool !== 'select' || event.target.closest('button,.edit-knob,.node'))
      return;
    const p = board.world(board.screenPoint(event)),
      path = board.edgeViews.get(board.selectedEdge)?.body;
    if (path && nearestPoint(path, p).distance * board.view.k < 12) board.edit.act('bend', p);
  });
  const wake = () => onWake(() => board.requestDraw());
  wake();
  for (const [type, handler] of [
    ['pointerdown', 'down'],
    ['pointermove', 'move'],
    ['pointerup', 'up'],
    ['pointercancel', 'cancelPointer'],
  ]) {
    board.canvas.addEventListener(type, e => board.input[handler](e));
  }
  board.canvas.addEventListener('pointerleave', () => {
    if (!board.gesture) {
      board.hoverNode = null;
      if (!board.hoverPlus) board.hoverEdge = null;
      board.requestDraw();
    }
  });
  board.canvas.addEventListener(
    'wheel',
    e => {
      e.preventDefault();
      if (board.gesture) return;
      const point = board.screenPoint(e);
      if (e.ctrlKey || e.metaKey || (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)))
        board.zoom(Math.exp(-e.deltaY * 0.002), point);
      else {
        board.view = {
          ...board.view,
          x: board.view.x - (e.deltaX || e.deltaY),
          y: board.view.y - (e.shiftKey ? 0 : e.deltaY),
        };
        board.transform();
      }
    },
    { passive: false }
  );
  board.canvas.addEventListener('click', e => {
    if (e.target.closest('.subflow-open')) {
      const id = e.target.closest('.node')?.dataset.id || board.selected;
      if (board.tool === 'select') board.lab?.enter(id);
      return;
    }
    if (board.tool === 'play') {
      const n = e.target.closest('.node-content');
      if (n && e.detail === 0) board.playground.keyboard(board.graph.byId.get(n.closest('.node').dataset.id));
      return;
    }
    const p = e.target.closest('.port');
    if (p && e.detail === 0) {
      board.connections.tapPort(endpoint(p));
      return;
    }
    if (e.detail === 0 && e.target.closest('.node-content')) {
      board.selected = e.target.closest('.node').dataset.id;
      board.selectedEdge = board.knot = null;
      board.refund?.inspector.select(board.selected);
      board.positions();
      board.requestDraw();
      return;
    }
    if (e.target.closest('.wire-plus')) board.connections.insertByButton();
  });
  board.canvas.addEventListener('keydown', e => board.input.keydown(e));
  const observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (board.suspended || !board.graph || !width || !height) return;
    const old = board.canvasSize,
      mobile = matchMedia('(max-width:700px)').matches,
      changed = mobile !== board.mobile;
    if (!changed && old?.width === width && old.height === height) return;
    board.canvasSize = { width, height };
    if (board.gesture) board.cancelGesture();
    if (changed) {
      board.mobile = mobile;
      if (!board.persistentEdit) {
        const seeds = example(mobile).nodes;
        for (const n of board.graph.nodes) {
          const seed = seeds.find(x => x.id === n.id);
          if (seed) {
            n.x = seed.x;
            n.y = seed.y;
          }
        }
      }
      board.physicsGraph = { id: board.physicsGraph.id + 1 };
    }
    if (changed || !old || board.fitted === board.view) board.fit();
    else {
      board.view = {
        ...board.view,
        x: board.view.x + (width - old.width) / 2,
        y: board.view.y + (height - old.height) / 2,
      };
      board.transform();
    }
    board.refund?.follow();
  });
  observer.observe(board.canvas);
  const visibility = new IntersectionObserver(([entry]) => {
    board.offscreen = !entry.isIntersecting;
    board.requestDraw();
  });
  visibility.observe(board.canvas);
  document.addEventListener('visibilitychange', () => board.requestDraw(), { signal });
  signal.addEventListener(
    'abort',
    () => {
      observer.disconnect();
      visibility.disconnect();
      cancelAnimationFrame(board.frame);
      clearTimeout(board.flashTimer);
      onWake(() => {});
    },
    { once: true }
  );
  // 从练习返回时，把物理引擎的帧请求重新交给原画布。
  return wake;
}
