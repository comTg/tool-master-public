import type { Mat, Point, Rect } from "@/lib/pdf-editor/protocol";

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

/** 先 a 后 b（p' = p × a × b） */
export function mul(a: Mat, b: Mat): Mat {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

export function apply(m: Mat, x: number, y: number): Point {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function invert(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-9;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];

export function scaleAbout(cx: number, cy: number, sx: number, sy: number): Mat {
  return [sx, 0, 0, sy, cx - cx * sx, cy - cy * sy];
}

export function rotateAbout(cx: number, cy: number, angle: number): Mat {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c, s, -s, c, cx - cx * c + cy * s, cy - cx * s - cy * c];
}

export function boundsOf(points: Point[]): Rect {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** 单位正方形经 m 映射后的四角：左上、右上、右下、左下 */
export function corners(m: Mat): [Point, Point, Point, Point] {
  return [apply(m, 0, 0), apply(m, 1, 0), apply(m, 1, 1), apply(m, 0, 1)];
}

export const unionRects = (rects: Rect[]): Rect =>
  boundsOf(
    rects.flatMap((r): Point[] => [
      [r.x, r.y],
      [r.x + r.w, r.y + r.h],
    ]),
  );

export const rectFrom = (a: Point, b: Point): Rect => ({
  x: Math.min(a[0], b[0]),
  y: Math.min(a[1], b[1]),
  w: Math.abs(a[0] - b[0]),
  h: Math.abs(a[1] - b[1]),
});

export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const containsRect = (a: Rect, b: Rect) =>
  b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
export const inRect = (r: Rect, p: Point, tol = 0) =>
  p[0] >= r.x - tol && p[0] <= r.x + r.w + tol && p[1] >= r.y - tol && p[1] <= r.y + r.h + tol;
export const frameOfRect = (r: Rect): Mat => [r.w || 1e-6, 0, 0, r.h || 1e-6, r.x, r.y];
export const center = (r: Rect): Point => [r.x + r.w / 2, r.y + r.h / 2];

export function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
