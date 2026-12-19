import { $ } from '../../shared/dom.js';
import { svg, clamp, distance, size } from '../geometry.js';
import { types } from '../../workflow/graph.js';

const notes = {
  message: ['Do', 261.63],
  intent: ['Ré', 293.66],
  knowledge: ['Mi', 329.63],
  order: ['Sol', 392],
  reply: ['La', 440],
  ask: ['Do ↑', 523.25],
};
const tone = name => 'var(--' + name + ')';
const place = (el, p) => el.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')');
function shape(parent, tag, attrs) {
  const el = svg(tag, attrs);
  parent.append(el);
  return el;
}
function setPoint(el, p) {
  el.setAttribute('cx', p.x);
  el.setAttribute('cy', p.y);
}
function hitOnSegment(a, b, c) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const t = clamp(((c.x - a.x) * dx + (c.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return distance(c, { x: a.x + dx * t, y: a.y + dy * t });
}

// 玩法只借用当前图的坐标和真实线形。临时位移同时供节点、端口与软线绘制使用。
export class Playground {
  /** @type {() => void} */
  onChange;
  constructor(board) {
    this.board = board;
    this.world = $('play-world');
    this.surface = this.world.ownerSVGElement;
    this.mode = '';
    this.sound = true;
    this.actors = [];
    this.offsets = new Map();
    this.lights = new Map();
    this.inkCount = 0;
  }
  reset() {
    this.hold = null;
    this.lastGesture = null;
    this.wave = null;
    this.offsets.clear();
    this.actors = [];
    this.last = 0;
    for (const el of this.lights.keys()) el.classList.remove('play-lit');
    this.lights.clear();
    this.world.replaceChildren();
    this.surface.setAttribute('hidden', '');
  }
  leave() {
    this.reset();
    this.mode = '';
    delete this.board.canvas.dataset.game;
    this.soundBus?.gain.setTargetAtTime(0, this.audio.currentTime, 0.02);
    this.onChange?.();
  }
  cancel() {
    if (!this.hold) return;
    this.hold.visual?.remove();
    this.hold = null;
    this.board.requestDraw();
  }
  display(id, p) {
    const d = this.offsets.get(id);
    return d ? { x: p.x + d.x, y: p.y + d.y } : p;
  }
  center(node) {
    return this.board.center(this.board.displayed(node));
  }
  light(id) {
    const el = this.board.nodeViews.get(id);
    if (!el) return;
    el.classList.add('play-lit');
    this.lights.set(el, performance.now() + 470);
  }
  group(name, color) {
    return shape(this.world, 'g', { class: 'game-' + name, color });
  }
  animate(el, duration, paint) {
    if (this.actors.length >= 90) this.actors.shift().el.remove();
    this.actors.push({ el, duration, start: performance.now(), paint });
    this.board.requestDraw();
  }
  burst(p, color, label = '') {
    const g = this.group('burst', color);
    place(g, p);
    const ring = shape(g, 'circle', { r: 11, class: 'game-line' });
    const sparks = shape(g, 'path', { class: 'game-line' });
    if (label) shape(g, 'text', { x: 0, y: -27, class: 'game-label' }).textContent = label;
    this.animate(g, 550, t => {
      const progress = this.board.reducedMotion.matches ? 0.55 : t;
      const r = 12 + 52 * progress;
      ring.setAttribute('r', r);
      const lines = [];
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4,
          dx = Math.cos(a),
          dy = Math.sin(a);
        lines.push('M' + dx * (r + 4) + ' ' + dy * (r + 4) + 'l' + dx * 7 + ' ' + dy * 7);
      }
      sparks.setAttribute('d', lines.join(' '));
      g.style.opacity = 1 - t;
    });
  }
  down(p, node) {
    const mode = this.mode;
    this.hold = { p: { ...p }, start: { ...p }, node: node?.id };
    if (mode === 'sling' && node) {
      const center = this.board.center(node);
      Object.assign(this.hold, { origin: center, visual: this.group('aim', tone('amber')) });
      shape(this.hold.visual, 'path', { class: 'elastic game-line' });
      shape(this.hold.visual, 'path', { class: 'trajectory game-line', 'stroke-dasharray': '4 8' });
      shape(this.hold.visual, 'circle', { r: 6, class: 'game-target' });
    } else if (mode === 'gravity') {
      const g = (this.hold.visual = this.group('well', tone('violet')));
      shape(g, 'circle', { r: 59, class: 'well-halo' });
      shape(g, 'ellipse', { rx: 56, ry: 20, class: 'game-line', transform: 'rotate(-25)' });
      shape(g, 'ellipse', { rx: 40, ry: 13, class: 'game-line', transform: 'rotate(35)' });
      shape(g, 'circle', { r: 8, class: 'game-core' });
    } else if (mode === 'ink') {
      const color = 'hsl(' + ((this.inkCount++ * 67 + 168) % 360) + ' 82% 61%)';
      const g = (this.hold.visual = this.group('ink', color));
      shape(g, 'path', { class: 'ink-halo' });
      shape(g, 'path', { class: 'ink-line' });
      shape(g, 'path', { class: 'ink-glints' });
      this.hold.points = [p];
      this.inkPath();
    } else if (mode === 'notes' && node) this.note(node);
    this.board.requestDraw();
  }
  move(p, nodeId) {
    const h = this.hold;
    if (!h) return;
    h.p = p;
    if (this.mode === 'ink' && distance(h.points.at(-1), p) * this.board.view.k > 2) {
      if (h.points.length >= 1600) h.points.splice(1, 2);
      h.points.push({ ...p });
      this.inkPath();
    }
    if (this.mode === 'notes') {
      if (nodeId && nodeId !== h.lastNote) this.note(this.board.graph.byId.get(nodeId));
      if (!nodeId) h.lastNote = null;
    }
    this.board.requestDraw();
  }
  up(p, moved) {
    const h = this.hold;
    if (!h) return;
    this.hold = null;
    if (this.board.guided) this.lastGesture = { moved, notes: h.notes || 0 };
    if (this.mode === 'relay' && !moved && h.node) this.signal(h.node);
    if (this.mode === 'radar' && !moved) this.radar(p);
    if (this.mode === 'sling' && h.node && moved) this.launch(h);
    if (this.mode === 'ink') {
      const g = h.visual,
        points = h.points,
        glints = g.lastElementChild;
      this.animate(g, 1850, t => {
        const a = Math.max(0, (t - 0.3) / 0.7);
        g.style.opacity = 1 - a;
        const dots = points
          .filter((_, i) => i % 8 === 0)
          .map((pt, i) => {
            const drift = this.board.reducedMotion.matches ? 0 : a * 18;
            const x = pt.x + Math.sin(i * 7) * drift,
              y = pt.y - drift;
            return 'M' + x + ' ' + y + 'l.1 .1';
          });
        glints.setAttribute('d', dots.join(' '));
        glints.style.opacity = a;
      });
    } else h.visual?.remove();
    this.board.requestDraw();
  }
  inkPath() {
    const h = this.hold,
      pts = h.points;
    const line = 'M' + pts.map(p => p.x + ' ' + p.y).join(' L') + (pts.length === 1 ? 'l.1 .1' : '');
    h.visual.children[0].setAttribute('d', line);
    h.visual.children[1].setAttribute('d', line);
  }
  muteChanged() {
    this.soundBus?.gain.setTargetAtTime(this.sound ? 1 : 0, this.audio.currentTime, 0.015);
  }
  note(node) {
    if (!node) return;
    if (this.hold) {
      this.hold.lastNote = node.id;
      this.hold.notes = (this.hold.notes || 0) + 1;
    }
    const [name, f] = notes[node.type] || notes.intent,
      level = types[node.type];
    this.light(node.id);
    this.burst(this.center(node), tone(level.tone), name);
    this.board.notify(level.title + ' · ' + name);
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!this.sound || !Audio) return;
    if (!this.audio) {
      this.audio = new Audio();
      this.soundBus = this.audio.createGain();
      this.soundBus.connect(this.audio.destination);
    }
    if (this.audio.state === 'suspended') this.audio.resume().catch(() => {});
    this.muteChanged();
    for (const [ratio, amp, decay] of [
      [1, 0.15, 0.52],
      [3, 0.047, 0.22],
    ]) {
      const osc = this.audio.createOscillator(),
        gain = this.audio.createGain(),
        now = this.audio.currentTime;
      osc.frequency.value = f * ratio;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(amp, now + 0.009);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      osc.connect(gain);
      gain.connect(this.soundBus);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
      osc.start(now);
      osc.stop(now + decay + 0.01);
    }
  }
  signal(id) {
    this.wave?.group.remove();
    this.wave = { group: this.group('relay', tone('teal')), seen: new Set(), packets: [], count: 0 };
    this.arrive(id, performance.now());
    this.board.requestDraw();
  }
  arrive(id, t) {
    const wave = this.wave;
    if (wave.seen.has(id)) return;
    wave.seen.add(id);
    const n = this.board.graph.byId.get(id);
    this.light(id);
    this.burst(this.center(n), tone(types[n.type].tone));
    for (const e of this.board.graph.edges) {
      if (e.from !== id) continue;
      const body = this.board.edgeViews.get(e.id)?.body;
      if (!body?.getAttribute('d')) continue;
      const g = shape(wave.group, 'g', { class: 'signal-packet', color: tone(e.tone) });
      shape(g, 'path', { class: 'signal-tail' });
      shape(g, 'circle', { r: 5, class: 'game-core' });
      wave.packets.push({ e, g, body, start: t, duration: clamp(body.getTotalLength() * 2.4, 420, 960) });
      wave.count++;
    }
  }
  paintSignal(time) {
    const wave = this.wave;
    if (!wave) return;
    const arrived = [];
    wave.packets = wave.packets.filter(({ e, g, body, start, duration }) => {
      g.style.visibility = this.board.refund?.route.muted(e.id) ? 'hidden' : '';
      const k = clamp((time - start) / duration, 0, 1),
        length = body.getTotalLength();
      if (k === 1) {
        g.remove();
        arrived.push(e.to);
        return false;
      }
      const s = this.board.reducedMotion.matches ? 0.5 : k;
      const pos = body.getPointAtLength(s * length);
      setPoint(g.lastElementChild, pos);
      const trail = [];
      for (let i = 0; i <= 5; i++) {
        const p = body.getPointAtLength(Math.max(0, s * length - i * 5));
        trail.push(p.x + ' ' + p.y);
      }
      g.firstElementChild.setAttribute('d', 'M' + trail.join(' L'));
      return true;
    });
    for (const id of arrived) this.arrive(id, time);
    if (!wave.packets.length) {
      this.board.notify('接力结束 · ' + wave.seen.size + ' 个节点，' + wave.count + ' 条连线');
      wave.group.remove();
      this.wave = null;
    }
  }
  radar(p) {
    const b = this.board,
      seen = new Set(),
      g = this.group('radar', tone('blue'));
    place(g, p);
    const shell = shape(g, 'circle', { class: 'radar-shell' }),
      inner = shape(g, 'circle', { class: 'game-line' });
    shape(g, 'path', { class: 'game-line', d: 'M-8 0H8M0-8V8' });
    const corners = [
      { x: 0, y: 0 },
      { x: b.canvas.clientWidth, y: 0 },
      { x: 0, y: b.canvas.clientHeight },
      { x: b.canvas.clientWidth, y: b.canvas.clientHeight },
    ];
    const radius = Math.max(...corners.map(c => distance(b.world(c), p)));
    this.animate(g, 1450, t => {
      const r = radius * (1 - (1 - t) ** 1.4);
      shell.setAttribute('r', b.reducedMotion.matches ? 24 : r);
      inner.setAttribute('r', b.reducedMotion.matches ? 18 : Math.max(0, r - 13));
      g.style.opacity = Math.min(1, (1 - t) * 4);
      for (const n of b.graph.nodes) {
        if (seen.has(n.id) || distance(this.center(n), p) > r) continue;
        seen.add(n.id);
        this.light(n.id);
      }
      if (t === 1) b.notify('扫描完成 · 波及 ' + seen.size + ' 个节点');
    });
  }
  pull(h) {
    const scale = this.board.view.k,
      dx = h.p.x - h.start.x,
      dy = h.p.y - h.start.y;
    const cap = Math.min(1, 110 / scale / (Math.hypot(dx, dy) || 1));
    return { x: dx * cap, y: dy * cap };
  }
  launch(h) {
    const d = this.pull(h),
      force = Math.hypot(d.x, d.y);
    if (force < 2) return;
    const b = this.board,
      start = { x: h.origin.x + d.x, y: h.origin.y + d.y },
      dir = { x: -d.x / force, y: -d.y / force };
    const color = tone('amber'),
      g = this.group('bolt', color),
      tail = shape(g, 'path', { class: 'bolt-tail' }),
      head = shape(g, 'circle', { class: 'game-core', r: 6 });
    const range = force * 9 + 120,
      { w, h: height } = size(b.mobile);
    let previous = start,
      hit = false;
    this.animate(g, 820, t => {
      if (hit) return;
      const pos = { x: start.x + dir.x * range * t, y: start.y + dir.y * range * t };
      const candidates = b.graph.nodes.filter(
        n => n.id !== h.node && hitOnSegment(previous, pos, this.center(n)) < Math.min(w, height) * 0.63
      );
      const target = candidates.sort(
        (a, z) => distance(previous, this.center(a)) - distance(previous, this.center(z))
      )[0];
      if (target) {
        this.light(target.id);
        this.burst(this.center(target), color);
        b.notify('光弹命中「' + types[target.type].title + '」');
        hit = true;
        g.setAttribute('visibility', 'hidden');
        return;
      }
      const lag = Math.min(range * t, 33);
      if (b.reducedMotion.matches) {
        g.setAttribute('visibility', 'hidden');
      } else {
        setPoint(head, pos);
        tail.setAttribute('d', 'M' + pos.x + ' ' + pos.y + 'l' + -dir.x * lag + ' ' + -dir.y * lag);
      }
      previous = pos;
      g.style.opacity = Math.min(1, (1 - t) * 5);
    });
  }
  physics(time) {
    const b = this.board,
      h = this.hold,
      well = this.mode === 'gravity' && h,
      aim = this.mode === 'sling' && h?.node;
    if (!well && !aim && !this.offsets.size) return;
    const dt = clamp((time - (this.last || time - 16)) / 1000, 0.001, 0.033);
    this.last = time;
    const pull = aim ? this.pull(h) : null;
    if (well) {
      place(h.visual, h.p);
      h.visual.children[1].setAttribute(
        'transform',
        'rotate(' + (b.reducedMotion.matches ? -25 : (time * 0.07) % 360) + ')'
      );
    }
    if (aim) {
      const a = h.origin,
        end = { x: a.x + pull.x, y: a.y + pull.y };
      h.visual.children[0].setAttribute(
        'd',
        'M' + a.x + ' ' + (a.y - 17) + 'L' + end.x + ' ' + end.y + 'L' + a.x + ' ' + (a.y + 17)
      );
      h.visual.children[1].setAttribute(
        'd',
        'M' + a.x + ' ' + a.y + 'l' + -pull.x * 2.3 + ' ' + -pull.y * 2.3
      );
      setPoint(h.visual.children[2], a);
    }
    for (const n of b.graph.nodes) {
      let tx = 0,
        ty = 0;
      if (well) {
        const c = b.center(n),
          dx = h.p.x - c.x,
          dy = h.p.y - c.y,
          dist = Math.hypot(dx, dy);
        const gain = 0.68 * Math.max(0, 1 - (dist * b.view.k) / 470) ** 1.25;
        tx = dx * gain;
        ty = dy * gain;
      } else if (aim === n.id) {
        tx = pull.x;
        ty = pull.y;
      }
      const d = this.offsets.get(n.id) || { x: 0, y: 0, vx: 0, vy: 0 };
      if (b.reducedMotion.matches || aim === n.id) {
        d.x = tx;
        d.y = ty;
        d.vx = d.vy = 0;
      } else {
        const damp = Math.exp(-11 * dt);
        d.vx = (d.vx + (tx - d.x) * 180 * dt) * damp;
        d.vy = (d.vy + (ty - d.y) * 180 * dt) * damp;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
      }
      if (Math.hypot(d.x, d.y, d.vx, d.vy, tx, ty) < 0.12) this.offsets.delete(n.id);
      else this.offsets.set(n.id, d);
    }
    b.positions();
  }
  paint(time) {
    if (!this.mode) return;
    this.paintSignal(time);
    // 回调可能在本帧追加命中火花；遍历副本，保留新增效果。
    for (const a of [...this.actors]) {
      const t = clamp((time - a.start) / a.duration, 0, 1);
      a.paint(t);
      if (t === 1) {
        a.el.remove();
        const index = this.actors.indexOf(a);
        if (index >= 0) this.actors.splice(index, 1);
      }
    }
    for (const [el, end] of this.lights)
      if (time >= end) {
        el.classList.remove('play-lit');
        this.lights.delete(el);
      }
    this.surface.toggleAttribute('hidden', !this.world.childElementCount);
    const moving =
      !this.board.reducedMotion.matches && (this.offsets.size || (this.hold && this.mode === 'gravity'));
    if (this.wave || this.actors.length || this.lights.size || moving) this.board.requestDraw();
  }
  keyboard(node) {
    if (!node) return;
    const c = this.center(node);
    if (this.mode === 'relay') this.signal(node.id);
    if (this.mode === 'radar') this.radar(c);
    if (this.mode === 'notes') this.note(node);
  }
}
