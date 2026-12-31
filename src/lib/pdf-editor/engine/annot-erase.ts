/** 橡皮擦的几何部分：从笔迹中精确切掉离擦除路径太近的部分。 */
import type { Pt } from "./annot-base";
import { smoothSegments } from "./annot-draw";

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** 线段 a→b 上离线段 c-d 不超过 r 的参数区间。点到线段的距离沿直线是凸函数，所以只会是一段。 */
function within(a: Pt, b: Pt, c: Pt, d: Pt, r: number): [number, number] | null {
  const dist = (t: number) => distToSegment([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], c, d);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 48; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (dist(m1) < dist(m2)) hi = m2;
    else lo = m1;
  }
  const best = (lo + hi) / 2;
  if (dist(best) > r) return null;
  const edge = (outside: number, inside: number) => {
    if (dist(outside) <= r) return outside;
    for (let i = 0; i < 40; i++) {
      const m = (outside + inside) / 2;
      if (dist(m) <= r) inside = m;
      else outside = m;
    }
    return (outside + inside) / 2;
  };
  return [edge(0, best), edge(1, best)];
}

/** 按平滑曲线加密取样，切断后两边的形状与原来一致 */
function densify(points: Pt[]): Pt[] {
  const { p, curves } = smoothSegments(points);
  if (p.length < 3) return p;
  const out: Pt[] = [p[0]];
  for (const [a, b, c, d] of curves) {
    const n = Math.max(1, Math.ceil(Math.hypot(d[0] - a[0], d[1] - a[1]) / 2));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const s = 1 - t;
      out.push(
        [0, 1].map((k) => s * s * s * a[k] + 3 * s * s * t * b[k] + 3 * s * t * t * c[k] + t * t * t * d[k]) as Pt,
      );
    }
  }
  return out;
}

/** 返回切剩下的若干段；没碰到时返回 null */
export function eraseStroke(stroke: Pt[], path: Pt[], r: number): Pt[][] | null {
  const eraser: [Pt, Pt][] = path.length > 1 ? path.slice(1).map((q, i) => [path[i], q]) : path.map((q) => [q, q]);
  if (!eraser.length || !stroke.length) return null;
  if (stroke.length === 1) return eraser.some(([c, d]) => distToSegment(stroke[0], c, d) <= r) ? [] : null;
  const dense = densify(stroke);
  if (dense.length === 1) return eraser.some(([c, d]) => distToSegment(dense[0], c, d) <= r) ? [] : null;
  const pieces: Pt[][] = [];
  let current: Pt[] = [];
  let hit = false;
  const flush = () => {
    const len = current.reduce(
      (n, q, i) => (i ? n + Math.hypot(q[0] - current[i - 1][0], q[1] - current[i - 1][1]) : 0),
      0,
    );
    // 切口处残留的碎屑不保留
    if (len > 0.5) pieces.push(current);
    current = [];
  };
  for (let i = 0; i + 1 < dense.length; i++) {
    const a = dense[i];
    const b = dense[i + 1];
    const cut = eraser
      .map(([c, d]) => within(a, b, c, d, r))
      .filter((v): v is [number, number] => !!v)
      .sort((x, y) => x[0] - y[0]);
    const at = (t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (!cut.length) {
      if (!current.length) current.push(a);
      current.push(b);
      continue;
    }
    hit = true;
    let from = 0;
    for (const [t0, t1] of cut) {
      if (t0 > from + 1e-6) {
        if (!current.length) current.push(at(from));
        current.push(at(t0));
      }
      flush();
      from = Math.max(from, t1);
    }
    if (from < 1 - 1e-6) current = [at(from), b];
  }
  flush();
  return hit ? pieces : null;
}
