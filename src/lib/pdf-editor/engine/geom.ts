/** 仿射矩阵 [a b c d e f]，行向量约定：p' = p × M，与 PDF 规范一致。 */
export type Mat = [number, number, number, number, number, number];
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const ID: Mat = [1, 0, 0, 1, 0, 0];

/** 先施加 m，再施加 n。 */
export const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

export const det = (m: Mat) => m[0] * m[3] - m[1] * m[2];

export function inv(m: Mat): Mat {
  const d = det(m);
  if (Math.abs(d) < 1e-14) throw new Error("矩阵不可逆");
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}

export const apply = (m: Mat, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

export function boundsOf(points: Iterable<[number, number]>): Rect {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return x1 < x0 ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const rectOf = (m: Mat, x = 0, y = 0, w = 1, h = 1): Rect =>
  boundsOf([apply(m, x, y), apply(m, x + w, y), apply(m, x, y + h), apply(m, x + w, y + h)]);

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
}

export function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export const contains = (o: Rect, i: Rect, tol = 0) =>
  i.x >= o.x - tol && i.y >= o.y - tol && i.x + i.w <= o.x + o.w + tol && i.y + i.h <= o.y + o.h + tol;

/** PDF 数字：最多 4 位小数，不用科学计数法。 */
export function fmt(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const r = Math.round(n * 1e4) / 1e4;
  if (r === 0) return "0";
  return Number.isInteger(r) ? String(r) : r.toFixed(4).replace(/0+$/, "");
}
/** 文本矩阵：旋转分量多给两位，位移 5 位。 */
export const fmtMat = (m: Mat) =>
  m
    .map((v, i) => {
      const t = v.toFixed(i < 4 ? 7 : 5).replace(/\.?0+$/, "");
      return t === "-0" || t === "" ? "0" : t;
    })
    .join(" ");
