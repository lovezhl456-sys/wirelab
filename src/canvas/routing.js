// 在障碍边界与端点形成的网格里搜索。只有位置或转向点变化时重新计算。
const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);
const inside = (p, r) => between(p.x, r.l, r.r) && between(p.y, r.t, r.b);
const free = (a, b, boxes) =>
  !boxes.some(r =>
    a.x === b.x
      ? between(a.x, r.l, r.r) && Math.min(a.y, b.y) < r.b && Math.max(a.y, b.y) > r.t
      : between(a.y, r.t, r.b) && Math.min(a.x, b.x) < r.r && Math.max(a.x, b.x) > r.l
  );
function lead(p, side, boxes) {
  const [x, y] = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[side];
  let length = 14;
  for (const r of boxes) {
    if (inside(p, r)) continue;
    if (x && between(p.y, r.t, r.b)) {
      const gap = x > 0 ? r.l - p.x : p.x - r.r;
      if (gap >= 0) length = Math.min(length, gap / 2);
    }
    if (y && between(p.x, r.l, r.r)) {
      const gap = y > 0 ? r.t - p.y : p.y - r.b;
      if (gap >= 0) length = Math.min(length, gap / 2);
    }
  }
  return { x: p.x + x * length, y: p.y + y * length };
}
function route(a, b, boxes) {
  boxes = boxes.filter(r => !inside(a, r) && !inside(b, r));
  // 常见的直连和一个拐点已有最短路径，直接返回，无需建立搜索网格。
  if ((a.x === b.x || a.y === b.y) && free(a, b, boxes)) return [a, b];
  for (const corner of [
    { x: b.x, y: a.y },
    { x: a.x, y: b.y },
  ]) {
    if (free(a, corner, boxes) && free(corner, b, boxes)) return [a, corner, b];
  }
  const coords = (axis, lo, hi) =>
    [...new Set([a[axis], b[axis], ...boxes.flatMap(r => [r[lo], r[hi]])])].sort((m, n) => m - n);
  const xs = coords('x', 'l', 'r'),
    ys = coords('y', 't', 'b');
  const cost = p => Math.abs(p.x - b.x) + Math.abs(p.y - b.y);
  const start = { ...a, i: xs.indexOf(a.x), j: ys.indexOf(a.y), g: 0, d: -1 };
  const queue = [{ ...start, f: cost(a) }],
    best = new Map();
  while (queue.length) {
    const p = queue.pop();
    if (p.g > best.get(p.key)) continue;
    if (p.x === b.x && p.y === b.y) {
      const path = [];
      for (let n = p; n; n = n.prev) path.push({ x: n.x, y: n.y });
      return path.reverse();
    }
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const i = p.i + di,
        j = p.j + dj,
        x = xs[i],
        y = ys[j],
        d = di ? 0 : 1;
      if (x === undefined || y === undefined) continue;
      const g = p.g + Math.abs(x - p.x) + Math.abs(y - p.y) + (p.d >= 0 && p.d !== d ? 16 : 0),
        key = (j * xs.length + i) * 2 + d;
      if (g >= (best.get(key) ?? Infinity) || !free(p, { x, y }, boxes)) continue;
      best.set(key, g);
      const f = g + cost({ x, y }),
        n = { x, y, i, j, d, g, key, f, prev: p };
      let l = 0,
        r = queue.length;
      while (l < r) {
        const m = (l + r) >> 1;
        if (queue[m].f > f) l = m + 1;
        else r = m;
      }
      queue.splice(l, 0, n);
    }
  }
  return [a, { x: a.x, y: b.y }, b];
}
export function routedPath(a, b, rects, style, startSide, endSide, sourceId, targetId, bounds) {
  const gap = (p, r) => Math.max(r.l - p.x, p.x - r.r, r.t - p.y, p.y - r.b, 0);
  const boxes = rects.map(r => {
    const padding = r.id === sourceId || r.id === targetId ? 0 : Math.min(8, gap(a, r) / 2, gap(b, r) / 2);
    return { id: r.id, l: r.l - padding, r: r.r + padding, t: r.t - padding, b: r.b + padding };
  });
  const start = startSide
      ? lead(
          a,
          startSide,
          boxes.filter(r => r.id !== sourceId)
        )
      : a,
    end = endSide
      ? lead(
          b,
          endSide,
          boxes.filter(r => r.id !== targetId)
        )
      : b;
  const pts = [];
  for (const p of [a, ...route(start, end, boxes), b]) {
    const last = pts.at(-1),
      prev = pts.at(-2);
    if (last && last.x === p.x && last.y === p.y) continue;
    if (prev && ((prev.x === last.x && last.x === p.x) || (prev.y === last.y && last.y === p.y))) pts.pop();
    pts.push(p);
  }
  if (bounds) {
    // 记录留有安全间距的走线范围。拖动远处的卡片无需使这段缓存失效。
    bounds.l = Math.min(...pts.map(p => p.x)) - 16;
    bounds.r = Math.max(...pts.map(p => p.x)) + 16;
    bounds.t = Math.min(...pts.map(p => p.y)) - 16;
    bounds.b = Math.max(...pts.map(p => p.y)) + 16;
  }
  let d = 'M ' + a.x + ' ' + a.y;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i],
      prev = pts[i - 1],
      next = pts[i + 1];
    const k =
      style === 'metro'
        ? Math.min(24, Math.hypot(p.x - prev.x, p.y - prev.y) / 2, Math.hypot(next.x - p.x, next.y - p.y) / 2)
        : 0;
    const l = { x: p.x + Math.sign(prev.x - p.x) * k, y: p.y + Math.sign(prev.y - p.y) * k },
      r = { x: p.x + Math.sign(next.x - p.x) * k, y: p.y + Math.sign(next.y - p.y) * k };
    const clear = !boxes.some(
      box =>
        Math.min(l.x, r.x) < box.r &&
        Math.max(l.x, r.x) > box.l &&
        Math.min(l.y, r.y) < box.b &&
        Math.max(l.y, r.y) > box.t
    );
    d += k && clear ? ' L ' + l.x + ' ' + l.y + ' L ' + r.x + ' ' + r.y : ' L ' + p.x + ' ' + p.y;
  }
  return d + ' L ' + b.x + ' ' + b.y;
}
