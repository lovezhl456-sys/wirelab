// 移植自指定会话最终 power/field.js。逐条路径保有独立火花状态，共用画布视口和合成图层。
const forks = [
  { i: 3, n: 24, s: -1, h: 37, phase: 3 },
  { i: 17, n: 29, s: 1, h: 42, phase: 8 },
  { i: 45, n: 25, s: -1, h: 36, phase: 12 },
  { i: 64, n: 25, s: 1, h: 32, phase: 20 },
  { i: 32, n: 21, s: -1, h: 27, phase: 26 },
  { i: 53, n: 25, s: 1, h: 35, phase: 32 },
  { i: 10, n: 15, s: 1, h: 24, phase: 39 },
  { i: 72, n: 16, s: -1, h: 30, phase: 46 },
];

export function createArcPainter(ctx, seed) {
  const sampleCount = 90;
  let sparks = [];
  let widthScale = 1;

  let nextSpark = 0;
  let burstEmitted = false;
  let randomState = seed;

  function rand() {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return randomState / 4294967296;
  }
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  function hash(i, j, key) {
    let n = Math.imul(i + 4517, 374761393) ^ Math.imul(j + 7823, 668265263) ^ Math.imul(key, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
  }
  // 连续时间噪声让粗分支保持一段时间，细节可以在其上快速变化。
  function noise(u, t, key) {
    const i = Math.floor(u),
      j = Math.floor(t),
      x = smooth(u - i),
      y = smooth(t - j);
    return mix(
      mix(hash(i, j, key), hash(i + 1, j, key), x),
      mix(hash(i, j + 1, key), hash(i + 1, j + 1, key), x),
      y
    );
  }

  const sample = new Float64Array(4);
  function axis(path, u) {
    path.find(u * path.length, sample);
    return { x: sample[0], y: sample[1], nx: -sample[3], ny: sample[2] };
  }
  function bend(p, w) {
    return { x: p.x + p.nx * w, y: p.y + p.ny * w, nx: p.nx, ny: p.ny };
  }
  function stroke(points, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * widthScale;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
  }

  function aura(x, y, r, color, opacity) {
    const light = ctx.createRadialGradient(x, y, 0, x, y, r);
    light.addColorStop(0, `rgba(${color},${opacity})`);
    light.addColorStop(0.22, `rgba(${color},${opacity * 0.6})`);
    light.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = light;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  function emit(origin, count, power, loose, now, heading = 0) {
    for (let i = 0; i < count; i++) {
      const angle = heading + (rand() - 0.5) * (loose ? Math.PI * 1.75 : 2.35);
      const speed = (55 + 210 * Math.pow(rand(), 0.7)) * power;
      sparks.push({
        x: origin.x,
        y: origin.y,
        born: now,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 17,
        life: (0.12 + rand() * 0.23) * (power > 0.9 ? 1.32 : 1),
        width: 0.55 + rand() * 0.95,
        warm: loose && rand() > (power > 0.9 ? 0.57 : 0.87),
      });
    }
  }
  function sparksAt(now) {
    sparks = sparks.filter(p => now - p.born < p.life);
    for (const p of sparks) {
      const age = now - p.born;
      const fade = (1 - age / p.life) ** 1.4;
      const x = p.x + p.vx * age,
        y = p.y + p.vy * age + 125 * age ** 2;
      const trace = Math.min(age, 0.046) * (1 - (0.33 * age) / p.life);
      const px = x - p.vx * trace,
        py = y - (p.vy + 250 * age) * trace;
      const color = p.warm ? '255,164,77' : '116,198,255';
      const duo = [
        { x: px, y: py },
        { x, y },
      ];
      stroke(duo, `rgba(${color},${0.43 * fade})`, p.width * 2.35);
      stroke(duo, `rgba(246,252,255,${0.9 * fade})`, p.width * 0.62);
    }
  }

  function mainFilament(path, t, releaseAge, scale) {
    const surge = releaseAge >= 0 ? 1 + Math.exp(-releaseAge * 11) * 0.42 : 1;
    const wave = 0.17 * noise(t * 0.75, 1.5, 1) + 1;
    return Array.from({ length: sampleCount + 1 }, (_, i) => {
      const u = i / sampleCount;
      const envelope = Math.sin(Math.PI * u) ** 0.55;
      const sway =
        17 * noise(u * 12 + 3, t * 7, 11) +
        12 * noise(u * 31 - 1, t * 14, 23) +
        8 * noise(u * 81, t * 20, 37) +
        6 * noise(u * 151, t * 26, 41);
      return bend(axis(path, u), envelope * sway * surge * wave * scale);
    });
  }

  function secondary(paths, t, opacity, scale, count) {
    for (let fi = 0; fi < count; fi++) {
      const f = forks[fi];
      const base = f.i + Math.round(4 * noise(t * 4, 2, f.phase));
      const life = 0.1 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(t * 15 + f.phase), 2);
      const trace = [];
      for (let j = 0; j <= f.n; j++) {
        const i = Math.max(0, Math.min(sampleCount, base + j));
        const u = j / f.n,
          q = paths[i];
        const jump =
          f.s * f.h * Math.sin(Math.PI * u * 0.92) ** 1.1 * (0.73 + 0.28 * noise(t * 7, 3, f.phase));
        const crack = 13 * noise(i * 0.68, t * 15, f.phase) * Math.sin(Math.PI * u);
        trace.push(bend(q, (jump + crack) * scale));
      }
      stroke(trace, `rgba(49,135,255,${opacity * life * 0.45})`, 3.4);
      stroke(trace, `rgba(150,218,255,${opacity * life * 0.96})`, 0.85);
      if (life > 0.55) {
        const root = trace[Math.ceil(trace.length * 0.42)],
          side = -f.s;
        const ends = Array.from({ length: 7 }, (_, i) => {
          const u = i / 6;
          return {
            x: root.x + (root.ny * i * 6.1 + root.nx * side * 17 * u) * scale,
            y:
              root.y +
              (-root.nx * i * 6.1 + root.ny * side * 17 * u + noise(u * 5, t * 12, f.phase + 17) * 10 * u) *
                scale,
          };
        });
        stroke(ends, `rgba(127,198,255,${opacity * life * 0.46})`, 0.72);
      }
    }
  }

  function flare(point, r, strength) {
    aura(point.x, point.y, r, '33,113,255', strength * 0.52);
    aura(point.x, point.y, r * 0.42, '91,195,255', strength * 0.79);
    aura(point.x, point.y, 4.8, '233,250,255', strength * 0.83);
  }

  function draw(path, phase, now, releaseAge, reduced, light, strength = 1, branches = 4, gain = 1) {
    if (strength <= 0 || gain <= 0) return;
    widthScale = Math.sqrt(strength);
    const active = releaseAge < 0;
    const t = reduced ? 1.3 : phase + seed * 0.013;
    const source = axis(path, 0),
      end = axis(path, 1);
    const scale = Math.max(0.22, Math.min(1, path.length / 250));
    ctx.save();
    ctx.globalAlpha = Math.min(1, strength) * gain;
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const charge = active ? 1 : releaseAge >= 0 ? Math.max(0, 1 - releaseAge / 0.54) ** 1.55 : 0;
    if (charge > 0.015) {
      const core = mainFilament(path, t, releaseAge, scale * (0.55 + 0.45 * widthScale));
      if (light) stroke(core, 'rgba(22,61,155,' + 0.7 * charge + ')', 5.3);
      ctx.globalCompositeOperation = 'lighter';
      const shake = 0.84 + 0.16 * noise(t * 27, 2, 8);
      const heat = charge * shake;
      ctx.shadowColor = `rgba(43,109,255,${0.7 * charge})`;
      ctx.shadowBlur = 14 * widthScale;
      stroke(core, `rgba(34,78,245,${0.34 * heat})`, 10.4);
      ctx.shadowBlur = 7 * widthScale;
      stroke(core, `rgba(68,165,255,${0.48 * heat})`, 4.5);
      ctx.shadowBlur = 0;
      secondary(core, t, charge, scale, branches);
      ctx.lineJoin = 'miter';
      ctx.miterLimit = 3.8;
      stroke(core, `rgba(98,185,255,${0.75 * heat})`, 2.8);
      for (let i = 0; i < sampleCount; i += 4) {
        const hot = 0.55 + 0.45 * (0.5 + 0.5 * noise(i * 0.172, t * 18, 63));
        stroke(core.slice(i, i + 5), `rgba(232,251,255,${heat * hot})`, 0.64 + 0.69 * hot);
      }
      ctx.lineJoin = 'round';
      // 三个亮段沿主弧前进，照亮它们经过的局部。
      for (let k = 0; k < 3; k++) {
        const u = (t * (2.15 + 0.19 * k) + 0.32 * k) % 1;
        const i = Math.round(u * sampleCount);
        const fade = Math.min(1, i / 5, (sampleCount - i) / 5);
        const v = core[i];
        if (fade <= 0) continue;
        aura(v.x, v.y, 25, '70,137,255', charge * fade * 0.77);
        aura(v.x, v.y, 9, '146,221,255', charge * fade * 0.81);
        stroke(
          core.slice(Math.max(0, i - 8), Math.min(sampleCount + 1, i + 3)),
          `rgba(243,254,255,${charge * fade * 0.95})`,
          2.25
        );
      }
      const pulse = 0.7 + 0.23 * Math.sin(t * 39) + 0.1 * noise(t * 20, 3, 4);
      flare(source, 29 * widthScale, charge * pulse);
      flare(end, (active ? 29 : 47) * widthScale, charge * (0.95 + 0.18 * pulse));
      if (!reduced && active && now >= nextSpark) {
        nextSpark = now + 0.042 + rand() * 0.025;
        emit(
          end,
          3 + Math.floor(rand() * 3),
          0.72,
          true,
          now,
          Math.atan2(end.y - source.y, end.x - source.x) + Math.PI
        );
        if (rand() < 0.65) emit(source, 1 + Math.floor(rand() * 2), 0.58, false, now, 0);
      }
    }
    if (!reduced && !active && !burstEmitted) {
      burstEmitted = true;
      emit(end, Math.round(34 * widthScale), 1.21, true, now, Math.atan2(end.y - source.y, end.x - source.x));
      emit(source, Math.round(15 * widthScale), 0.87, false, now, 0);
    }
    if (!reduced) sparksAt(now);
    ctx.restore();
  }
  return draw;
}
