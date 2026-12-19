// AEmotionStudio · GPL-3.0-or-later. 2026-12-06: stripped types and mapped host imports. Original source: upstream/aemotion-physics.ts.
import { L } from './physics-host.js';
import { live, wake } from './physics-host.js';
const PROFILES = {
    rope: {
        gravity: 1400,
        damping: 0.88,
        slack: 1.06,
        passes: 6,
        bend: 0.06
    },
    whip: {
        gravity: 1200,
        damping: 0.95,
        slack: 1.02,
        passes: 10,
        bend: 0.06
    },
    gel: {
        gravity: 300,
        damping: 0.93,
        slack: 1.12,
        passes: 3,
        bend: 0.03
    }
};
const STEP = 1 / 60;
const SUBSTEPS = 4;
const EARLY = 0.001;
const FEWEST = 12;
const MOST = 16;
const SPAN = 48;
const WAKE = 0.5;
const SLEEPY = 0.5;
const REST_S = 0.3;
const FASTEST = 3000;
const SETTLING = 0.85;
const SETTLED = 1.5;
const SETTLE_STEPS = 240;
const MISSED = 2;
const PRUNE = 120;
const BETWEEN = 4;
export class Wire {
    p = new Float64Array(2 * MOST);
    q = new Float64Array(2 * MOST);
    n = 0;
    reach = 0;
    span = 0;
    gravity = 0;
    damping = 0;
    passes = 0;
    bend = 0;
    pass = -Infinity;
    awake = false;
    still = 0;
    rested = new Float64Array(10);
}
const wires = new Map();
let pass = 0;
let graph;
let workflow;
let held = false;
const laid = [];
let due = 0;
export function startWires(shown, still) {
    pass += shown === graph && shown?.id === workflow ? 1 : MISSED + 2;
    graph = shown;
    workflow = shown?.id;
    held = still;
    laid.length = 0;
}
export function wireOf(key) {
    let wire = wires.get(key);
    if (!wire) wires.set(key, wire = new Wire());
    return wire.pass === pass ? undefined : wire;
}
const forget = (wire, key)=>{
    if (pass - wire.pass > PRUNE) wires.delete(key);
};
function swinging() {
    let awake = 0;
    for (const wire of laid)if (wire.awake) awake++;
    return live.wires = awake;
}
export function endWires() {
    if (swinging()) wake();
    wires.forEach(forget);
}
const here = new Float64Array(4);
function put(p, i, x, y, from = p, j = i) {
    const moved = Math.sqrt((x - from[j]) ** 2 + (y - from[j + 1]) ** 2);
    p[i] = x;
    p[i + 1] = y;
    return moved;
}
function pin(wire, path) {
    const { gravity, damping, slack, passes, bend } = PROFILES[L.physicsProfile];
    const { p, n, rested } = wire;
    const length = path.length;
    wire.gravity = gravity * L.physicsAmount;
    wire.damping = damping;
    wire.passes = passes;
    wire.bend = bend;
    wire.reach = length / (n - 1);
    wire.span = (length * (1 + (slack - 1) * L.physicsAmount) - 2 * wire.reach) / (n - 3);
    const last = 2 * (n - 1);
    const [ax, ay] = path.a;
    const [bx, by] = path.b;
    let moved = wire.gravity === rested[9] ? Math.abs(wire.span - rested[8]) * (n - 3) : Infinity;
    path.find(0, here);
    moved = Math.max(moved, put(p, 0, ax, ay, rested, 0), put(p, 2, ax + here[2] * wire.reach, ay + here[3] * wire.reach, rested, 2));
    path.find(length, here);
    return Math.max(moved, put(p, last - 2, bx - here[2] * wire.reach, by - here[3] * wire.reach, rested, 4), put(p, last, bx, by, rested, 6));
}
function relax(wire, back) {
    const { p, n, span } = wire;
    for(let k = 1; k < n - 2; k++){
        const j = back ? n - 2 - k : k;
        const i = 2 * j;
        const dx = p[i + 2] - p[i];
        const dy = p[i + 3] - p[i + 1];
        const d = Math.sqrt(dx * dx + dy * dy);
        if (!d) continue;
        const from = j > 1 ? 1 : 0;
        const to = j < n - 3 ? 1 : 0;
        const f = (d - span) / d / (from + to);
        p[i] += dx * f * from;
        p[i + 1] += dy * f * from;
        p[i + 2] -= dx * f * to;
        p[i + 3] -= dy * f * to;
    }
}
const bends = new Float64Array(2 * MOST);
function straighten(wire) {
    const { p, n, bend } = wire;
    for(let i = 2; i < 2 * n - 2; i++)bends[i] = p[i - 2] - 2 * p[i] + p[i + 2];
    bends[0] = bends[1] = bends[2 * n - 2] = bends[2 * n - 1] = 0;
    for(let i = 4; i < 2 * n - 4; i++)p[i] -= bend * (bends[i - 2] - 2 * bends[i] + bends[i + 2]);
}
function step(wire, damping) {
    const { p, q } = wire;
    const end = 2 * (wire.n - 2);
    const fall = wire.gravity * STEP * STEP;
    const most = FASTEST * STEP;
    for(let i = 4; i < end; i += 2){
        let vx = (p[i] - q[i]) * damping;
        let vy = (p[i + 1] - q[i + 1]) * damping + fall;
        const v = Math.sqrt(vx * vx + vy * vy);
        if (v > most) {
            vx *= most / v;
            vy *= most / v;
        }
        q[i] = p[i];
        q[i + 1] = p[i + 1];
        p[i] += vx;
        p[i + 1] += vy;
    }
    straighten(wire);
    for(let k = 0; k < wire.passes; k++)relax(wire, k % 2 === 1);
    let fastest = 0;
    for(let i = 4; i < end; i += 2)fastest = Math.max(fastest, (p[i] - q[i]) ** 2 + (p[i + 1] - q[i + 1]) ** 2);
    return Math.sqrt(fastest) / STEP;
}
function sleep(wire) {
    const { p, n, rested } = wire;
    const last = 2 * (n - 1);
    rested.set(p.subarray(0, 4));
    rested.set(p.subarray(last - 2, last + 2), 4);
    rested[8] = wire.span;
    rested[9] = wire.gravity;
    wire.awake = false;
}
const curve = new Float64Array(2 * ((MOST - 1) * BETWEEN + 1));
function shape(wire, path) {
    const { p, n } = wire;
    let m = 0;
    for(let j = 0; j < n - 1; j++){
        const a = 2 * Math.max(0, j - 1);
        const b = 2 * j;
        const d = 2 * Math.min(n - 1, j + 2);
        for(let s = 0; s < BETWEEN; s++, m += 2){
            const t = s / BETWEEN;
            for(let k = 0; k < 2; k++){
                const p0 = p[a + k];
                const p1 = p[b + k];
                const p2 = p[b + 2 + k];
                const p3 = p[d + k];
                curve[m + k] = p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
            }
        }
    }
    curve[m] = p[2 * n - 2];
    curve[m + 1] = p[2 * n - 1];
    path.follow(curve, m / 2 + 1);
}
export function rest(wire, path) {
    const n = Math.min(MOST, Math.max(FEWEST, Math.ceil(path.length / SPAN)));
    wire.n = n;
    pin(wire, path);
    const { p, span } = wire;
    const x = p[2];
    const y = p[3];
    const dx = p[2 * n - 4] - x;
    const dy = p[2 * n - 3] - y;
    const chord = Math.sqrt(dx * dx + dy * dy);
    const sag = Math.sqrt(3 * chord * Math.max(0, span * (n - 3) - chord) / 8);
    for(let j = 2; j < n - 2; j++){
        const u = (j - 1) / (n - 3);
        put(p, 2 * j, x + dx * u, y + dy * u + 4 * sag * u * (1 - u));
    }
    wire.q.set(p);
    for(let i = 0; i < SETTLE_STEPS && step(wire, SETTLING) >= SETTLED; i++);
    wire.q.set(p);
    sleep(wire);
    shape(wire, path);
}
export function hang(wire, path) {
    const fresh = pass - wire.pass > MISSED + 1;
    wire.pass = pass;
    laid.push(wire);
    if (fresh) return rest(wire, path);
    const moved = pin(wire, path) > WAKE;
    if (held && (moved || wire.awake)) return rest(wire, path);
    if (moved && !wire.awake) {
        wire.awake = true;
        wire.still = 0;
    }
    shape(wire, path);
}
export function stepWires(dt) {
    due = Math.min(due + dt, SUBSTEPS * STEP);
    for(; due >= STEP - EARLY; due -= STEP){
        for (const wire of laid){
            if (!wire.awake) continue;
            wire.still = step(wire, wire.damping) < SLEEPY ? wire.still + STEP : 0;
            if (wire.still >= REST_S) sleep(wire);
        }
    }
    swinging();
}
