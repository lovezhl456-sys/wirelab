import { stardust, cometTrails, merkabaBeads } from '../../../vendor/link-effects.js';
import { build, glove, clasp, shine } from '../../../vendor/gloves.js';
import { createArcPainter } from './electric-arc.js';
import { clamp, port, svg, measurePath, overlaps } from '../geometry.js';

// 对可见路径按弧长取样。形状保持不动时复用缓存，避免每颗粒子触发布局查询。
function sampledPath(element) {
  const { length, points: samples } = measurePath(element),
    steps = samples.length - 1;
  const path = {
    length,
    find(s, out) {
      const at = clamp((s * steps) / length, 0, steps),
        i = Math.min(steps - 1, Math.floor(at));
      const a = samples[i],
        b = samples[i + 1],
        dx = b.x - a.x,
        dy = b.y - a.y,
        unit = Math.hypot(dx, dy) || 1;
      out.set([a.x + dx * (at - i), a.y + dy * (at - i), dx / unit, dy / unit]);
    },
  };
  return { path, len: length, chain: length, u0: 0, local: t => t, within: t => t >= 0 && t <= 1 };
}

// 从被拖的一端断开时，让最强的一束火花落在松手位置。
function arcPath(segment, reverse) {
  const path = segment.path;
  if (!reverse) return path;
  return {
    length: path.length,
    find(s, out) {
      path.find(path.length - s, out);
      out[2] = -out[2];
      out[3] = -out[3];
    },
  };
}
const painters = { particles: stardust, crystal: merkabaBeads, comet: cometTrails };

const CLICK_DURATION = 720;

function segmentFor(view) {
  if (view.fxShape !== view.drawn) {
    view.fxShape = view.drawn;
    view.sample = sampledPath(view.body);
  }
  return view.sample;
}

function prepareLayer(canvas, ctx, w, h, dpr, view) {
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.resetTransform();
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(view.k * dpr, 0, 0, view.k * dpr, view.x * dpr, view.y * dpr);
}

export class Effects {
  constructor(board) {
    this.board = board;
    this.canvas = document.getElementById('particle-layer');
    this.arcCanvas = document.getElementById('arc-layer');
    this.arcCtx = this.arcCanvas.getContext('2d');
    this.pulses = new Map();
    this.pulseTimer = 0;
    this.hands = document.getElementById('hand-layer');
    this.ctx = this.canvas.getContext('2d');
    this.handCtx = this.hands.getContext('2d');
    this.shapes = build();
    this.arcs = new Map();
    this.discharges = new Map();
    this.seed = 0;
    this.frame = 0;
    this.phase = 0;
    this.last = 0;
    this.flash = -Infinity;
    board.session.signal.addEventListener(
      'abort',
      () => {
        cancelAnimationFrame(this.frame);
        clearTimeout(this.pulseTimer);
      },
      { once: true }
    );
  }
  schedule() {
    if (!this.frame && !document.hidden && !this.board.suspended && !this.board.session.signal.aborted)
      this.frame = requestAnimationFrame(t => {
        this.frame = 0;
        this.paint(t);
      });
  }
  painter(id) {
    if (!this.arcs.has(id)) this.arcs.set(id, createArcPainter(this.arcCtx, ++this.seed));
    return this.arcs.get(id);
  }
  graphChanged(next, removed) {
    const b = this.board,
      now = performance.now();
    for (const e of next.edges) this.discharges.delete(e.id);
    const ids = new Set(next.edges.map(e => e.id));
    for (const id of this.pulses.keys()) if (!ids.has(id)) this.pulses.delete(id);
    if (!removed || !b.options.arcEnabled || !b.options.arcStrength || b.reducedMotion.matches) return;
    for (const [id, v] of b.edgeViews) {
      if (ids.has(id) || !v.drawn) continue;
      const draft = removed.id === id;
      const shape = draft ? svg('path', { d: removed.d }) : v.body;
      const path = arcPath(sampledPath(shape), draft && removed.reverse);
      this.discharges.set(id, { path, start: now, draw: createArcPainter(this.arcCtx, ++this.seed) });
    }
    this.schedule();
  }
  pulseEdge(id) {
    if (
      !id ||
      !this.board.options.arcEnabled ||
      !this.board.options.arcStrength ||
      !this.board.edgeViews.has(id)
    )
      return;
    this.pulses.set(id, performance.now());
    this.schedule();
  }
  clearArcs() {
    this.discharges.clear();
    this.arcs.clear();
    this.pulses.clear();
    clearTimeout(this.pulseTimer);
    this.pulseTimer = 0;
    this.arcCanvas.hidden = true;
  }
  paintArcs(t, reduced, light) {
    const b = this.board,
      g = b.gesture,
      active = new Set();
    let firstExpiry = Infinity;
    for (const [id, start] of this.pulses) {
      if (t - start >= CLICK_DURATION) this.pulses.delete(id);
      else firstExpiry = Math.min(firstExpiry, start + CLICK_DURATION);
    }
    if (reduced && Number.isFinite(firstExpiry)) {
      clearTimeout(this.pulseTimer);
      this.pulseTimer = setTimeout(() => this.schedule(), Math.max(1, firstExpiry - performance.now() + 2));
    }
    const draw = (id, path, gain = 1) => {
      active.add(id);
      this.painter(id)(
        path,
        this.phase,
        t / 1000,
        -1,
        reduced,
        light,
        b.options.arcStrength,
        b.options.arcBranches,
        gain
      );
    };
    for (const e of b.graph.edges) {
      if (b.refund?.route.muted(e.id)) continue;
      const moving =
        g?.moved &&
        ((g.type === 'node' && (e.from === g.id || e.to === g.id)) ||
          (g.type === 'knot' && g.edge.id === e.id));
      const preview = b.options.play && b.options.fx === 'off';
      const start = this.pulses.get(e.id);
      if ((!moving && !preview && start === undefined) || g?.replaceId === e.id) continue;
      const v = b.edgeViews.get(e.id);
      if (!v?.drawn) continue;
      const gain = moving || preview || reduced ? 1 : clamp((CLICK_DURATION - (t - start)) / 220, 0, 1);
      draw(e.id, segmentFor(v).path, gain);
    }
    if (g?.type === 'wire' && g.moved) {
      const draft = b.drafts.querySelector('.preview-path');
      if (draft) {
        const d = draft.getAttribute('d');
        if (g.arcD !== d) {
          g.arcD = d;
          g.arcPath = arcPath(sampledPath(draft), g.origin.dir === 'in');
        }
        draw('draft', g.arcPath);
      }
    }
    for (const id of this.arcs.keys()) if (!active.has(id)) this.arcs.delete(id);
    for (const [id, ghost] of this.discharges) {
      const age = (t - ghost.start) / 1000;
      if (reduced || age >= 0.55 || b.refund?.route.muted(id)) {
        this.discharges.delete(id);
        continue;
      }
      ghost.draw(
        ghost.path,
        this.phase,
        t / 1000,
        Math.max(0, age),
        false,
        light,
        b.options.arcStrength,
        b.options.arcBranches
      );
    }
    return active.size + this.discharges.size > 0;
  }
  paint(t) {
    const board = this.board;
    if (!board.graph || board.suspended || board.covered || board.offscreen || document.hidden) {
      this.last = 0;
      return;
    }
    const reduced = board.reducedMotion.matches,
      style = board.options.fx;
    const dt = this.last ? Math.min(0.08, (t - this.last) / 1000) : 0;
    this.last = t;
    if (!reduced) this.phase += dt * board.options.speed;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(board.canvas.clientWidth * dpr),
      h = Math.round(board.canvas.clientHeight * dpr);
    const theme = document.documentElement.dataset.theme;
    let backgroundMoving = false;
    if (style !== 'off' && board.edgeViews.size) {
      if (theme !== this.theme) {
        this.theme = theme;
        const css = getComputedStyle(board.canvas);
        this.palette = Object.fromEntries(
          ['teal', 'blue', 'violet', 'amber'].map(tone => [tone, css.getPropertyValue('--' + tone).trim()])
        );
      }
      const margin = 32 / board.view.k,
        left = -board.view.x / board.view.k - margin,
        top = -board.view.y / board.view.k - margin;
      const right = left + board.canvas.clientWidth / board.view.k + 2 * margin,
        bottom = top + board.canvas.clientHeight / board.view.k + 2 * margin;
      for (const e of board.graph.edges) {
        if (board.refund?.route.muted(e.id)) continue;
        const v = board.edgeViews.get(e.id);
        if (!v?.drawn || !overlaps(measurePath(v.body).bounds, left, top, right, bottom)) continue;
        if (!backgroundMoving) {
          prepareLayer(this.canvas, this.ctx, w, h, dpr, board.view);
          backgroundMoving = true;
        }
        const s = segmentFor(v),
          primary = this.palette[e.tone] || this.palette.teal;
        s.pal = { primary, secondary: primary, accent: primary };
        const clock = {
          linkFlow: this.phase * 2 + (v.key % 11) * 0.82,
          linkPhase: this.phase * 2.5,
          linkDir: 1,
        };
        this.ctx.save();
        painters[style](this.ctx, s, clock);
        this.ctx.restore();
      }
    }
    this.canvas.hidden = !backgroundMoving;
    let arcMoving = false;
    const active = board.gesture?.moved && ['node', 'wire', 'knot'].includes(board.gesture.type);
    if (
      board.options.arcEnabled &&
      board.options.arcStrength > 0 &&
      (active || this.pulses.size || this.discharges.size || (board.options.play && style === 'off'))
    ) {
      prepareLayer(this.arcCanvas, this.arcCtx, w, h, dpr, board.view);
      arcMoving = this.paintArcs(t, reduced, theme === 'light');
    } else if (this.arcs.size || this.pulses.size || this.discharges.size) {
      this.clearArcs();
    }
    this.arcCanvas.hidden = !arcMoving;
    const handMoving = this.paintHands(t, reduced);
    if (!reduced && (backgroundMoving || arcMoving || handMoving)) this.schedule();
  }
  paintHands(time, reduced) {
    const b = this.board,
      g = b.gesture || this.preview,
      layer = this.hands;
    if (!b.options.handshake || g?.type !== 'wire' || !g.moved) {
      layer.hidden = true;
      this.lock = null;
      layer.dataset.stage = 'idle';
      return false;
    }
    const { k, x, y } = b.view,
      origin = port(b.graph.byId.get(g.origin.id), g.origin.dir, b.mobile, g.origin.key);
    const candidate = g.match || g.approach;
    const end = candidate
      ? port(b.graph.byId.get(candidate.id), candidate.dir, b.mobile, candidate.key)
      : null;
    const p = g.point,
      turn = end ? Math.atan2(end.y - p.y, end.x - p.x) : Math.atan2(p.y - origin.y, p.x - origin.x);
    const d = end ? Math.hypot(end.x - p.x, end.y - p.y) * k : 0;
    const half = 128,
      ratio = Math.min(devicePixelRatio || 1, 2);
    if (layer.width !== Math.round(2 * half * ratio)) {
      layer.width = layer.height = Math.round(2 * half * ratio);
    }
    layer.hidden = false;
    layer.style.transform = 'translate(' + (x + p.x * k - half) + 'px,' + (y + p.y * k - half) + 'px)';
    const ctx = this.handCtx;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, 256, 256);
    ctx.translate(half, half);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const tint = '#6edfc6',
      unit = b.mobile ? 0.73 : 0.83;
    if (g.match) {
      const id = g.match.id + g.match.dir + g.match.key;
      if (this.lock !== id) {
        if (time - this.flash > 350) this.flash = time;
        this.lock = id;
      }
      const off = Math.min(d / 2, 22);
      const cx = Math.cos(turn) * off,
        cy = Math.sin(turn) * off;
      if (!reduced)
        shine(
          ctx,
          cx,
          cy,
          unit,
          Math.min(1, (time - this.flash) / 680),
          tint,
          document.documentElement.dataset.theme !== 'light'
        );
      clasp(ctx, this.shapes, cx, cy, turn, unit, Math.cos(turn) < 0, tint, (d - off) / unit);
      layer.dataset.stage = 'clasp';
      return !reduced && time - this.flash < 680;
    }
    this.lock = null;
    // 尚未握住时保留两只独立手套，指尖接近兼容端口才合拢。
    const handScale = end ? Math.min(unit, d / 76) : unit;
    glove(
      ctx,
      this.shapes,
      false,
      0,
      0,
      turn + (end || reduced ? 0 : 0.12 * Math.sin(time / 230)),
      handScale,
      tint
    );
    if (end) {
      const stretch = Math.min(20, Math.max(0, (d - 70) * 0.24));
      glove(
        ctx,
        this.shapes,
        true,
        Math.cos(turn) * (d - stretch),
        Math.sin(turn) * (d - stretch),
        turn + Math.PI,
        handScale,
        '#bbabff',
        stretch / handScale
      );
    }
    layer.dataset.stage = end ? 'reach' : 'drag';
    return !end && !reduced;
  }
}
