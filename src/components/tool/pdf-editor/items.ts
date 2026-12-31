// 页面上可选对象（文本块、图片、路径、批注）的几何：命中、外框、重新定位。
import type {
  AnnotInfo,
  BlockInfo,
  Mat,
  ObjectInfo,
  PageContent,
  Point,
  Rect,
  WidgetInfo,
} from "@/lib/pdf-editor/protocol";
import {
  apply,
  boundsOf,
  containsRect,
  corners,
  frameOfRect,
  inRect,
  intersects,
  invert,
  mul,
  segmentDistance,
  unionRects,
} from "./geom";

export interface Selection {
  key: string;
  blocks: number[];
  objects: number[];
  annots: string[];
}

export type Item =
  | { kind: "block"; block: BlockInfo }
  | { kind: "object"; object: ObjectInfo }
  | { kind: "annot"; annot: AnnotInfo };

export const emptySelection = (key: string): Selection => ({ key, blocks: [], objects: [], annots: [] });
export const selectionSize = (s: Selection | null) => (s ? s.blocks.length + s.objects.length + s.annots.length : 0);
export const selectionOf = (key: string, item: Item): Selection => ({
  key,
  blocks: item.kind === "block" ? [item.block.id] : [],
  objects: item.kind === "object" ? [item.object.id] : [],
  annots: item.kind === "annot" ? [item.annot.id] : [],
});

export function selectionHas(s: Selection | null, key: string, item: Item): boolean {
  if (!s || s.key !== key) return false;
  if (item.kind === "block") return s.blocks.includes(item.block.id);
  if (item.kind === "object") return s.objects.includes(item.object.id);
  return s.annots.includes(item.annot.id);
}

export function toggle(s: Selection | null, key: string, item: Item): Selection | null {
  const base = s && s.key === key ? s : emptySelection(key);
  const flip = <T>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const next =
    item.kind === "block"
      ? { ...base, blocks: flip(base.blocks, item.block.id) }
      : item.kind === "object"
        ? { ...base, objects: flip(base.objects, item.object.id) }
        : { ...base, annots: flip(base.annots, item.annot.id) };
  return selectionSize(next) ? next : null;
}

/** 表单控件按批注处理：同样用稳定 id 移动、缩放、删除 */
export const widgetAnnot = (w: WidgetInfo): AnnotInfo => ({
  id: w.id,
  type: "other",
  rect: w.rect,
  opacity: 1,
  editable: false,
});

export function selectedItems(s: Selection, c: PageContent): Item[] {
  return [
    ...c.blocks.filter((b) => s.blocks.includes(b.id)).map((block): Item => ({ kind: "block", block })),
    ...c.objects.filter((o) => s.objects.includes(o.id)).map((object): Item => ({ kind: "object", object })),
    ...[...c.annots, ...c.widgets.map(widgetAnnot)]
      .filter((a) => s.annots.includes(a.id))
      .map((annot): Item => ({ kind: "annot", annot })),
  ];
}

/** 便签图标大小固定，只能挪位置 */
export const isFixedSize = (items: Item[]) => items.every((it) => it.kind === "annot" && it.annot.type === "note");

export const isMarkup = (a: AnnotInfo) =>
  a.type === "highlight" || a.type === "underline" || a.type === "strikeout" || a.type === "squiggly";

/** 单位正方形 → 视图。统一成不镜像的朝向，让手柄的“上”在上面。 */
export function frameOf(item: Item): Mat {
  if (item.kind === "annot") return frameOfRect(item.annot.rect);
  if (item.kind === "block") {
    const { x, y, w, h, angle } = item.block;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return [c * w, s * w, -s * h, c * h, x, y];
  }
  const m = item.object.kind === "path" ? frameOfRect(item.object.rect) : item.object.m;
  return m[0] * m[3] - m[1] * m[2] < 0 ? mul([1, 0, 0, -1, 0, 1], m) : m;
}

export const boundsOfItem = (item: Item): Rect => boundsOf(corners(frameOf(item)));

export function selectionFrame(items: Item[]): Mat | null {
  if (!items.length) return null;
  if (items.length === 1) return frameOf(items[0]);
  return frameOfRect(unionRects(items.map(boundsOfItem)));
}

function inFrame(m: Mat, p: Point, tol: number): boolean {
  const [u, v] = apply(invert(m), p[0], p[1]);
  const tu = tol / Math.max(1e-6, Math.hypot(m[0], m[1]));
  const tv = tol / Math.max(1e-6, Math.hypot(m[2], m[3]));
  return u >= -tu && u <= 1 + tu && v >= -tv && v <= 1 + tv;
}

function hitAnnot(a: AnnotInfo, p: Point, tol: number): boolean {
  if (!inRect(a.rect, p, tol)) return false;
  if (a.rects?.length) return a.rects.some((r) => inRect(r, p, tol / 2));
  if (a.strokes?.length && (a.type === "ink" || a.type === "line" || a.type === "arrow")) {
    const reach = tol + (a.width ?? 1) / 2;
    return a.strokes.some((s) =>
      s.length === 1
        ? Math.hypot(p[0] - s[0][0], p[1] - s[0][1]) <= reach
        : s.some((q, i) => i > 0 && segmentDistance(p, s[i - 1], q) <= reach),
    );
  }
  return true;
}

/** 指针在不在已选中的某个对象框里：拖动时优先拖它，不管上面还压着什么 */
export const insideSelection = (s: Selection | null, key: string, c: PageContent, p: Point) =>
  !!s &&
  s.key === key &&
  selectedItems(s, c).some((it) => !(it.kind === "annot" && isMarkup(it.annot)) && inFrame(frameOf(it), p, 0));

/** 指针下最上层的对象。tol 以 pt 计。 */
export function hitTest(c: PageContent, p: Point, tol: number): Item | null {
  for (let i = c.annots.length - 1; i >= 0; i--) {
    const annot = c.annots[i];
    if (annot.type !== "link" && hitAnnot(annot, p, tol)) return { kind: "annot", annot };
  }
  for (let i = c.blocks.length - 1; i >= 0; i--) {
    const item: Item = { kind: "block", block: c.blocks[i] };
    if (inFrame(frameOf(item), p, tol / 2)) return item;
  }
  for (let i = c.objects.length - 1; i >= 0; i--) {
    const o = c.objects[i];
    if (o.kind === "image" && inFrame(o.m, p, 0)) return { kind: "object", object: o };
  }
  let best: ObjectInfo | null = null;
  for (const o of c.objects) {
    if (o.kind !== "path" || !inRect(o.rect, p, tol)) continue;
    if (!best || o.rect.w * o.rect.h <= best.rect.w * best.rect.h) best = o;
  }
  return best ? { kind: "object", object: best } : null;
}

/** 框选：相交即选中，但把整个框包住的底色块不算。 */
export function marqueeSelect(key: string, c: PageContent, box: Rect): Selection | null {
  const take = (r: Rect) => intersects(box, r) && !(containsRect(r, box) && !containsRect(box, r));
  const s: Selection = {
    key,
    blocks: c.blocks.filter((block) => take(boundsOfItem({ kind: "block", block }))).map((b) => b.id),
    objects: c.objects.filter((object) => take(boundsOfItem({ kind: "object", object }))).map((o) => o.id),
    annots: c.annots.filter((a) => a.type !== "link" && take(a.rect)).map((a) => a.id),
  };
  return selectionSize(s) ? s : null;
}

/** 变换之后对象 id 会变，按期望的几何位置在新内容里找回。 */
export interface Expect {
  kind: Item["kind"];
  rect: Rect;
  id?: string;
  text?: string;
  image?: boolean /** 尺寸会变时只比中心 */;
  byCenter?: boolean;
}

export function expectOf(item: Item, delta: Mat): Expect {
  const rect = boundsOf(corners(mul(frameOf(item), delta)));
  if (item.kind === "annot") return { kind: "annot", rect, id: item.annot.id };
  if (item.kind === "block") return { kind: "block", rect, text: item.block.text };
  return { kind: "object", rect, image: item.object.kind === "image" };
}

export function reselect(key: string, c: PageContent, expects: Expect[]): Selection | null {
  const s = emptySelection(key);
  const dist = (a: Rect, b: Rect) =>
    Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h);
  for (const e of expects) {
    if (e.kind === "annot") {
      if (c.annots.some((a) => a.id === e.id) || c.widgets.some((w) => w.id === e.id)) s.annots.push(e.id!);
      continue;
    }
    const pool: { id: number; rect: Rect }[] =
      e.kind === "block"
        ? c.blocks
            .filter((b) => e.text === undefined || b.text === e.text)
            .map((block) => ({ id: block.id, rect: boundsOfItem({ kind: "block", block }) }))
        : c.objects
            .filter((o) => (o.kind === "image") === e.image)
            .map((object) => ({ id: object.id, rect: boundsOfItem({ kind: "object", object }) }));
    const taken = e.kind === "block" ? s.blocks : s.objects;
    let best = -1;
    let bestD = 24;
    const centers = (a: Rect, b: Rect) =>
      Math.abs(a.x + a.w / 2 - b.x - b.w / 2) + Math.abs(a.y + a.h / 2 - b.y - b.h / 2);
    for (const it of pool) {
      const d = e.byCenter ? centers(it.rect, e.rect) : dist(it.rect, e.rect);
      if (d < bestD && !taken.includes(it.id)) {
        best = it.id;
        bestD = d;
      }
    }
    if (best >= 0) taken.push(best);
  }
  return selectionSize(s) ? s : null;
}
