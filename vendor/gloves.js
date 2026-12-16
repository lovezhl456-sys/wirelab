// AEmotionStudio, GPL-3.0-or-later. Adapted from commit 3b61fb70f12b. See NOTICE.txt.
const WRISTS = [[-26.9, -3.2], [27, -5.2]];
function translucent(hex,alpha){const n=parseInt(hex.slice(1),16);return 'rgba('+[(n>>16)&255,(n>>8)&255,n&255,alpha].join(',')+')';}
const WHITE = '#fdfdfd';
const INK = '#1d1d24';
const OUTLINE = 1.6;
const BLUSH = 'rgba(255, 110, 150, 0.55)';
function finger(path, x1, y1, x2, y2, r) {
    const turn = Math.atan2(y2 - y1, x2 - x1);
    path.moveTo(x1 + r * Math.sin(turn), y1 - r * Math.cos(turn));
    path.arc(x2, y2, r, turn - Math.PI / 2, turn + Math.PI / 2);
    path.arc(x1, y1, r, turn + Math.PI / 2, turn + 1.5 * Math.PI);
    path.closePath();
}
function build() {
    const reach = new Path2D();
    reach.roundRect(-1, -9, 20, 19, 7);
    const tips = [
        [
            -6.3,
            31
        ],
        [
            -1.7,
            34
        ],
        [
            2.9,
            32
        ],
        [
            7.3,
            28
        ]
    ];
    for (const [y, tip] of tips)finger(reach, 14, y, tip, y, 2.55);
    finger(reach, 7, -6.5, 19, -11.5, 3);
    const knuckles = new Path2D();
    for (const y of [
        -4,
        0.5,
        5
    ]){
        knuckles.moveTo(2.5, 0.9 * y);
        knuckles.lineTo(9, y);
    }
    const creases = new Path2D();
    for(let i = 1; i < tips.length; i++){
        const y = (tips[i - 1][0] + tips[i][0]) / 2;
        const tip = Math.min(tips[i - 1][1], tips[i][1]) - 2.5;
        knuckles.moveTo(23, y);
        knuckles.lineTo(tip, y);
        creases.moveTo(19, y);
        creases.lineTo(tip, y);
    }
    creases.moveTo(10, -6.4);
    creases.quadraticCurveTo(14, -7.4, 17.5, -9.2);
    const cuff = new Path2D();
    cuff.roundRect(-10, -9.5, 10.5, 19, 4);
    const hands = new Path2D('M-25.6-12.5C-17.2-12-8.1-10.7-0.3-8.8C8.8-10.1 17.9-11.4 24.4-13.3C26.8-7.8 28.1-1.3 26.8 2.9C24.4 6.5 21.8 9.8 19.2 13C15.3 18.9 8.8 24.7 1.3 25C-1.6 25-3.5 24.1-4.8 23.1L-18.5 13.7C-21.1 11.7-23.7 9.1-27.6 6.2C-27.8 0-27.3-6.5-25.6-12.5Z');
    const curled = [
        [
            -6,
            20.9,
            -3.9,
            22.5,
            2.5
        ],
        [
            -9.8,
            18.1,
            -7.7,
            19.6,
            2.7
        ],
        [
            -13.9,
            15,
            -11.8,
            16.5,
            2.9
        ],
        [
            -18.3,
            11.6,
            -16.2,
            13.1,
            2.9
        ]
    ].map(([x1, y1, x2, y2, r])=>{
        const path = new Path2D();
        finger(path, x1, y1, x2, y2, r);
        return path;
    });
    const clasped = new Path2D('M0-6.8C-6.1-5.9-10.9-4.5-11.3-2.3C-11.6-0.5-8.7-0.1-5.2-0.5C2.3-1.3 10.8-0.3 17.7 2.9L19.5 11.4M2.3 15.9L7 20.8M6.9 10.7L14 17.7');
    const cuffs = new Path2D('M-25.6-12.5C-23-12.3-21.1-12.2-19.8-12L-20.8 8.1C-23 7.5-25.6 6.8-27.6 6.2C-27.8 0-27.3-6.5-25.6-12.5ZM19.2-12C21.2-12.5 22.9-12.9 24.4-13.3C26.8-7.8 28.1-1.3 26.8 2.9C25.5 4.2 24.2 5.2 22.9 6.2C22.5 0 20.8-6.5 19.2-12Z');
    return {
        reach,
        knuckles,
        creases,
        cuff,
        clasp: [
            hands,
            ...curled
        ],
        clasped,
        cuffs
    };
}
function inked(ctx, path, colour) {
    ctx.lineWidth = 2 * OUTLINE;
    ctx.strokeStyle = INK;
    ctx.stroke(path);
    ctx.fillStyle = colour;
    ctx.fill(path);
}
function arm(ctx, from, x, y, colour) {
    const d = Math.hypot(x - from, y);
    const nx = -y / d;
    const ny = (x - from) / d;
    const path = new Path2D();
    path.moveTo(from + 3 * nx, 3 * ny);
    path.lineTo(x + 5.5 * nx, y + 5.5 * ny);
    path.lineTo(x - 5.5 * nx, y - 5.5 * ny);
    path.lineTo(from - 3 * nx, -3 * ny);
    path.closePath();
    inked(ctx, path, colour);
}
function place(ctx, x, y, turn, size, flip) {
    ctx.translate(x, y);
    ctx.rotate(turn);
    ctx.scale(size, flip ? -size : size);
}
function glove(ctx, s, palm, x, y, turn, size, cuff, stretch = 0) {
    ctx.save();
    place(ctx, x, y, turn, size, palm);
    if (stretch > 8) arm(ctx, -stretch, -8, 0, cuff);
    inked(ctx, s.reach, WHITE);
    ctx.lineWidth = 1.2;
    ctx.stroke(palm ? s.creases : s.knuckles);
    inked(ctx, s.cuff, cuff);
    ctx.restore();
}
function clasp(ctx, s, x, y, turn, size, flip, cuff, slot) {
    ctx.save();
    place(ctx, x, y, flip ? turn + Math.PI : turn, size, false);
    const [wx, wy] = WRISTS[flip ? 0 : 1];
    const from = flip ? -slot : slot;
    if (Math.abs(from) > Math.abs(wx)) arm(ctx, from, wx, wy, cuff);
    for (const part of s.clasp)inked(ctx, part, WHITE);
    ctx.lineWidth = 1.2;
    ctx.stroke(s.clasped);
    inked(ctx, s.cuffs, cuff);
    ctx.restore();
}
function shine(ctx, x, y, unit, p, tint, lit) {
    const grown = 1 - (1 - p) ** 3;
    const core = lit ? WHITE : tint;
    const glow = 0.3 + 0.5 * (1 - p);
    const r = (30 + 40 * grown) * unit;
    ctx.save();
    if (lit) ctx.globalCompositeOperation = 'lighter';
    const aura = ctx.createRadialGradient(x, y, 0, x, y, r);
    aura.addColorStop(0, translucent(core, glow));
    aura.addColorStop(0.45, translucent(tint, glow * 0.6));
    aura.addColorStop(1, translucent(tint, 0));
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
    if (p < 1) {
        ctx.globalAlpha = 1 - p;
        ctx.fillStyle = core;
        ctx.beginPath();
        for(let i = 0; i < 10; i++){
            const turn = i * Math.PI / 5 + 0.35 * grown;
            const [c, s] = [
                Math.cos(turn),
                Math.sin(turn)
            ];
            const from = (18 + 6 * grown) * unit;
            const to = from + (i % 2 ? 22 : 34) * grown * unit;
            const w = 3 * unit;
            ctx.moveTo(x + c * from - s * w, y + s * from + c * w);
            ctx.lineTo(x + c * to, y + s * to);
            ctx.lineTo(x + c * from + s * w, y + s * from - c * w);
            ctx.closePath();
        }
        ctx.fill();
        const k = 4 * Math.sin(Math.PI * Math.min(1, 1.4 * p)) * unit;
        ctx.beginPath();
        for(let i = 0; i < 6; i++){
            const turn = i * Math.PI / 3 + 0.5;
            const far = (26 + 44 * grown) * unit;
            const sx = x + far * Math.cos(turn);
            const sy = y + far * Math.sin(turn);
            ctx.moveTo(sx, sy - 1.6 * k);
            ctx.quadraticCurveTo(sx, sy, sx + k, sy);
            ctx.quadraticCurveTo(sx, sy, sx, sy + 1.6 * k);
            ctx.quadraticCurveTo(sx, sy, sx - k, sy);
            ctx.quadraticCurveTo(sx, sy, sx, sy - 1.6 * k);
        }
        ctx.fill();
    }
    ctx.restore();
}

export {build,glove,clasp,shine};
