interface Shapes {
  reach: Path2D;
  creases: Path2D;
  knuckles: Path2D;
  cuff: Path2D;
  clasp: Path2D[];
  clasped: Path2D;
  cuffs: Path2D;
}

type Context = CanvasRenderingContext2D;
export function build(): Shapes;
export function glove(ctx: Context, shapes: Shapes, palm: boolean, x: number, y: number, turn: number, size: number, cuff: string, stretch?: number): void;
export function clasp(ctx: Context, shapes: Shapes, x: number, y: number, turn: number, size: number, flip: boolean, cuff: string, slot: number): void;
export function shine(ctx: Context, x: number, y: number, unit: number, progress: number, tint: string, lit: boolean): void;
