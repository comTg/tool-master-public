/** 批注外观：从批注字典的标准字段算出内容流和 Rect。只读，不改文档（嵌字体除外）。 */
import type { PDFDict, PDFObject } from "@cantoo/pdf-lib";
import type { AnnotType, RGB } from "../protocol";
import {
  type Box,
  type Drawing,
  MARKUP,
  type Pt,
  borderWidth,
  boxOfPoints,
  colorOf,
  dashOf,
  dictAt,
  f,
  grow,
  inkOf,
  innerBox,
  lineEnds,
  measureLabel,
  nameAt,
  numAt,
  nums,
  quadsOf,
  rectBox,
  round,
  scaleOf,
  signedArea,
  textAt,
  textStyleOf,
  unionBox,
  verticesOf,
} from "./annot-base";
import type { Face } from "./donor";
import { fmt6 } from "./edit";
import { type Mat, apply, inv, mul } from "./geom";
import { N } from "./pdfobj";
import type { Store } from "./store";
import { type Fonts, Painter, fontsFor, metrics, pickFace, widthOf, wrap } from "./textlayout";

export interface Env {
  store: Store;
  /** 页面视图矩阵 */
  view: Mat;
  fonts?: Fonts;
  /** 自由文本装不下时向下撑高 */
  autoHeight?: boolean;
}

export const NOTE_SIZE = 20;
/** 标记我们自己生成的图片图章：外来图章的外观无法重建 */
export const STAMP_IMAGE = "PeImg";
const LABEL_SIZE = 9;
const TEXT_LINE = 1.25;

export const DEFAULT_COLOR: Partial<Record<AnnotType, RGB>> = {
  highlight: [1, 0.86, 0.2],
  underline: [0.09, 0.62, 0.32],
  strikeout: [0.9, 0.2, 0.2],
  squiggly: [0.9, 0.2, 0.2],
  ink: [0.9, 0.22, 0.2],
  square: [0.9, 0.22, 0.2],
  circle: [0.9, 0.22, 0.2],
  line: [0.9, 0.22, 0.2],
  arrow: [0.9, 0.22, 0.2],
  polygon: [0.9, 0.22, 0.2],
  polyline: [0.9, 0.22, 0.2],
  cloud: [0.9, 0.22, 0.2],
  distance: [0.08, 0.42, 0.82],
  perimeter: [0.08, 0.42, 0.82],
  area: [0.08, 0.42, 0.82],
  caret: [0.9, 0.2, 0.2],
  replace: [0.9, 0.2, 0.2],
  note: [1, 0.8, 0.22],
  redact: [0.86, 0.1, 0.1],
  stamp: [0.82, 0.12, 0.12],
};

/**
 * 按「页面上看到的方向」排版用的局部坐标系：原点在框的左上角，x 向右、y 向下。
 * rotate 是创建时的页面旋转（写在批注的 /Rotate 里），页面以后再转，内容跟着页面走。
 */
export function frameOf(box: Box, rotate: number): { m: Mat; w: number; h: number } {
  const [x0, y0, x1, y1] = box;
  const W = x1 - x0;
  const H = y1 - y0;
  const r = ((rotate % 360) + 360) % 360;
  if (r === 90) return { m: [0, 1, 1, 0, x0, y0], w: H, h: W };
  if (r === 180) return { m: [-1, 0, 0, 1, x1, y0], w: W, h: H };
  if (r === 270) return { m: [0, -1, -1, 0, x1, y1], w: H, h: W };
  return { m: [1, 0, 0, -1, x0, y1], w: W, h: H };
}
const cm = (m: Mat) => `${m.map(fmt6).join(" ")} cm`;

// ---------------------------------------------------------------- 路径

/** 中心线过各点的平滑曲线（向心 Catmull-Rom，避免鼠标采样不均时打结） */
export function smoothSegments(points: Pt[]): { p: Pt[]; curves: [Pt, Pt, Pt, Pt][] } {
  const p = points.filter((q, i) => !i || Math.hypot(q[0] - points[i - 1][0], q[1] - points[i - 1][1]) > 0.05);
  const curves: [Pt, Pt, Pt, Pt][] = [];
  const dist = (a: Pt, b: Pt) => Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1]));
  for (let i = 0; i + 1 < p.length; i++) {
    const p1 = p[i];
    const p2 = p[i + 1];
    const p0 = p[i - 1] ?? p1;
    const p3 = p[i + 2] ?? p2;
    const d1 = dist(p0, p1);
    const d2 = dist(p1, p2);
    const d3 = dist(p2, p3);
    const ctrl = (a: Pt, b: Pt, c: Pt, da: number, db: number): Pt =>
      da < 1e-4
        ? b
        : ([0, 1].map(
            (k) =>
              (da * da * c[k] - db * db * a[k] + (2 * da * da + 3 * da * db + db * db) * b[k]) / (3 * da * (da + db)),
          ) as Pt);
    curves.push([p1, ctrl(p0, p1, p2, d1, d2), ctrl(p3, p2, p1, d3, d2), p2]);
  }
  return { p, curves };
}

function smoothPath(points: Pt[]): { ops: string; hull: Pt[] } {
  const { p, curves } = smoothSegments(points);
  if (!p.length) return { ops: "", hull: [] };
  // 零长度子路径配圆头线帽会画成一个圆点
  if (p.length === 1) return { ops: `${f(...p[0])} m ${f(...p[0])} l`, hull: p };
  if (p.length === 2) return { ops: `${f(...p[0])} m ${f(...p[1])} l`, hull: p };
  return {
    ops: `${f(...p[0])} m ${curves.map((c) => `${f(...c[1], ...c[2], ...c[3])} c`).join(" ")}`,
    hull: [p[0], ...curves.flatMap((c) => [c[1], c[2], c[3]])],
  };
}

function ellipsePath([x0, y0, x1, y1]: Box): string {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = (x1 - x0) / 2;
  const ry = (y1 - y0) / 2;
  const kx = rx * 0.5523;
  const ky = ry * 0.5523;
  return (
    `${f(x1, cy)} m ${f(x1, cy + ky, cx + kx, y1, cx, y1)} c ${f(cx - kx, y1, x0, cy + ky, x0, cy)} c ` +
    `${f(x0, cy - ky, cx - kx, y0, cx, y0)} c ${f(cx + kx, y0, x1, cy - ky, x1, cy)} c h`
  );
}

function roundedRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = r * 0.5523;
  return (
    `${f(x + r, y)} m ${f(x + w - r, y)} l ${f(x + w - r + k, y, x + w, y + r - k, x + w, y + r)} c ` +
    `${f(x + w, y + h - r)} l ${f(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h)} c ` +
    `${f(x + r, y + h)} l ${f(x + r - k, y + h, x, y + h - r + k, x, y + h - r)} c ` +
    `${f(x, y + r)} l ${f(x, y + r - k, x + r - k, y, x + r, y)} c h`
  );
}

const polyPath = (p: Pt[], close: boolean) =>
  p.map((q, i) => `${f(...q)} ${i ? "l" : "m"}`).join(" ") + (close ? " h" : "");

/** 从角度 a0 逆时针扫 sweep 的圆弧（不含起点的 moveTo） */
function arc([cx, cy]: Pt, r: number, a0: number, sweep: number): { ops: string; hull: Pt[] } {
  const n = Math.max(1, Math.ceil(sweep / (Math.PI / 2)));
  const step = sweep / n;
  const k = (4 / 3) * Math.tan(step / 4) * r;
  let ops = "";
  const hull: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + step * i;
    const b = a + step;
    const c1: Pt = [cx + r * Math.cos(a) - k * Math.sin(a), cy + r * Math.sin(a) + k * Math.cos(a)];
    const c2: Pt = [cx + r * Math.cos(b) + k * Math.sin(b), cy + r * Math.sin(b) - k * Math.cos(b)];
    const end: Pt = [cx + r * Math.cos(b), cy + r * Math.sin(b)];
    ops += ` ${f(...c1, ...c2, ...end)} c`;
    hull.push(c1, c2, end);
  }
  return { ops, hull };
}

/**
 * 云线：沿轮廓等距放圆（顶点上一定有一个，转角因此是圆的），每个圆只画露在外面的那段弧。
 */
function cloudPath(vertices: Pt[], r: number): { ops: string; hull: Pt[] } {
  let p = vertices.filter((q, i) => {
    const prev = vertices[(i + vertices.length - 1) % vertices.length];
    return vertices.length < 2 || Math.hypot(q[0] - prev[0], q[1] - prev[1]) > 0.5;
  });
  if (p.length < 2) return { ops: "", hull: vertices };
  // 统一成逆时针，外侧就总在前进方向右边
  if (signedArea(p) < 0) p = [...p].reverse();
  const centers: Pt[] = [];
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (r * 1.55)));
    for (let k = 0; k < n; k++) centers.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  });
  const meet = (a: Pt, b: Pt): Pt => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const d = Math.hypot(dx, dy) || 1;
    const h = Math.sqrt(Math.max(0, r * r - (d * d) / 4));
    return [(a[0] + b[0]) / 2 + (dy / d) * h, (a[1] + b[1]) / 2 - (dx / d) * h];
  };
  const sweepOf = (c: Pt, from: Pt, to: Pt) => {
    const v = (Math.atan2(to[1] - c[1], to[0] - c[0]) - Math.atan2(from[1] - c[1], from[0] - c[0])) % (Math.PI * 2);
    return v < 0 ? v + Math.PI * 2 : v;
  };
  // 凹角处两个交点会前后颠倒（弧几乎绕整圈），去掉那个圆让两侧直接相交，否则会打结
  for (let i = 0; i < centers.length && centers.length > 3; ) {
    const n = centers.length;
    const prev = centers[(i + n - 1) % n];
    const c = centers[i];
    const next = centers[(i + 1) % n];
    if (
      sweepOf(c, meet(prev, c), meet(c, next)) > Math.PI * 1.7 &&
      Math.hypot(next[0] - prev[0], next[1] - prev[1]) < r * 1.98
    ) {
      centers.splice(i, 1);
      i = Math.max(0, i - 1);
    } else i++;
  }
  const cross = centers.map((a, i) => meet(a, centers[(i + 1) % centers.length]));
  let ops = `${f(...cross.at(-1)!)} m`;
  const hull: Pt[] = [...cross];
  centers.forEach((c, i) => {
    const from = cross[(i + centers.length - 1) % centers.length];
    const to = cross[i];
    const sweep = sweepOf(c, from, to);
    if (sweep > Math.PI * 1.7) {
      ops += ` ${f(...to)} l`;
      return;
    }
    const a = arc(c, r, Math.atan2(from[1] - c[1], from[0] - c[0]), sweep);
    ops += a.ops;
    hull.push(...a.hull);
  });
  return { ops: `${ops} h`, hull };
}

// ---------------------------------------------------------------- 文本标记

function drawMarkup(store: Store, d: PDFDict, type: AnnotType, color: RGB): Drawing {
  const quads = quadsOf(store, d);
  let ops = "";
  const box = boxOfPoints(quads.flat()).map(round) as Box;
  const states: Drawing["states"] = {};
  for (const [tl, , bl, br] of quads) {
    const h = Math.hypot(tl[0] - bl[0], tl[1] - bl[1]) || 1;
    const w = Math.hypot(br[0] - bl[0], br[1] - bl[1]) || 1;
    const up: Pt = [(tl[0] - bl[0]) / h, (tl[1] - bl[1]) / h];
    const along: Pt = [(br[0] - bl[0]) / w, (br[1] - bl[1]) / w];
    const at = (x: number, y: number): Pt => [bl[0] + along[0] * x + up[0] * y, bl[1] + along[1] * x + up[1] * y];
    if (type === "highlight") {
      // 两端略鼓，接近手工荧光笔；鼓出量要留在 BBox 内
      const bulge = Math.min(h * 0.12, w / 4);
      ops +=
        `${f(...color)} rg ${f(...at(bulge / 2, 0))} m ${f(...at(w - bulge / 2, 0))} l ` +
        `${f(...at(w + bulge / 6, h * 0.25), ...at(w + bulge / 6, h * 0.75), ...at(w - bulge / 2, h))} c ` +
        `${f(...at(bulge / 2, h))} l ${f(...at(-bulge / 6, h * 0.75), ...at(-bulge / 6, h * 0.25), ...at(bulge / 2, 0))} c h f\n`;
    } else if (type === "underline" || type === "strikeout") {
      const lw = Math.min(3, Math.max(0.6, h / 15));
      const y = type === "underline" ? h * 0.09 : h * 0.46;
      ops += `${f(...color)} RG ${f(lw)} w ${f(...at(0, y))} m ${f(...at(w, y))} l S\n`;
    } else if (type === "squiggly") {
      const amp = Math.min(2, Math.max(0.7, h * 0.06));
      const lw = Math.min(1.6, Math.max(0.5, h / 20));
      const y = amp + lw / 2;
      const half = amp * 2;
      ops += `${f(...color)} RG ${f(lw)} w 1 J 1 j ${f(...at(0, y))} m`;
      let x = 0;
      let dir = 1;
      while (x < w - 1e-3) {
        const step = Math.min(half, w - x);
        // 三次曲线的峰值是控制点偏移的 3/4
        const k = (amp * 4 * dir * step) / half / 3;
        ops += ` ${f(...at(x + step / 3, y + k), ...at(x + (step * 2) / 3, y + k), ...at(x + step, y))} c`;
        x += step;
        dir = -dir;
      }
      ops += " S\n";
    } else {
      const lw = 0.8;
      const i = lw / 2;
      states.PeFill = { ca: 0.14 };
      states.PeLine = { ca: 1 };
      const path = polyPath([at(i, i), at(w - i, i), at(w - i, h - i), at(i, h - i)], true);
      ops += `q /PeFill gs ${f(...color)} rg ${path} f Q q /PeLine gs ${f(...color)} RG ${f(lw)} w ${path} S Q\n`;
    }
  }
  return { ops, box, alpha: 1, blend: type === "highlight" ? "Multiply" : undefined, states };
}

// ---------------------------------------------------------------- 图形

function drawInk(store: Store, d: PDFDict, color: RGB): Drawing {
  const w = borderWidth(store, d);
  const marker = d.has(N("PeHL"));
  // 荧光笔用方头线帽
  let ops = `${f(...color)} RG ${f(w)} w ${marker ? 2 : 1} J 1 j\n`;
  const hull: Pt[] = [];
  for (const s of inkOf(store, d)) {
    const path = smoothPath(s);
    if (path.ops) ops += `${path.ops} S\n`;
    hull.push(...path.hull);
  }
  return {
    ops,
    box: grow(boxOfPoints(hull), (marker ? w * 0.71 : w / 2) + 1),
    alpha: 1,
    blend: marker ? "Multiply" : undefined,
  };
}

function drawShape(store: Store, d: PDFDict, type: "square" | "circle", color: RGB | undefined): Drawing {
  const box = rectBox(store, d);
  const fill = colorOf(store, d, "IC");
  const w = color ? borderWidth(store, d) : 0;
  const rd = nums(store, d, "RD") ?? [0, 0, 0, 0];
  const inner: Box = [box[0] + rd[0] + w / 2, box[1] + rd[3] + w / 2, box[2] - rd[2] - w / 2, box[3] - rd[1] - w / 2];
  inner[2] = Math.max(inner[0], inner[2]);
  inner[3] = Math.max(inner[1], inner[3]);
  const path =
    type === "circle" ? ellipsePath(inner) : `${f(inner[0], inner[1], inner[2] - inner[0], inner[3] - inner[1])} re`;
  const stroke = w > 0 && color;
  const dash = dashOf(store, d);
  let ops = "";
  if (fill) ops += `${f(...fill)} rg `;
  if (stroke) ops += `${f(...color)} RG ${f(w)} w ${dash ? `[${f(...dash)}] 0 d ` : ""}`;
  ops += `${path} ${fill && stroke ? "B" : fill ? "f" : stroke ? "S" : "n"}\n`;
  return { ops, box, alpha: 1 };
}

/** 箭头：tip 为尖端，u 为指向尖端的单位向量 */
function arrowHead(tip: Pt, u: Pt, size: number): [Pt, Pt] {
  const half = size * 0.45;
  const base: Pt = [tip[0] - u[0] * size, tip[1] - u[1] * size];
  return [
    [base[0] - u[1] * half, base[1] + u[0] * half],
    [base[0] + u[1] * half, base[1] - u[0] * half],
  ];
}
const unit = (from: Pt, to: Pt): Pt => {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return len > 1e-6 ? [(to[0] - from[0]) / len, (to[1] - from[1]) / len] : [1, 0];
};

function drawLine(store: Store, d: PDFDict, color: RGB): Drawing {
  const l = nums(store, d, "L")!;
  const a: Pt = [l[0], l[1]];
  const b: Pt = [l[2], l[3]];
  const w = borderWidth(store, d);
  const fill = colorOf(store, d, "IC") ?? color;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const u = unit(a, b);
  const ends = lineEnds(store, d);
  const headCount = ends.filter((e) => e === "OpenArrow" || e === "ClosedArrow").length;
  const size = Math.min(w * 3.6 + 5, headCount ? (len / headCount) * 0.9 : len);
  const hull: Pt[] = [a, b];
  let heads = "";
  let start = a;
  let stop = b;
  ends.forEach((e, i) => {
    if (e === "None" || len < 1e-6) return;
    const tip = i ? b : a;
    const s = i ? 1 : -1;
    if (e === "Butt") {
      const t = 4 + w;
      const p: Pt = [tip[0] - u[1] * t, tip[1] + u[0] * t];
      const q: Pt = [tip[0] + u[1] * t, tip[1] - u[0] * t];
      hull.push(p, q);
      heads += `${f(...p)} m ${f(...q)} l S\n`;
      return;
    }
    const [p, q] = arrowHead(tip, [u[0] * s, u[1] * s], size);
    hull.push(p, q);
    if (e === "ClosedArrow") {
      // 线段缩进到箭头内部，圆线帽才不会从尖端冒出来
      const back: Pt = [tip[0] - u[0] * size * 0.8 * s, tip[1] - u[1] * size * 0.8 * s];
      if (i) stop = back;
      else start = back;
      heads += `${f(...tip)} m ${f(...p)} l ${f(...q)} l h f\n`;
    } else heads += `${f(...p)} m ${f(...tip)} l ${f(...q)} l S\n`;
  });
  const dash = dashOf(store, d);
  const ops =
    `${f(...color)} RG ${f(...fill)} rg ${f(w)} w 1 J 1 j\n` +
    `q ${dash ? `[${f(...dash)}] 0 d ` : ""}${f(...start)} m ${f(...stop)} l S Q\n${heads}`;
  return { ops, box: grow(boxOfPoints(hull), w / 2 + 1), alpha: 1 };
}

function drawPoly(store: Store, d: PDFDict, type: AnnotType, color: RGB): Drawing {
  const p = verticesOf(store, d);
  const w = borderWidth(store, d);
  const closed = type === "polygon" || type === "cloud" || type === "area";
  const fill = closed ? colorOf(store, d, "IC") : undefined;
  const dash = dashOf(store, d);
  const style = `${fill ? `${f(...fill)} rg ` : ""}${f(...color)} RG ${f(w)} w 1 J 1 j ${dash ? `[${f(...dash)}] 0 d ` : ""}`;
  if (type === "cloud") {
    const intensity = numAt(store, dictAt(store, d, "BE")!, "I") || 1;
    const r = (5 + w) * intensity;
    const c = cloudPath(p, r);
    return { ops: `${style}${c.ops} ${fill ? "B" : "S"}\n`, box: grow(boxOfPoints(c.hull), w / 2 + 1), alpha: 1 };
  }
  const path = polyPath(p, closed);
  const box = grow(boxOfPoints(p), w / 2 + 1);
  if (type === "area") {
    const states = { PeFill: { ca: 0.25 } };
    const paint = fill ? `q /PeFill gs ${f(...fill)} rg ${path} f Q\n` : "";
    return { ops: `${paint}${f(...color)} RG ${f(w)} w 1 j ${path} S\n`, box, alpha: 1, states };
  }
  return { ops: `${style}${path} ${fill ? "B" : "S"}\n`, box, alpha: 1 };
}

// ---------------------------------------------------------------- 测量标签

/** 视图里的多边形内部一点：质心在外面（凹形）时取过质心高度的最宽一段中点 */
function interiorPoint(p: Pt[]): Pt {
  const a = signedArea(p);
  let cx = 0;
  let cy = 0;
  p.forEach((q, i) => {
    const r = p[(i + 1) % p.length];
    const k = q[0] * r[1] - r[0] * q[1];
    cx += (q[0] + r[0]) * k;
    cy += (q[1] + r[1]) * k;
  });
  if (Math.abs(a) < 1e-6) return p[0];
  cx /= 6 * a;
  cy /= 6 * a;
  const xs = p
    .flatMap((q, i) => {
      const r = p[(i + 1) % p.length];
      return q[1] > cy !== r[1] > cy ? [q[0] + ((cy - q[1]) / (r[1] - q[1])) * (r[0] - q[0])] : [];
    })
    .sort((x, y) => x - y);
  if (xs.filter((x) => x > cx).length % 2 === 1) return [cx, cy];
  let best: Pt = [cx, cy];
  let width = -1;
  for (let i = 0; i + 1 < xs.length; i += 2)
    if (xs[i + 1] - xs[i] > width) {
      width = xs[i + 1] - xs[i];
      best = [(xs[i] + xs[i + 1]) / 2, cy];
    }
  return best;
}

/** 在折线一半长度处取点和方向 */
function midOf(p: Pt[]): { at: Pt; u: Pt } {
  const total = p.reduce((n, q, i) => (i ? n + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
  let left = total / 2;
  for (let i = 1; i < p.length; i++) {
    const len = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (left <= len || i === p.length - 1) {
      const u = unit(p[i - 1], p[i]);
      return { at: [p[i - 1][0] + u[0] * left, p[i - 1][1] + u[1] * left], u };
    }
    left -= len;
  }
  return { at: p[0], u: [1, 0] };
}

async function addLabel(env: Env, d: PDFDict, type: AnnotType, color: RGB, out: Drawing): Promise<Drawing> {
  const scale = scaleOf(env.store, d);
  if (!scale) return out;
  const user: Pt[] =
    type === "distance"
      ? [nums(env.store, d, "L")!.slice(0, 2) as Pt, nums(env.store, d, "L")!.slice(2) as Pt]
      : verticesOf(env.store, d);
  if (user.length < 2) return out;
  const text = measureLabel(type, user, scale);
  const fonts = fontsFor(env.store, env.fonts);
  const face = await pickFace(fonts.lib, text);
  const size = textStyleOf(env.store, d).size || LABEL_SIZE;
  const tw = widthOf(face, text) * size;
  const w = tw + 6;
  const h = size * 1.4;
  const view = user.map((q) => apply(env.view, ...q));
  let center: Pt;
  let angle = 0;
  if (type === "area") center = interiorPoint(view);
  else {
    const { at, u } = midOf(view);
    angle = Math.atan2(u[1], u[0]);
    // 文字不倒着写
    if (angle > Math.PI / 2 + 1e-3) angle -= Math.PI;
    else if (angle <= -Math.PI / 2 + 1e-3) angle += Math.PI;
    const lift = h / 2 + borderWidth(env.store, d) / 2 + 1.5;
    center = [at[0] + Math.sin(angle) * lift, at[1] - Math.cos(angle) * lift];
  }
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const local: Mat = [c, s, -s, c, center[0], center[1]];
  const m = mul(local, inv(env.view));
  const { asc, desc } = metrics(face);
  const painter = new Painter(fonts.embeds);
  const show = painter.show(face, text, -tw / 2, ((asc + desc) / 2) * size, size, true);
  out.ops += `q ${cm(m)}\nq /PeLabel gs 1 1 1 rg ${roundedRect(-w / 2, -h / 2, w, h, 2)} f Q\n${f(...color)} rg ${show}Q\n`;
  out.states = { ...out.states, PeLabel: { ca: 0.85 } };
  out.fonts = painter.resources();
  out.box = unionBox(
    out.box,
    boxOfPoints(
      [
        [-w / 2, -h / 2],
        [w / 2, -h / 2],
        [-w / 2, h / 2],
        [w / 2, h / 2],
      ].map((q) => apply(m, q[0], q[1])),
    ),
  );
  return out;
}

// ---------------------------------------------------------------- 自由文本与标注

async function drawFreeText(env: Env, d: PDFDict, callout: boolean): Promise<Drawing> {
  const { store } = env;
  const rotate = numAt(store, d, "Rotate") ?? 0;
  let box = innerBox(store, d);
  const bw = borderWidth(store, d);
  const bg = colorOf(store, d, "C");
  const style = textStyleOf(store, d);
  const border = colorOf(store, d, "PeBC") ?? style.color;
  const size = style.size || 12;
  const q = numAt(store, d, "Q") ?? 0;
  const text = (textAt(store, d, "Contents") ?? "").replace(/\r\n?/g, "\n");
  const pad = bw + 3;
  let fr = frameOf(box, rotate);
  const fonts = text ? fontsFor(store, env.fonts) : undefined;
  const face = fonts && (await pickFace(fonts.lib, text));
  const lines = face ? wrap(face, text, Math.max(1, fr.w - pad * 2) / size) : [];
  const need = lines.length * size * TEXT_LINE + pad * 2;
  if (env.autoHeight && need > fr.h) {
    // 沿局部向下的方向撑高，左上角不动
    const corner = [
      [0, 0],
      [fr.w, need],
    ].map((p) => apply(fr.m, p[0], p[1]));
    box = boxOfPoints(corner as Pt[]).map(round) as Box;
    fr = frameOf(box, rotate);
  }
  const { w: W, h: H } = fr;
  let ops = `q ${cm(fr.m)}\n`;
  if (bg) ops += `${f(...bg)} rg 0 0 ${f(W, H)} re f\n`;
  if (bw > 0) ops += `${f(...border)} RG ${f(bw)} w ${f(bw / 2, bw / 2, W - bw, H - bw)} re S\n`;
  let painter: Painter | undefined;
  if (face && fonts) {
    painter = new Painter(fonts.embeds);
    const { asc } = metrics(face);
    ops += `q ${f(bw, bw, Math.max(0, W - bw * 2), Math.max(0, H - bw * 2))} re W n ${f(...style.color)} rg\n`;
    lines.forEach((line, i) => {
      const lw = widthOf(face, line) * size;
      const x = q === 1 ? (W - lw) / 2 : q === 2 ? W - pad - lw : pad;
      ops += painter!.show(face, line, x, pad + asc * size * 0.96 + i * size * TEXT_LINE, size, true);
    });
    ops += "Q\n";
  }
  ops += "Q\n";
  let rect = box;
  if (callout) {
    const cl = nums(store, d, "CL") ?? [];
    const pts: Pt[] = [];
    for (let i = 0; i + 1 < cl.length; i += 2) pts.push([cl[i], cl[i + 1]]);
    if (pts.length > 1) {
      const lw = bw || 1;
      const u = unit(pts[1], pts[0]);
      const head = Math.min(lw * 3 + 6, Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) * 0.9);
      const [a, b] = arrowHead(pts[0], u, head);
      const open = nameAt(store, d, "LE") === "OpenArrow";
      const start: Pt = open ? pts[0] : [pts[0][0] - u[0] * head * 0.8, pts[0][1] - u[1] * head * 0.8];
      ops =
        `${f(...border)} RG ${f(...border)} rg ${f(lw)} w 1 J 1 j\n${polyPath([start, ...pts.slice(1)], false)} S\n` +
        (open ? `${polyPath([a, pts[0], b], false)} S\n` : `${polyPath([pts[0], a, b], true)} f\n`) +
        ops;
      rect = unionBox(box, grow(boxOfPoints([...pts, a, b]), lw / 2 + 1));
    }
  }
  return { ops, box: rect.map(round) as Box, inner: callout ? box : undefined, alpha: 1, fonts: painter?.resources() };
}

function drawCaret(store: Store, d: PDFDict, color: RGB): Drawing {
  const box = rectBox(store, d);
  const { m, w, h } = frameOf(box, numAt(store, d, "Rotate") ?? 0);
  const ops =
    `q ${cm(m)}\n${f(...color)} rg 0 ${f(h)} m ${f(w * 0.3, h * 0.72, w * 0.46, h * 0.4, w * 0.5, 0)} c ` +
    `${f(w * 0.54, h * 0.4, w * 0.7, h * 0.72, w, h)} c ${f(w * 0.5, h * 0.72)} l h f\nQ\n`;
  return { ops, box, alpha: 1 };
}

// ---------------------------------------------------------------- 图章与便签

/** 一行字实际着墨的上下沿（em，基线为 0、向上为正）。字体的 ascender/descender 比字形宽松得多，居中会偏 */
function inkRange(face: Face, text: string): { top: number; bottom: number } {
  let top = Number.NEGATIVE_INFINITY;
  let bottom = Number.POSITIVE_INFINITY;
  for (const g of face.shape(text)) {
    const e = face.font.glyphExtents(g.gid);
    if (!e || !e.height) continue;
    top = Math.max(top, e.yBearing / face.upem + g.dy);
    bottom = Math.min(bottom, (e.yBearing + e.height) / face.upem + g.dy);
  }
  return top > bottom ? { top, bottom } : { top: 0.72, bottom: 0 };
}

async function drawTextStamp(env: Env, d: PDFDict, color: RGB): Promise<Drawing> {
  const { store } = env;
  const info = dictAt(store, d, "PeStamp")!;
  const text = textAt(store, info, "Text") ?? "";
  const date = textAt(store, info, "Date");
  const box = rectBox(store, d);
  const { m, w: W, h: H } = frameOf(box, numAt(store, d, "Rotate") ?? 0);
  const fonts = fontsFor(store, env.fonts);
  const bold = await pickFace(fonts.lib, text, true);
  const painter = new Painter(fonts.embeds);
  const outer = Math.max(1.2, H * 0.055);
  const inner = outer * 0.4;
  const gap = outer * 0.9;
  const radius = Math.min(H * 0.18, W * 0.18);
  const inset = outer + gap + inner / 2;
  // 内框线以内再留一圈白
  const pad = Math.max(0.6, H * 0.07);
  const edge = inset + inner / 2;
  const avail = Math.max(1, W - (edge + pad * 1.2) * 2);
  const room = Math.max(1, H - (edge + pad) * 2);
  const dateFace = date ? await pickFace(fonts.lib, date) : undefined;
  const main = inkRange(bold, text);
  const sub = dateFace ? inkRange(dateFace, date!) : undefined;
  const tall = main.top - main.bottom;
  const subTall = sub ? sub.top - sub.bottom : 0;
  let size = Math.min(avail / Math.max(0.1, widthOf(bold, text)), room / tall, room * (date ? 0.62 : 0.82));
  let small = dateFace
    ? Math.min(avail / Math.max(0.1, widthOf(dateFace, date!)), size * 0.8, Math.max(size * 0.5, room * 0.2))
    : 0;
  const spacing = () => small * 0.4;
  let total = size * tall + (sub ? spacing() + small * subTall : 0);
  if (total > room) {
    const k = room / total;
    size *= k;
    small *= k;
    total = room;
  }
  const top = (H - total) / 2;
  let ops =
    `q ${cm(m)}\n${f(...color)} RG ${f(...color)} rg ` +
    `${f(outer)} w ${roundedRect(outer / 2, outer / 2, W - outer, H - outer, radius)} S ` +
    `${f(inner)} w ${roundedRect(inset, inset, W - inset * 2, H - inset * 2, Math.max(1, radius - inset * 0.7))} S\n`;
  ops += painter.show(bold, text, (W - widthOf(bold, text) * size) / 2, top + main.top * size, size, true);
  if (dateFace && sub) {
    const y = top + size * tall + spacing() + sub.top * small;
    ops += painter.show(dateFace, date!, (W - widthOf(dateFace, date!) * small) / 2, y, small, true);
  }
  return { ops: `${ops}Q\n`, box, alpha: 1, fonts: painter.resources() };
}

/** 图章内容：让图片在当前页面旋转下正着铺满 box */
export function drawImageStamp(box: Box, rotate: number, image: PDFObject, alpha: number): Drawing {
  const [x0, y0, x1, y1] = box;
  const W = x1 - x0;
  const H = y1 - y0;
  const m: Mat =
    rotate === 90
      ? [0, H, -W, 0, x1, y0]
      : rotate === 180
        ? [-W, 0, 0, -H, x1, y1]
        : rotate === 270
          ? [0, -H, W, 0, x0, y1]
          : [W, 0, 0, H, x0, y0];
  return { ops: `${cm(m)} /${STAMP_IMAGE} Do\n`, box, alpha, xobjects: { [STAMP_IMAGE]: image } };
}

/** 局部坐标：左上角原点、y 向下的 NOTE_SIZE 见方 */
function noteIcon(color: RGB): string {
  const dark = color.map((c) => c * 0.55) as RGB;
  const light = color.map((c) => c + (1 - c) * 0.55) as RGB;
  return (
    `${f(...color)} rg ${f(...dark)} RG 1 w 1 j 1 J\n` +
    // 右下角折起的圆角便签
    "4 1.5 m 16 1.5 l 17.4 1.5 18.5 2.6 18.5 4 c 18.5 13 l 13 18.5 l 4 18.5 l 2.6 18.5 1.5 17.4 1.5 16 c " +
    "1.5 4 l 1.5 2.6 2.6 1.5 4 1.5 c h B\n" +
    `${f(...light)} rg 18.5 13 m 14.6 13 l 13.7 13 13 13.7 13 14.6 c 13 18.5 l h B\n` +
    `${f(...dark)} RG 1.4 w 5 6 m 15 6 l S 5 9.5 m 15 9.5 l S 5 13 m 10 13 l S\n`
  );
}

/** 图片图章不走这里：它的内容在创建时定下，之后只换不透明度或整体缩放 */
export async function draw(env: Env, d: PDFDict, type: AnnotType): Promise<Drawing> {
  const { store } = env;
  const color = colorOf(store, d, "C");
  const c = color ?? DEFAULT_COLOR[type] ?? [0, 0, 0];
  let out: Drawing;
  if (MARKUP.has(type)) out = drawMarkup(store, d, type, c);
  else if (type === "ink") out = drawInk(store, d, c);
  else if (type === "square" || type === "circle") out = drawShape(store, d, type, color);
  else if (type === "line" || type === "arrow") out = drawLine(store, d, c);
  else if (type === "distance") out = await addLabel(env, d, type, c, drawLine(store, d, c));
  else if (type === "polygon" || type === "polyline" || type === "cloud") out = drawPoly(store, d, type, c);
  else if (type === "perimeter" || type === "area") out = await addLabel(env, d, type, c, drawPoly(store, d, type, c));
  else if (type === "freetext" || type === "callout") out = await drawFreeText(env, d, type === "callout");
  else if (type === "caret" || type === "replace") out = drawCaret(store, d, c);
  else if (type === "stamp") out = await drawTextStamp(env, d, c);
  else {
    const box = rectBox(store, d);
    const [x0, y0, x1, y1] = box;
    // NoRotate 时阅读器负责摆正，内容按用户空间正向画。
    // BBox 必须从原点起算：MuPDF 系阅读器在旋转页上画不出 BBox 带偏移的 NoRotate 批注
    const w = x1 - x0;
    const h = y1 - y0;
    const m: Mat = [w / NOTE_SIZE, 0, 0, -h / NOTE_SIZE, 0, h];
    out = { ops: `${cm(m)}\n${noteIcon(c)}`, box, bbox: [0, 0, w, h].map(round) as Box, alpha: 1 };
  }
  out.alpha = numAt(store, d, "CA") ?? 1;
  return out;
}
