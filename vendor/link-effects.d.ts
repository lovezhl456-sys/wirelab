// 画布适配层向三种连线绘制函数传递相同的弧长采样与时钟。
interface Segment {
  chain: number;
  len: number;
  u0: number;
  path: { length: number; find(position: number, out: Float64Array): void };
  pal: { primary: string; secondary: string; accent: string };
  local(position: number): number;
  within(position: number): boolean;
}

type Painter = (
  ctx: CanvasRenderingContext2D,
  segment: Segment,
  clock: { linkFlow: number; linkPhase: number; linkDir: number }
) => void;

export const stardust: Painter;
export const cometTrails: Painter;
export const merkabaBeads: Painter;
