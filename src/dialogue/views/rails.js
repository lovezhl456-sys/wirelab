const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const receivers = { write: 'memory', read: 'executor', feedback: 'planner' };

function roundedRail(corners) {
  const points = [corners[0]];
  for (let i = 1; i < corners.length - 1; i++) {
    const before = corners[i - 1],
      corner = corners[i],
      after = corners[i + 1];
    const incoming = distance(corner, before),
      outgoing = distance(corner, after);
    if (!incoming || !outgoing) {
      points.push(corner);
      continue;
    }
    const radius = Math.min(12, incoming / 2, outgoing / 2);
    const start = mix(corner, before, radius / incoming),
      end = mix(corner, after, radius / outgoing);
    points.push(start);
    for (let step = 1; step <= 6; step++) {
      const t = step / 6;
      points.push(mix(mix(start, corner, t), mix(corner, end, t), t));
    }
  }
  points.push(corners.at(-1));
  const path = new Path2D(),
    offsets = [0];
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    path.lineTo(points[i].x, points[i].y);
    offsets.push(offsets[i - 1] + distance(points[i - 1], points[i]));
  }
  return { path, points, offsets, length: offsets.at(-1) };
}

function along(rail, fraction) {
  const target = rail.length * Math.max(0, Math.min(1, fraction));
  let index = rail.offsets.findIndex((offset, i) => i > 0 && offset >= target);
  if (index < 1) index = rail.points.length - 1;
  const a = rail.points[index - 1],
    b = rail.points[index],
    span = rail.offsets[index] - rail.offsets[index - 1];
  return {
    ...mix(a, b, span ? (target - rail.offsets[index - 1]) / span : 0),
    angle: Math.atan2(b.y - a.y, b.x - a.x),
  };
}

function segmentDistance(point, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const ratio = ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy);
  return distance(point, mix(a, b, Math.min(1, Math.max(0, ratio || 0))));
}

export class DialogueRails {
  constructor(canvas, nodes, buttons, onSelect, signal) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.stage = canvas.parentElement;
    this.nodes = nodes;
    this.buttons = buttons;
    this.frame = 0;
    if (!this.context) return;
    const refresh = () => {
      this.dirty = true;
      this.drawSoon();
    };
    const resize = new ResizeObserver(refresh),
      theme = new MutationObserver(refresh);
    resize.observe(this.stage);
    theme.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    signal?.addEventListener(
      'abort',
      () => {
        resize.disconnect();
        theme.disconnect();
        cancelAnimationFrame(this.frame);
      },
      { once: true }
    );
    canvas.addEventListener('pointermove', event => {
      if (event.pointerType === 'mouse') this.highlight(this.hit(event, 11));
    });
    canvas.addEventListener('pointerleave', () => this.highlight(null));
    canvas.addEventListener('click', event => {
      const edge = this.hit(event, event.pointerType === 'touch' ? 16 : 11);
      if (edge) onSelect(edge);
    });
    for (const [key, button] of buttons) {
      button.addEventListener('pointerenter', () => this.highlight(key));
      button.addEventListener('pointerleave', () => this.highlight(null));
      button.addEventListener('focus', () => this.highlight(key));
      button.addEventListener('blur', () => this.highlight(null));
    }
  }
  measure() {
    const bounds = this.stage.getBoundingClientRect();
    if (!bounds.width || !bounds.height) {
      this.rails = null;
      return;
    }
    this.width = bounds.width;
    this.height = bounds.height;
    const scale = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(bounds.width * scale);
    this.canvas.height = Math.round(bounds.height * scale);
    this.context.setTransform(scale, 0, 0, scale, 0, 0);
    const box = key => {
      const node = this.nodes.get(key).getBoundingClientRect();
      return {
        x: node.left - bounds.left + node.width / 2,
        y: node.top - bounds.top,
        width: node.width,
        height: node.height,
      };
    };
    const p = box('planner'),
      m = box('memory'),
      e = box('executor');
    const spacing = Math.min(43, m.width * 0.24);
    const writeFrom = { x: p.x, y: p.y + p.height },
      writeTo = { x: m.x - spacing, y: m.y };
    const readFrom = { x: m.x + spacing, y: m.y },
      readTo = { x: e.x, y: e.y + e.height };
    const lane = writeFrom.y + (m.y - writeFrom.y) * 0.42,
      feedbackY = 22;
    this.rails = new Map([
      ['write', roundedRail([writeFrom, { x: writeFrom.x, y: lane }, { x: writeTo.x, y: lane }, writeTo])],
      ['read', roundedRail([readFrom, { x: readFrom.x, y: lane }, { x: readTo.x, y: lane }, readTo])],
      [
        'feedback',
        roundedRail([
          { x: e.x, y: e.y },
          { x: e.x, y: feedbackY },
          { x: p.x, y: feedbackY },
          { x: p.x, y: p.y },
        ]),
      ],
    ]);
    const style = getComputedStyle(this.stage);
    this.colors = new Map(
      [...this.rails.keys()].map(key => [key, style.getPropertyValue('--graph-' + key).trim()])
    );
    this.place('write', (writeFrom.x + writeTo.x) / 2, lane - 8);
    this.place('read', (readFrom.x + readTo.x) / 2, lane - 8);
    this.place('feedback', (e.x + p.x) / 2, feedbackY);
    this.dirty = false;
  }
  place(key, x, y) {
    const style = this.buttons.get(key).style;
    style.setProperty('--wire-x', x + 'px');
    style.setProperty('--wire-y', y + 'px');
  }
  hit(event, radius) {
    const bounds = this.canvas.getBoundingClientRect();
    const point = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    let nearest = null,
      limit = radius;
    for (const [key, { points }] of this.rails || []) {
      for (let i = 1; i < points.length; i++) {
        const gap = segmentDistance(point, points[i - 1], points[i]);
        if (gap < limit) {
          nearest = key;
          limit = gap;
        }
      }
    }
    return nearest;
  }
  highlight(edge) {
    if (this.hovered === edge) return;
    this.buttons.get(this.hovered)?.removeAttribute('data-hover');
    this.hovered = edge;
    if (edge) this.buttons.get(edge).dataset.hover = 'true';
    this.canvas.style.cursor = edge ? 'pointer' : '';
    this.drawSoon();
  }
  begin(edge, duration, reduced) {
    this.end();
    this.signal = { edge, duration, reduced, start: performance.now() };
    if (reduced) this.nodes.get(receivers[edge]).dataset.signal = 'arrive';
    this.drawSoon();
  }
  end() {
    if (this.signal) this.nodes.get(receivers[this.signal.edge]).removeAttribute('data-signal');
    this.signal = null;
    this.drawSoon();
  }
  drawSoon() {
    if (!this.context || this.frame) return;
    this.frame = requestAnimationFrame(now => {
      this.frame = 0;
      this.draw(now);
    });
  }
  draw(now) {
    if (this.dirty || !this.rails) this.measure();
    if (!this.rails) return;
    const ctx = this.context,
      signal = this.signal;
    const progress = signal ? Math.min(1, (now - signal.start) / signal.duration) : 0;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const [key, rail] of this.rails) {
      const button = this.buttons.get(key),
        color = this.colors.get(key);
      const active = signal?.edge === key;
      const highlighted = active || this.hovered === key || button.getAttribute('aria-expanded') === 'true';
      const observed = button.dataset.observed === 'true';
      this.stroke(rail.path, color, highlighted ? 11 : 7, highlighted ? 0.2 : 0.085);
      const alpha = highlighted ? 0.95 : observed ? 0.73 : 0.42;
      this.stroke(rail.path, color, highlighted ? 1.9 : 1.35, alpha, key === 'feedback' ? [4, 5] : []);
      this.arrow(along(rail, key === 'feedback' ? 0.29 : 0.77), color, alpha);
      this.port(rail.points[0], color, alpha);
      this.port(rail.points.at(-1), color, alpha);
      if (active && !signal.reduced) this.drawSignal(rail, color, progress);
    }
    ctx.globalAlpha = 1;
    if (signal && !signal.reduced && progress < 1) this.drawSoon();
  }
  stroke(path, color, width, alpha, dashes = []) {
    const ctx = this.context;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.globalAlpha = alpha;
    ctx.setLineDash(dashes);
    ctx.stroke(path);
    ctx.setLineDash([]);
  }
  arrow(point, color, alpha) {
    const ctx = this.context;
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(point.angle);
    ctx.beginPath();
    ctx.moveTo(-4, -3);
    ctx.lineTo(0, 0);
    ctx.lineTo(-4, 3);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = alpha;
    ctx.stroke();
    ctx.restore();
  }
  port(point, color, alpha) {
    const ctx = this.context;
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 2.2, 0, Math.PI * 2);
    ctx.globalAlpha = alpha;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha * 0.47;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 5.1, 0, Math.PI * 2);
    ctx.stroke();
  }
  drawSignal(rail, color, progress) {
    const ctx = this.context,
      t = Math.max(0, Math.min(1, progress / 0.82));
    const head = along(rail, t),
      fade = progress > 0.82 ? 1 - (progress - 0.82) / 0.18 : 1;
    const tail = Math.min(34, rail.length * 0.42);
    for (let i = 9; i >= 0; i--) {
      const offset = t - (i * tail) / (9 * rail.length);
      if (offset < 0) continue;
      const point = along(rail, offset);
      ctx.globalAlpha = (1 - i / 10) * Math.max(0, fade);
      ctx.fillStyle = i === 0 ? '#ffffff' : color;
      ctx.shadowColor = color;
      ctx.shadowBlur = i < 2 ? 12 : 4;
      ctx.beginPath();
      ctx.arc(point.x, point.y, i === 0 ? 3.5 : 2.4 - i * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    if (progress >= 0.78) {
      const receiver = this.nodes.get(receivers[this.signal.edge]);
      if (receiver.dataset.signal !== 'arrive') receiver.dataset.signal = 'arrive';
      const burst = (progress - 0.78) / 0.22;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = Math.max(0, 1 - burst);
      ctx.beginPath();
      ctx.arc(head.x, head.y, 5 + burst * 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha *= 0.42;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 8 + burst * 19, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}
