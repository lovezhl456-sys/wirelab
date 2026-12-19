import { routedPath } from './routing.js';
import { svg, size, port, curve, cableBase, distance, clamp } from './geometry.js';
import { startWires, wireOf, hang, endWires, stepWires } from '../../vendor/aemotion-physics.js';
import { L } from '../../vendor/physics-host.js';

const midpoint = path => path.getPointAtLength(path.getTotalLength() / 2);
export function drawBoard(board, time) {
  if (
    board.suspended ||
    board.session.signal.aborted ||
    !board.graph ||
    board.covered ||
    board.offscreen ||
    document.hidden
  )
    return;
  board.playground.physics(time);
  if (board.layout) {
    const t = clamp((time - board.layout.start) / 240, 0, 1);
    board.layout.progress = 1 - (1 - t) ** 3;
    if (t >= 1) board.layout = null;
    else board.requestDraw();
    board.positions();
  }
  const o = board.options,
    smart = o.routing && o.routing !== 'soft',
    physics = !smart && !board.reducedMotion.matches && o.mode === 'spring' && o.enabled.spring;
  if (physics) {
    L.physicsProfile = o.profile;
    L.physicsAmount = o.amount;
    stepWires(Math.min(0.06, (time - board.lastTime) / 1000));
    startWires(board.physicsGraph, false);
  }
  board.lastTime = time;
  board.canvas.classList.toggle('playing', o.play);
  board.canvas.classList.toggle('dash-style', o.extra === 'dash');
  const { w, h } = size(board.mobile);
  const boxes = smart
    ? board.graph.nodes.map(n => {
        const p = board.displayed(n);
        return { id: n.id, l: p.x, r: p.x + w, t: p.y, b: p.y + h };
      })
    : [];
  const moved = [];
  if (board.lastObstacles && smart)
    boxes.forEach((rect, i) => {
      const old = board.lastObstacles[i];
      if (old && (old.l !== rect.l || old.t !== rect.t || old.r !== rect.r || old.b !== rect.b))
        moved.push(old, rect);
    });
  board.lastObstacles = smart ? boxes : null;
  const trace = o.extra === 'trace' ? board.hoverNode || board.selected : null;
  for (const e of board.graph.edges) {
    const v = board.edgeViews.get(e.id),
      a = port(board.displayed(board.graph.byId.get(e.from)), 'out', board.mobile, e.fromPort),
      b = port(board.displayed(board.graph.byId.get(e.to)), 'in', board.mobile);
    const anchors = [a, ...(e.points || []), b];
    v.spans ??= [];
    v.spans.length = anchors.length - 1;
    const commands = [];
    for (let i = 0; i < anchors.length - 1; i++) {
      const left = anchors[i],
        right = anchors[i + 1],
        coords = [
          left.x,
          left.y,
          right.x,
          right.y,
          left.side,
          right.side,
          board.mobile,
          smart ? o.routing : physics ? 'spring' : 'curve',
        ].join(',');
      let span = v.spans[i];
      const area = span?.bounds;
      if (
        span?.coords !== coords ||
        (area && moved.some(r => r.l <= area.r && r.r >= area.l && r.t <= area.b && r.b >= area.t))
      ) {
        span = v.spans[i] = { coords, key: span?.key ?? ++board.key };
        if (smart) {
          const start = i === 0 ? a.side || (board.mobile ? 'bottom' : 'right') : null;
          const end = i === anchors.length - 2 ? b.side || (board.mobile ? 'top' : 'left') : null;
          span.bounds = {};
          span.original = routedPath(left, right, boxes, o.routing, start, end, e.from, e.to, span.bounds);
        } else if (physics) {
          span.base = cableBase(left, right, board.mobile);
          span.original = span.base.d;
        } else span.original = curve(left, right, board.mobile);
      }
      let shape = span.original;
      if (physics) {
        const wire = wireOf(span.key);
        if (wire) {
          hang(wire, span.base);
          shape = span.base.d;
        }
      }
      span.shape = shape;
      commands.push(i ? shape.replace(/^M/, 'L') : shape);
    }
    const d = commands.join(' ');
    if (v.drawn !== d) {
      for (const p of v.paths) p.setAttribute('d', d);
      v.drawn = d;
      if (v.breakMark) board.edgeBreaks.position(v);
    }
    const traced = !!trace && (e.from === trace || e.to === trace);
    flowArrow(board, v, e, !!(traced || o.play));
    v.group.classList.toggle('trace', traced);
    v.group.classList.toggle('dim', !!trace && !traced);
    v.group.classList.toggle('rewiring', (board.replug?.id || board.gesture?.replaceId) === e.id);
    v.group.classList.toggle('chosen', board.selectedEdge === e.id || board.edit.multiEdges.has(e.id));
    v.group.classList.toggle('target', board.gesture?.candidate === e.id);
    v.group.classList.toggle('cut', !!board.gesture?.cutIds?.has(e.id));
  }
  if (physics) endWires();
  board.lab?.syncSelection();
  drawOverlay(board);
  drawPlus(board);
  board.edit.refresh();
  board.effects.schedule();
  board.playground.paint(time);
  board.studio?.paint(time);
}
function flowArrow(board, v, e, visible) {
  const reduced = board.reducedMotion.matches;
  if (!visible || (v.arrow && v.arrowStatic !== reduced)) {
    v.arrow?.remove();
    v.arrow = null;
    v.staticPath = null;
  }
  if (!visible) return;
  if (!v.arrow) {
    const mark = svg('g', { class: 'flow-arrow', 'pointer-events': 'none' });
    mark.append(svg('path', { d: 'M-6 -3.5 L4 0 L-6 3.5 L-3.5 0 Z', fill: 'var(--wire)' }));
    v.arrow = mark;
    v.arrowStatic = reduced;
    v.group.insertBefore(mark, v.paths[3]);
    if (!reduced) {
      const motion = svg('animateMotion', {
        dur: Math.max(0.7, v.body.getTotalLength() / 105) + 's',
        repeatCount: 'indefinite',
        rotate: 'auto',
        begin: 'indefinite',
      });
      motion.append(svg('mpath', { href: '#path-' + e.id }));
      mark.append(motion);
      motion.beginElement();
    }
  }
  if (reduced && v.staticPath !== v.drawn) {
    const half = v.body.getTotalLength() / 2,
      p = v.body.getPointAtLength(half),
      q = v.body.getPointAtLength(half + 1);
    v.arrow.setAttribute(
      'transform',
      'translate(' + p.x + ' ' + p.y + ') rotate(' + (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI + ')'
    );
    v.staticPath = v.drawn;
  }
}
function drawPlus(board) {
  const id = board.hoverEdge || board.selectedEdge,
    v = board.edgeViews.get(id);
  const visible =
    v &&
    !board.replug &&
    board.knot == null &&
    !board.gesture &&
    !board.pending &&
    (board.options.extra === 'plus' || (board.options.mode === 'insert' && board.options.enabled.insert));
  board.plus.style.display = visible ? '' : 'none';
  if (visible) {
    const p = midpoint(v.body);
    board.plus.dataset.edge = id;
    board.plus.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')');
  }
}
function markOverlay(board, name, element) {
  board.overlayMarks ??= new Map();
  const old = board.overlayMarks.get(name);
  if (old === element) return;
  old?.classList.remove(name);
  element?.classList.add(name);
  board.overlayMarks.set(name, element);
}
function drawOverlay(board) {
  if (board.drafts.firstChild) board.drafts.replaceChildren();
  const g = board.gesture;
  const portEl = p =>
    p && board.nodeViews.get(p.id)?.querySelector('.port[data-key="' + CSS.escape(p.key || p.dir) + '"]');
  markOverlay(board, 'over-edge', g?.candidate && board.nodeViews.get(g.id));
  markOverlay(board, 'matched', portEl(g?.match));
  markOverlay(board, 'rejected-port', portEl(g?.rejected));
  markOverlay(board, 'pending', portEl(g?.origin || board.pending));
  if (!g) return;
  const line = (a, b, style = '') =>
    board.drafts.append(svg('path', { class: 'preview-path ' + style, d: curve(a, b, board.mobile) }));
  if (g.type === 'box' && g.moved) {
    board.drafts.append(
      svg('rect', {
        class: 'selection-box',
        x: Math.min(g.anchor.x, g.point.x),
        y: Math.min(g.anchor.y, g.point.y),
        width: Math.abs(g.point.x - g.anchor.x),
        height: Math.abs(g.point.y - g.anchor.y),
      })
    );
  } else if (g.type === 'wire') {
    const end = g.match
      ? port(board.graph.byId.get(g.match.id), g.match.dir, board.mobile, g.match.key)
      : g.point;
    board.drafts.append(
      svg('path', { class: 'preview-path' + (g.issue ? ' rejected' : ''), d: board.draftPath(g) })
    );
    if (g.match) {
      board.drafts.append(
        svg('circle', {
          class: 'snap-ring',
          cx: end.x,
          cy: end.y,
          r: Math.min(22, board.options.radius) / board.view.k,
        })
      );
      if (distance(g.point, end) > 9 / board.view.k) {
        board.drafts.append(
          svg('line', {
            x1: g.point.x,
            y1: g.point.y,
            x2: end.x,
            y2: end.y,
            stroke: 'var(--accent)',
            'stroke-width': 1,
            'stroke-dasharray': '2 3',
          })
        );
        board.drafts.append(svg('circle', { cx: g.point.x, cy: g.point.y, r: 2.5, fill: 'var(--accent)' }));
      }
    }
  } else if (g.type === 'node' && g.candidate) {
    const e = board.graph.edges.find(e => e.id === g.candidate),
      n = board.graph.byId.get(g.id);
    line(
      port(board.graph.byId.get(e.from), 'out', board.mobile, e.fromPort),
      port(n, 'in', board.mobile),
      'insert'
    );
    line(port(n, 'out', board.mobile), port(board.graph.byId.get(e.to), 'in', board.mobile), 'insert');
  } else if (g.type === 'node' && g.near) {
    line(
      port(board.graph.byId.get(g.near.from), 'out', board.mobile),
      port(board.graph.byId.get(g.near.to), 'in', board.mobile)
    );
  } else if (g.type === 'cut') {
    const d = g.points.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ');
    board.drafts.append(svg('path', { class: 'cut-path', d }));
  }
}
