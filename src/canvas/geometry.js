import { slotFraction } from '../workflow/node-types.js';
import { getBezierPath } from '../../vendor/xy-bezier.js';

export const NS = 'http://www.w3.org/2000/svg';
export const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function svg(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}
export function size(mobile) {
  return mobile ? { w: 132, h: 57 } : { w: 154, h: 68 };
}
export function port(n, dir, mobile, key = 'out', defaultSide) {
  const { w, h } = size(mobile);
  const slot = dir === 'out' ? slotFraction(n, key) : 0.5;
  const side = n.config?.docks?.[dir === 'in' ? 'in' : key] || defaultSide;
  if (side === 'top' || side === 'bottom')
    return { x: n.x + w * slot, y: n.y + (side === 'bottom' ? h : 0), side };
  if (side === 'left' || side === 'right')
    return { x: n.x + (side === 'right' ? w : 0), y: n.y + h * slot, side };
  if (mobile) return { x: n.x + w * slot, y: n.y + (dir === 'out' ? h : 0) };
  return { x: n.x + (dir === 'out' ? w : 0), y: n.y + h * slot };
}
export function curve(a, b, mobile) {
  const [path] = getBezierPath({
    sourceX: a.x,
    sourceY: a.y,
    targetX: b.x,
    targetY: b.y,
    sourcePosition: a.side || (mobile ? 'bottom' : 'right'),
    targetPosition: b.side || (mobile ? 'top' : 'left'),
  });
  return String(path);
}
// 用 SVG 的长度和端点切线适配原项目 LinkPath，动态形状由上游解算器写回。
export function cableBase(a, b, mobile) {
  const d = curve(a, b, mobile);
  const path = svg('path', { d });
  const length = Math.max(path.getTotalLength(), 0.001);
  const tangent = end => {
    const s = path.getPointAtLength(end ? Math.max(0, length - 1) : 0);
    const t = path.getPointAtLength(end ? length : Math.min(length, 1));
    const m = Math.hypot(t.x - s.x, t.y - s.y) || 1;
    return [(t.x - s.x) / m, (t.y - s.y) / m];
  };
  const first = tangent(false),
    last = tangent(true);
  return {
    a: [a.x, a.y],
    b: [b.x, b.y],
    length,
    d,
    find(pos, out) {
      const end = pos > 0,
        point = end ? b : a,
        t = end ? last : first;
      out.set([point.x, point.y, t[0], t[1]]);
    },
    follow(points, n) {
      const s = [];
      for (let i = 0; i < n; i++)
        s.push((i ? 'L' : 'M') + points[2 * i].toFixed(2) + ' ' + points[2 * i + 1].toFixed(2));
      this.d = s.join(' ');
    },
  };
}
// 绘制、透镜、框选与剪线共享同一条 SVG 的弧长采样。路径改变才失效。
const measurements = new WeakMap();
export function measurePath(element) {
  const d = element.getAttribute('d'),
    cached = measurements.get(element);
  if (cached?.d === d) return cached;
  let bounds, points, length;
  const shape = {
    d,
    get bounds() {
      return (bounds ??= element.getBBox());
    },
    get length() {
      return (length ??= Math.max(0.001, element.getTotalLength()));
    },
    get points() {
      if (!points) {
        const count = clamp(Math.ceil(this.length / 6), 4, 1024);
        points = Array.from({ length: count + 1 }, (_, i) =>
          element.getPointAtLength((this.length * i) / count)
        );
      }
      return points;
    },
  };
  measurements.set(element, shape);
  return shape;
}
export function overlaps(box, left, top, right, bottom) {
  return box.x <= right && box.x + box.width >= left && box.y <= bottom && box.y + box.height >= top;
}
export function nearestPoint(path, point) {
  const { points, length } = measurePath(path),
    stride = length / (points.length - 1);
  let i = 0,
    best = Infinity;
  for (let j = 0; j < points.length; j++) {
    const gap = distance(points[j], point);
    if (gap < best) {
      i = j;
      best = gap;
    }
  }
  let along = i * stride;
  for (let step = stride / 2; step > 0.45; step /= 2) {
    const initial = along;
    for (const pos of [Math.max(0, initial - step), Math.min(length, initial + step)]) {
      const gap = distance(path.getPointAtLength(pos), point);
      if (gap < best) {
        best = gap;
        along = pos;
      }
    }
  }
  return { distance: best, point: path.getPointAtLength(along) };
}
export function crosses(a, b, c, d) {
  const det = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const overlap = (a, b, c, d) => Math.max(a, b) >= Math.min(c, d) && Math.max(c, d) >= Math.min(a, b);
  return (
    overlap(a.x, b.x, c.x, d.x) &&
    overlap(a.y, b.y, c.y, d.y) &&
    det(a, b, c) * det(a, b, d) <= 0 &&
    det(c, d, a) * det(c, d, b) <= 0
  );
}

// 只给插入点相邻的上下游让位。无碰撞时保留原来的排布。
export function openInsertionSpace(data, edge, nodeId, mobile) {
  const nodes = new Map(data.nodes.map(n => [n.id, n]));
  const source = nodes.get(edge.from),
    target = nodes.get(edge.to),
    added = nodes.get(nodeId);
  const { w, h } = size(mobile),
    gap = mobile ? 14 : 22;
  const horizontal = Math.abs(target.x - source.x) / w >= Math.abs(target.y - source.y) / h;
  const axis = horizontal ? 'x' : 'y',
    across = horizontal ? 'y' : 'x';
  const spacing = (horizontal ? w : h) + gap,
    clearance = (horizontal ? h : w) + gap;
  const direction = Math.sign(target[axis] - source[axis]) || 1;
  for (const [neighbor, upstream] of [
    [source, true],
    [target, false],
  ]) {
    if (Math.abs(neighbor[across] - added[across]) >= clearance) continue;
    const sign = upstream ? -direction : direction;
    const required = spacing - (neighbor[axis] - added[axis]) * sign;
    if (required <= 0) continue;
    const visited = new Set([nodeId]),
      pending = [neighbor.id];
    while (pending.length) {
      const id = pending.pop();
      if (visited.has(id)) continue;
      visited.add(id);
      nodes.get(id)[axis] += sign * required;
      for (const link of data.edges) {
        if (upstream && link.to === id) pending.push(link.from);
        if (!upstream && link.from === id) pending.push(link.to);
      }
    }
  }
}

export const endpoint = el =>
  el ? { id: el.closest('.node').dataset.id, dir: el.dataset.dir, key: el.dataset.key } : null;
