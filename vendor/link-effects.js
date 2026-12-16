// AEmotionStudio, GPL-3.0-or-later. Adapted from commit 3b61fb70f12b. See NOTICE.txt.
const L={quality:1,particleDensity:1,thickness:2,glowIntensity:5},moving={density:1,alpha:1,glow:1};
const here=new Float64Array(4);
const along=(s,u)=>s.path.find(u*s.path.length,here);
const grown=(s,t)=>Math.min(1,t*s.chain/12,(1-t)*s.chain/12);
const wrap=x=>((x%1)+1)%1;
const noise=i=>wrap(Math.sin(i*127.1+19.9)*43758.5453);
function lighter(color){const n=parseInt(color.slice(1),16);return 'rgb('+[n>>16,(n>>8)&255,n&255].map(x=>Math.round(x+(255-x)*.52)).join(',')+')';}
const DOT={path(ctx,x,y,r){ctx.beginPath();ctx.arc(x,y,Math.max(0,r),0,2*Math.PI);}};
function shine(ctx,shape,x,y,r,angle,fill,color,blur){ctx.shadowColor=color;ctx.shadowBlur=blur;ctx.fillStyle=fill;ctx.strokeStyle=fill;if(shape.stroked)ctx.stroke();else ctx.fill();}
const COMET_PX = 120;
const COMET_RATE = 0.125;
const STRAY = 0.4;
const TAIL_PX = 100;
const LAYERS = [
    [
        1,
        1,
        0.2
    ],
    [
        0.6,
        0.75,
        0.3
    ],
    [
        0.3,
        0.5,
        0.5
    ]
];
const LAYER_COLORS = [
    'primary',
    'secondary',
    'accent'
];
const WHITE = '#ffffff';
let tail = new Float64Array(4 * 32);
function trail(ctx, s, head, length, width) {
    const tip = head - length;
    const from = Math.max(Math.min(head, tip), s.u0);
    const to = Math.min(Math.max(head, tip), s.u0 + s.len);
    if (from >= to) return;
    const n = Math.max(2, Math.ceil((to - from) / 4) + 1);
    if (tail.length < 4 * n) tail = new Float64Array(8 * n);
    for(let j = 0; j < n; j++){
        const D = from + (to - from) * j / (n - 1);
        s.path.find((D - s.u0) / s.len * s.path.length, here);
        const w = width * Math.sqrt((D - tip) / length);
        tail[4 * j] = here[0];
        tail[4 * j + 1] = here[1];
        tail[4 * j + 2] = -here[3] * w;
        tail[4 * j + 3] = here[2] * w;
    }
    ctx.beginPath();
    for(let j = 0; j < n; j++)ctx.lineTo(tail[4 * j] + tail[4 * j + 2], tail[4 * j + 1] + tail[4 * j + 3]);
    for(let j = n - 1; j >= 0; j--)ctx.lineTo(tail[4 * j] - tail[4 * j + 2], tail[4 * j + 1] - tail[4 * j + 3]);
    ctx.closePath();
    ctx.fill();
}
function cometTrails(ctx, s, k) {
    const { pal } = s;
    const count = Math.max(1, Math.floor(s.chain * L.quality * L.particleDensity * moving.density / COMET_PX));
    const radius = L.thickness * 2;
    const length = Math.min(TAIL_PX, s.chain) * k.linkDir;
    const ahead = length < 0 ? -1 : 1;
    const core = lighter(pal.accent);
    for(let i = 0; i < count; i++){
        const T = wrap((i + 0.5 + STRAY * (noise(i) - 0.5)) / count + k.linkFlow * COMET_RATE);
        ctx.shadowBlur = 0;
        for(let lap = 0; lap < 2; lap++){
            const head = (T + lap * ahead) * s.chain;
            for(let l = 0; l < LAYERS.length; l++){
                ctx.fillStyle = pal[LAYER_COLORS[l]];
                ctx.globalAlpha = LAYERS[l][2] * moving.alpha;
                trail(ctx, s, head, length * LAYERS[l][0], radius * LAYERS[l][1]);
            }
        }
        const u = s.local(T);
        if (!s.within(u)) continue;
        along(s, u);
        const r = radius * grown(s, T);
        ctx.globalAlpha = moving.alpha;
        DOT.path(ctx, here[0], here[1], r, 0);
        shine(ctx, DOT, here[0], here[1], r, 0, core, pal.accent, L.glowIntensity * moving.glow * 2);
        ctx.shadowBlur = 0;
        DOT.path(ctx, here[0], here[1], r * 0.5, 0);
        ctx.fillStyle = WHITE;
        ctx.fill();
    }
}
const STAR_PX = 8;
const STAR_RATE = 0.075;
const STAR = 0.8;
const SPARKLE = 5;
const BRIGHT = 0.8;
const CROSS = {
    path (ctx, x, y, size) {
        ctx.beginPath();
        ctx.moveTo(x - size, y);
        ctx.lineTo(x + size, y);
        ctx.moveTo(x, y - size);
        ctx.lineTo(x, y + size);
    },
    stroked: true,
    turn: Math.PI / 2
};
function stardust(ctx, s, k) {
    const { primary } = s.pal;
    const dust = lighter(primary);
    const glowIntensity = L.glowIntensity * moving.glow;
    const count = Math.max(1, Math.floor(s.chain * L.quality * L.particleDensity * moving.density / STAR_PX));
    for(let i = 0; i < count; i++){
        const T = wrap(i / count + k.linkFlow * STAR_RATE);
        const u = s.local(T);
        if (!s.within(u)) continue;
        const life = Math.sin(Math.PI * T);
        const bright = life * (0.6 + 0.4 * Math.sin(2 * k.linkPhase + i * 2.4));
        if (bright <= 0.05) continue;
        along(s, u);
        const r = L.thickness * STAR * (0.3 + 0.7 * life);
        ctx.globalAlpha = bright * moving.alpha;
        DOT.path(ctx, here[0], here[1], r, 0);
        shine(ctx, DOT, here[0], here[1], r, 0, dust, primary, glowIntensity * life);
        ctx.shadowBlur = 0;
        DOT.path(ctx, here[0], here[1], r * 0.45, 0);
        ctx.fillStyle = WHITE;
        ctx.fill();
        if (i % SPARKLE || bright <= BRIGHT) continue;
        ctx.lineWidth = Math.max(1, L.thickness / 3);
        ctx.globalAlpha = (bright - BRIGHT) / (1 - BRIGHT) * 0.8 * moving.alpha;
        CROSS.path(ctx, here[0], here[1], r * 3, 0);
        shine(ctx, CROSS, here[0], here[1], r * 3, 0, WHITE, dust, glowIntensity * 0.5);
        ctx.shadowBlur = 0;
    }
}

export {stardust,cometTrails};

const SACRED={TRINITY:3};
function triangle(ctx, size, angle) {
    for(let i = 0; i <= SACRED.TRINITY; i++){
        const a = angle + i / SACRED.TRINITY * Math.PI * 2;
        if (i) ctx.lineTo(Math.cos(a) * size, Math.sin(a) * size);
        else ctx.moveTo(Math.cos(a) * size, Math.sin(a) * size);
    }
}
export const MERKABA = {
    path (ctx, x, y, size, angle) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        ctx.beginPath();
        triangle(ctx, size, 0);
        triangle(ctx, size, Math.PI / SACRED.TRINITY);
        ctx.restore();
    },
    stroked: true,
    turn: Math.PI / SACRED.TRINITY
};
const BEAD_PX = 60;
const BEAD_RATE = 0.1;
function merkabaBeads(ctx, s, k) {
    const { primary, secondary, accent } = s.pal;
    const glowIntensity = L.glowIntensity * moving.glow;
    const count = Math.max(1, Math.floor(s.chain * L.quality * L.particleDensity * moving.density / BEAD_PX));
    ctx.globalAlpha = moving.alpha;
    for(let i = 0; i < count; i++){
        const T = wrap((i + 0.5) / count + k.linkFlow * BEAD_RATE);
        const u = s.local(T);
        if (!s.within(u)) continue;
        along(s, u);
        const size = L.thickness * 3 * grown(s, T);
        ctx.lineWidth = size * 0.18;
        MERKABA.path(ctx, here[0], here[1], size, k.linkPhase);
        shine(ctx, MERKABA, here[0], here[1], size, k.linkPhase, primary, secondary, glowIntensity);
        ctx.shadowBlur = 0;
        DOT.path(ctx, here[0], here[1], size * 0.25, 0);
        ctx.fillStyle = accent;
        ctx.fill();
    }
}

export {merkabaBeads};
