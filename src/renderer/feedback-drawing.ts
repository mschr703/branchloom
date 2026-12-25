export interface Point { x: number; y: number }
/** A circle goes from one corner to the other, a line through all of its points. Both in pixels of the picture. */
export interface Mark { kind: 'pen' | 'circle'; points: Point[] }

/** Stands out in light and dark pictures, together with its white edge. */
const RED = '#e3342b', EDGE = '#ffffff';
/** A click without a movement is no mark. */
const SMALLEST = 4;

export const isMark = ({ points }: Mark, scale: number): boolean =>
  points.some(({ x, y }) => Math.hypot(x - points[0]!.x, y - points[0]!.y) >= SMALLEST * scale);

function trace(context: CanvasRenderingContext2D, { kind, points }: Mark): void {
  const first = points[0]!, last = points.at(-1)!;
  context.beginPath();
  if (kind === 'circle') {
    context.ellipse((first.x + last.x) / 2, (first.y + last.y) / 2, Math.abs(last.x - first.x) / 2, Math.abs(last.y - first.y) / 2, 0, 0, 2 * Math.PI);
    return;
  }
  context.moveTo(first.x, first.y);
  for (let index = 1; index < points.length - 1; index++) {
    const { x, y } = points[index]!, next = points[index + 1]!;
    context.quadraticCurveTo(x, y, (x + next.x) / 2, (y + next.y) / 2);
  }
  context.lineTo(last.x, last.y);
}

/** `scale`: pixels of the picture for each pixel on the screen, so a line looks the same on every screen. */
export function drawMarks(context: CanvasRenderingContext2D, image: CanvasImageSource, marks: readonly Mark[], scale: number): void {
  const { width, height } = context.canvas;
  context.drawImage(image, 0, 0, width, height);
  context.lineCap = context.lineJoin = 'round';
  for (const mark of marks) for (const [color, line] of [[EDGE, 8], [RED, 4.5]] as const) {
    trace(context, mark);
    context.strokeStyle = color;
    context.lineWidth = line * scale;
    context.stroke();
  }
}
