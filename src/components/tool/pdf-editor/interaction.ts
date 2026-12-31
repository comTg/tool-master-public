// 页面上的指针手势：按当前工具分派。
import type { AnnotInfo, AnnotInit, Mat, Point, Rect } from "@/lib/pdf-editor/protocol";
import type { Editor } from "./editor";
import { pickFile } from "./files";
import { apply, inRect, invert, mul, rectFrom, rotateAbout, scaleAbout, translate, unionRects } from "./geom";
import {
  type Item,
  type Selection,
  boundsOfItem,
  hitTest,
  insideSelection,
  isMarkup,
  marqueeSelect,
  selectionHas,
  selectionOf,
  selectionSize,
  toggle,
  widgetAnnot,
} from "./items";
import { type Draft, type Tool, type ToolStyle, scaleOf } from "./model";
import { type FieldTool, type MarkupTool, isFieldTool, isMarkupTool } from "./tools";

type Press = React.PointerEvent | PointerEvent;

export interface Layer {
  setDraft(d: Draft | null): void;
  setMarquee(r: Rect | null): void;
}

const SLOP = 3;
/** 手指按下时抖得更厉害 */
const TOUCH_SLOP = 8;

export function pointOn(editor: Editor, el: Element, e: { clientX: number; clientY: number }): Point {
  const r = el.getBoundingClientRect();
  return [(e.clientX - r.left) / editor.s.zoom, (e.clientY - r.top) / editor.s.zoom];
}

interface Gesture {
  move?(p: Point, e: PointerEvent, moved: boolean): void;
  up?(p: Point, e: PointerEvent, moved: boolean): void;
  cancel?(): void;
}

/** 在 window 上跟踪一次按下到抬起；moved 表示超过了点击的抖动范围 */
export function track(
  editor: Editor,
  el: Element,
  down: { clientX: number; clientY: number; pointerId: number; pointerType?: string },
  g: Gesture,
) {
  let moved = false;
  const slop = down.pointerType === "touch" ? TOUCH_SLOP : SLOP;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return;
    moved ||= Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > slop;
    g.move?.(pointOn(editor, el, e), e, moved);
  };
  const done = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return;
    done();
    g.up?.(pointOn(editor, el, e), e, moved);
  };
  const cancel = () => {
    done();
    g.cancel?.();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      cancel();
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
}

const linkAt = (annots: AnnotInfo[], p: Point) =>
  [...annots].reverse().find((a) => a.type === "link" && inRect(a.rect, p));

/** 当前工具下指针能选中的东西 */
export function itemAt(editor: Editor, key: string, p: Point): Item | null {
  const content = editor.fresh(key);
  if (!content) return null;
  const tool = editor.s.tool;
  const tol = 4 / editor.s.zoom;
  if (isFieldTool(tool))
    return hitTest({ ...content, blocks: [], objects: [], annots: content.widgets.map(widgetAnnot) }, p, 2);
  if (tool === "link-edit") {
    const annot = linkAt(content.annots, p);
    return annot ? { kind: "annot", annot } : null;
  }
  if (tool === "select" || tool === "pick") return hitTest({ ...content, blocks: [], objects: [] }, p, tol);
  return hitTest(content, p, tol);
}

/** 占大半页的矢量底色：拖动时当空白处理，否则没法框选 */
function isBackdrop(editor: Editor, key: string, item: Item) {
  const page = editor.page(key);
  if (!page || item.kind !== "object" || item.object.kind !== "path") return false;
  const r = boundsOfItem(item);
  return r.w * r.h > page.w * page.h * 0.5;
}

function snapAxis(a: Point, b: Point, on: boolean): Point {
  if (!on) return b;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return Math.abs(dx) > Math.abs(dy) ? [b[0], a[1]] : [a[0], b[1]];
}

/** Shift：线条对齐到 45°，框变正方形 */
export function snapEnd(a: Point, b: Point, box: boolean): Point {
  if (box) {
    const side = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    return [a[0] + Math.sign(b[0] - a[0] || 1) * side, a[1] + Math.sign(b[1] - a[1] || 1) * side];
  }
  const angle = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 4)) * (Math.PI / 4);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [a[0] + Math.cos(angle) * len, a[1] + Math.sin(angle) * len];
}

export function measureLabel(tool: Tool, points: Point[], style: ToolStyle): string | undefined {
  if (tool !== "distance" && tool !== "perimeter" && tool !== "area") return undefined;
  const { perPt, unit, digits } = scaleOf(style);
  if (tool === "area") {
    if (points.length < 3) return undefined;
    const twice = points.reduce((sum, [x, y], i) => {
      const [u, v] = points[(i + 1) % points.length];
      return sum + x * v - u * y;
    }, 0);
    return `${((Math.abs(twice) / 2) * perPt * perPt).toFixed(digits)} ${unit}²`;
  }
  const len = points.reduce(
    (sum, q, i) => (i ? sum + Math.hypot(q[0] - points[i - 1][0], q[1] - points[i - 1][1]) : 0),
    0,
  );
  return `${(len * perPt).toFixed(digits)} ${unit}`;
}

/** 逐点工具的双击判定（pointerdown 不带点击次数） */
let lastClick = { at: 0, x: 0, y: 0 };

/** 按下即生效的工具：手指要等抬起来，免得双指缩放时先落下第一根手指就放了东西 */
const INSTANT_TOOLS = new Set<Tool>(["note", "caret", "stamp", "polygon", "polyline", "perimeter", "area"]);

export function pagePointerDown(editor: Editor, key: string, e: React.PointerEvent, layer: Layer) {
  // 第二根手指是缩放手势
  if (e.button !== 0 || !e.isPrimary) return;
  const el = e.currentTarget;
  const p = pointOn(editor, el, e);
  const tool = editor.s.tool;
  if (e.pointerType === "touch" && (tool === "select" || INSTANT_TOOLS.has(tool))) {
    const down = e.nativeEvent;
    // 选择工具下单指是滚动页面：浏览器接管后会发 pointercancel，这里只处理点按
    return track(editor, el, e, {
      up(_q, _ev, moved) {
        if (moved) return;
        if (tool === "select") return tap(editor, key, p);
        press(editor, key, el, down, p, layer);
      },
    });
  }
  e.preventDefault();
  press(editor, key, el, e, p, layer);
}

function tap(editor: Editor, key: string, p: Point) {
  editor.commitInline();
  void editor.commitText();
  editor.store.set({ textSel: null });
  if (!editor.fresh(key)) return void editor.settled(key).then(() => editor.select(annotSelection(editor, key, p)));
  const link = linkAt(editor.fresh(key)!.annots, p);
  editor.select(annotSelection(editor, key, p));
  if (!editor.s.sel && link?.link) editor.followLink(link.link);
}

function press(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  const tool = editor.s.tool;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();

  // 就地输入框还开着：先落成批注，这一下继续照常处理
  editor.commitInline();
  if (editor.s.textSel) editor.store.set({ textSel: null });

  if (editor.s.session) {
    const other = editor.s.contents[key]?.data;
    const hit = other && hitTest({ ...other, annots: [], objects: [] }, p, 4);
    const textTool = tool === "edit" || tool === "text" || tool === "select";
    if (textTool && tool !== "select" && hit?.kind === "block") return void editor.openTextAt(key, p);
    void editor.commitText();
    if (textTool && tool !== "select") return;
  }

  switch (tool) {
    case "hand":
    case "preview":
      return;
    case "select":
      return plainDown(editor, key, el, e, p, layer);
    case "edit":
    case "pick":
    case "link-edit":
      return selectDown(editor, key, el, e, p, layer);
    case "text":
      return textDown(editor, key, el, e, p, layer);
    case "highlight-area":
      return boxDown(
        editor,
        el,
        e,
        p,
        layer,
        (r) => ({ type: "highlight", style: editor.s.styles[tool], rects: [r] }),
        (r, d) =>
          editor.addAnnot(key, { type: "highlight", rects: [r], color: d.style.color, opacity: d.style.opacity }, d),
      );
    case "highlight-free":
    case "ink":
      return inkDown(editor, key, el, e, p, layer);
    case "replace":
    case "proof":
      return textPick(editor, key, el, e, p, layer);
    case "caret":
      return void placeCaret(editor, key, p, "caret");
    case "note":
      return noteDown(editor, key, p);
    case "freetext":
      return freetextDown(editor, key, el, e, p, layer);
    case "callout":
      return calloutDown(editor, key, el, e, p, layer);
    case "square":
    case "circle":
    case "line":
    case "arrow":
    case "distance":
      return shapeDown(editor, key, el, e, p, layer, tool);
    case "polygon":
    case "polyline":
    case "perimeter":
    case "area":
      return pathDown(editor, key, e, p);
    case "cloud":
      return cloudDown(editor, key, el, e, p, layer);
    case "eraser":
      return eraseDown(editor, key, el, e, p, layer);
    case "stamp":
      return stampDown(editor, key, p);
    case "link":
      return boxDown(editor, el, e, p, layer, null, (rect) =>
        editor.openDialog({ type: "link", page: editor.indexOf(key), rect }),
      );
    case "sign":
      return boxDown(editor, el, e, p, layer, null, (rect) =>
        editor.openDialog({ type: "sign", page: editor.indexOf(key), rect }),
      );
    case "snapshot":
      return boxDown(editor, el, e, p, layer, null, (rect) => void editor.snapshot(key, rect));
    case "crop":
      return cropDown(editor, key, el, e, p);
    case "redact": {
      const content = editor.fresh(key);
      const onText = content && hitTest({ ...content, annots: [], objects: [] }, p, 1);
      return onText ? alongText(editor, key, el, e, p, layer, "redact") : redactBox(editor, key, el, e, p, layer);
    }
    default:
      if (isMarkupTool(tool)) return alongText(editor, key, el, e, p, layer, tool);
      if (isFieldTool(tool)) return selectDown(editor, key, el, e, p, layer);
  }
}

/** 拖出一个框：size 过小视为误触 */
function boxDown(
  editor: Editor,
  el: Element,
  e: Press,
  p: Point,
  layer: Layer,
  preview: ((r: Rect) => Draft) | null,
  done: (r: Rect, draft: Draft) => void,
) {
  const clear = () => {
    layer.setDraft(null);
    layer.setMarquee(null);
  };
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (!moved) return;
      if (preview) layer.setDraft(preview(rectFrom(p, q)));
      else layer.setMarquee(rectFrom(p, q));
    },
    up(q) {
      clear();
      const r = rectFrom(p, q);
      if (r.w >= 4 && r.h >= 4) done(r, preview?.(r) ?? { type: "square", style: editor.s.styles.square, rect: r });
    },
    cancel: clear,
  });
}

// ---------------------------------------------------------------- 选择

/** 选择工具：批注可点可拖、链接可跳、空白处拖过文字就是选文字 */
function plainDown(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  const content = editor.fresh(key);
  if (!content) return void editor.settled(key).then(() => editor.select(annotSelection(editor, key, p)));
  if (itemAt(editor, key, p)) return selectDown(editor, key, el, e, p, layer);
  const link = linkAt(content.annots, p);
  editor.select(null);

  let to = p;
  let busy = false;
  let stale = false;
  let over = false;
  const read = () => editor.kernel.call("selectText", { page: editor.indexOf(key), from: p, to });
  const show = (r: { text: string; rects: Rect[] }) =>
    editor.store.set({ textSel: r.rects.length ? { key, ...r } : null });
  const preview = () => {
    if (busy) {
      stale = true;
      return;
    }
    busy = true;
    read()
      .then(
        (r) => {
          if (!over) show(r);
        },
        () => {},
      )
      .finally(() => {
        busy = false;
        if (stale && !over) {
          stale = false;
          preview();
        }
      });
  };
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (moved) {
        to = q;
        preview();
      }
    },
    up(q, _ev, moved) {
      over = true;
      if (!moved) {
        if (link?.link) editor.followLink(link.link);
        return;
      }
      to = q;
      read().then(show, () => {});
    },
    cancel() {
      over = true;
      editor.store.set({ textSel: null });
    },
  });
}

const annotSelection = (editor: Editor, key: string, p: Point) => {
  const hit = itemAt(editor, key, p);
  return hit ? selectionOf(key, hit) : null;
};

function selectDown(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  const content = editor.fresh(key);
  // 刚有改动在途（比如点击让批注内容框失焦提交）：等新内容到了再按点击处理，别把这一下吞掉
  if (!content) return void editor.settled(key).then(() => clickAt(editor, key, p, e.shiftKey));
  const tool = editor.s.tool;
  const fields = isFieldTool(tool);
  const sel = editor.s.sel;
  const hit = itemAt(editor, key, p);

  if (hit && e.shiftKey) return editor.select(toggle(sel, key, hit));

  if (hit && !(isBackdrop(editor, key, hit) && !selectionHas(sel, key, hit))) {
    const already = selectionHas(sel, key, hit);
    const inside = insideSelection(sel, key, content, p);
    const target = already || inside ? sel! : selectionOf(key, hit);
    const movable = !editor.locked && (inside || !(hit.kind === "annot" && isMarkup(hit.annot)));
    let started = false;
    track(editor, el, e, {
      move(q, ev, moved) {
        if (!moved || !movable) return;
        if (!started) {
          started = true;
          editor.startDrag(key, target);
        }
        const to = snapAxis(p, q, ev.shiftKey);
        editor.moveDrag(translate(to[0] - p[0], to[1] - p[1]));
      },
      up(_q, _ev, moved) {
        if (started) editor.endDrag();
        else if (moved) editor.select(target);
        else if (hit.kind === "block" && hit.block.editable && !(already && selectionSize(sel) > 1))
          void editor.openTextAt(key, p);
        else editor.select(selectionOf(key, hit));
      },
      cancel() {
        editor.dropDrag();
      },
    });
    return;
  }

  const base: Selection | null = e.shiftKey && sel?.key === key ? sel : null;
  if (fields) return fieldDown(editor, key, el, e, p, layer);
  if (tool === "link-edit") return editor.select(null);
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (moved) layer.setMarquee(rectFrom(p, q));
    },
    up(q, _ev, moved) {
      layer.setMarquee(null);
      if (!moved) return editor.select(hit && isBackdrop(editor, key, hit) ? selectionOf(key, hit) : base);
      const now = editor.fresh(key);
      const only = tool === "pick" && now ? { ...now, blocks: [], objects: [] } : now;
      const picked = only && marqueeSelect(key, only, rectFrom(p, q));
      if (!base) return editor.select(picked ?? null);
      editor.select(
        picked
          ? {
              key,
              blocks: [...new Set([...base.blocks, ...picked.blocks])],
              objects: [...new Set([...base.objects, ...picked.objects])],
              annots: [...new Set([...base.annots, ...picked.annots])],
            }
          : base,
      );
    },
    cancel() {
      layer.setMarquee(null);
    },
  });
}

function clickAt(editor: Editor, key: string, p: Point, shift: boolean) {
  const hit = itemAt(editor, key, p);
  if (!hit) return editor.select(null);
  if (shift) return editor.select(toggle(editor.s.sel, key, hit));
  if (hit.kind === "block" && hit.block.editable) return void editor.openTextAt(key, p);
  editor.select(selectionOf(key, hit));
}

type FieldKind = FieldTool extends `field-${infer T}` ? T : never;

const FIELD_SIZE: Record<FieldTool, [number, number]> = {
  "field-text": [150, 20],
  "field-date": [100, 20],
  "field-barcode": [160, 40],
  "field-checkbox": [14, 14],
  "field-radio": [14, 14],
  "field-choice": [120, 20],
  "field-list": [120, 60],
  "field-photo": [90, 110],
  "field-signature": [160, 48],
};

function fieldDown(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  const tool = editor.s.tool as FieldTool;
  editor.select(null);
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (moved) layer.setMarquee(rectFrom(p, q));
    },
    up(q) {
      layer.setMarquee(null);
      let rect = rectFrom(p, q);
      const [w, h] = FIELD_SIZE[tool];
      if (rect.w < 8 || rect.h < 8) rect = { x: p[0], y: p[1] - h / 2, w, h };
      editor.addWidget(key, tool.slice(6) as FieldKind, rect);
    },
    cancel() {
      layer.setMarquee(null);
    },
  });
}

// ---------------------------------------------------------------- 文字

function textDown(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  const content = editor.fresh(key);
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (moved) layer.setMarquee(rectFrom(p, q));
    },
    up(q) {
      layer.setMarquee(null);
      const box = rectFrom(p, q);
      if (box.w > 12) return void editor.createText(key, [box.x, box.y], box.w);
      const hit = content && hitTest({ ...content, annots: [], objects: [] }, p, 4);
      if (hit) void editor.openTextAt(key, p);
      // 点击位置对准第一行的中线
      else void editor.createText(key, [p[0], p[1] - editor.s.textStyle.size * 0.55]);
    },
    cancel() {
      layer.setMarquee(null);
    },
  });
}

function alongText(
  editor: Editor,
  key: string,
  el: Element,
  e: Press,
  from: Point,
  layer: Layer,
  type: MarkupTool | "redact",
) {
  const style = type === "redact" ? editor.s.styles.square : editor.s.styles[type];
  let to = from;
  let busy = false;
  let stale = false;
  let over = false;
  const select = () => editor.kernel.call("selectText", { page: editor.indexOf(key), from, to });
  // 拖动中只保留一个在途请求，回来后若指针又动了再发一次
  const preview = () => {
    if (busy) {
      stale = true;
      return;
    }
    busy = true;
    select()
      .then(
        (r) => {
          if (!over) layer.setDraft({ type, style, rects: r.rects });
        },
        () => {},
      )
      .finally(() => {
        busy = false;
        if (stale && !over) {
          stale = false;
          preview();
        }
      });
  };
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (!moved) return;
      to = q;
      preview();
    },
    up(q, _ev, moved) {
      over = true;
      if (!moved) return layer.setDraft(null);
      to = q;
      select().then(
        (r) => {
          layer.setDraft(null);
          if (!r.rects.length) return;
          editor.addAnnot(
            key,
            { type, rects: r.rects, ...(type === "redact" ? {} : { color: style.color, opacity: style.opacity }) },
            { type, style, rects: r.rects },
          );
        },
        () => layer.setDraft(null),
      );
    },
    cancel() {
      over = true;
      layer.setDraft(null);
    },
  });
}

/** 点在字间：取该点左侧一小段文字的矩形，右缘就是插入位置 */
async function placeCaret(editor: Editor, key: string, p: Point, kind: "caret" | "proof") {
  const page = editor.indexOf(key);
  const line = await editor.kernel.call("selectText", { page, from: [p[0] - 60, p[1]], to: p }).catch(() => null);
  const last = line?.rects.at(-1);
  const h = last?.h ?? 12;
  const x = last ? last.x + last.w : p[0];
  const y = last ? last.y : p[1] - h / 2;
  editor.openInline({ key, kind, rect: { x: x - h * 0.25, y: y + h * 0.55, w: h * 0.5, h: h * 0.5 }, text: "" });
}

/** 替换文本 / 校对修订：拖选文字后就地输入，单击则是插入点 */
function textPick(editor: Editor, key: string, el: Element, e: Press, from: Point, layer: Layer) {
  const tool = editor.s.tool as "replace" | "proof";
  let to = from;
  let busy = false;
  const read = () => editor.kernel.call("selectText", { page: editor.indexOf(key), from, to });
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (!moved) return;
      to = q;
      if (busy) return;
      busy = true;
      read()
        .then(
          (r) => layer.setDraft({ type: "highlight", style: editor.s.styles.highlight, rects: r.rects }),
          () => {},
        )
        .finally(() => {
          busy = false;
        });
    },
    up(q, _ev, moved) {
      if (!moved) {
        layer.setDraft(null);
        return void placeCaret(editor, key, from, tool === "proof" ? "proof" : "caret");
      }
      to = q;
      read().then(
        (r) => {
          layer.setDraft(null);
          if (!r.rects.length) return;
          editor.openInline({ key, kind: tool, rect: unionRects(r.rects), rects: r.rects, text: "" });
        },
        () => layer.setDraft(null),
      );
    },
    cancel() {
      layer.setDraft(null);
    },
  });
}

function noteDown(editor: Editor, key: string, p: Point) {
  const color = editor.s.styles.note.color;
  editor.addAnnot(
    key,
    { type: "note", rect: { x: p[0] - 10, y: p[1] - 10, w: 20, h: 20 }, color, contents: "" },
    undefined,
    true,
  );
}

/** 把框收进页面里 */
function fit(editor: Editor, key: string, r: Rect): Rect {
  const page = editor.page(key);
  if (!page) return r;
  const w = Math.min(r.w, page.w);
  const h = Math.min(r.h, page.h);
  return { x: Math.max(0, Math.min(page.w - w, r.x)), y: Math.max(0, Math.min(page.h - h, r.y)), w, h };
}

function freetextDown(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  const size = editor.s.styles.freetext.size ?? 12;
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (moved) layer.setMarquee(rectFrom(p, q));
    },
    up(q) {
      layer.setMarquee(null);
      let rect = rectFrom(p, q);
      if (rect.w < 16 || rect.h < 10) rect = { x: p[0], y: p[1] - size, w: 180, h: size * 2.2 };
      editor.openInline({ key, kind: "freetext", rect: fit(editor, key, rect), text: "" });
    },
    cancel() {
      layer.setMarquee(null);
    },
  });
}

/** 从箭头尖拖到文本框的位置 */
function calloutDown(editor: Editor, key: string, el: Element, e: Press, tip: Point, layer: Layer) {
  const style = editor.s.styles.callout;
  const size = style.size ?? 12;
  const layout = (q: Point) => {
    const w = 160;
    const h = size * 2.4;
    // 往拖动方向展开，放不下就收回页内
    const rect = fit(editor, key, { x: q[0] < tip[0] ? q[0] - w : q[0], y: q[1] - h / 2, w, h });
    const mid = rect.y + h / 2;
    // 引线接在靠近箭头的那一侧
    const left = tip[0] < rect.x + w / 2;
    const side: Point = [left ? rect.x : rect.x + w, mid];
    const knee: Point = [side[0] + (left ? -16 : 16), mid];
    return { rect, strokes: [[tip, knee, side]] };
  };
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (!moved) return;
      const { rect, strokes } = layout(q);
      layer.setDraft({ type: "polyline", style, strokes });
      layer.setMarquee(rect);
    },
    up(q, _ev, moved) {
      layer.setDraft(null);
      layer.setMarquee(null);
      const { rect, strokes } = layout(moved ? q : [tip[0] + 60, tip[1] - 40]);
      editor.openInline({ key, kind: "callout", rect, strokes, text: "" });
    },
    cancel() {
      layer.setDraft(null);
      layer.setMarquee(null);
    },
  });
}

// ---------------------------------------------------------------- 绘图

function inkDown(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  const tool = editor.s.tool as "ink" | "highlight-free";
  const style = editor.s.styles[tool];
  const highlighter = tool === "highlight-free";
  const points: Point[] = [p];
  const draft = (): Draft => ({ type: highlighter ? "highlight" : "ink", style, strokes: [points.slice()] });
  track(editor, el, e, {
    move(q, ev) {
      const list = ev.getCoalescedEvents?.() ?? [];
      for (const c of list.length ? list : [ev]) {
        const pt = c === ev ? q : pointOn(editor, el, c);
        const last = points[points.length - 1];
        if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 0.6 / editor.s.zoom) points.push(pt);
      }
      layer.setDraft(draft());
    },
    up() {
      layer.setDraft(null);
      editor.addAnnot(
        key,
        {
          type: "ink",
          strokes: [points],
          color: style.color,
          width: style.width,
          opacity: style.opacity,
          highlighter: highlighter || undefined,
        },
        draft(),
      );
    },
    cancel() {
      layer.setDraft(null);
    },
  });
}

type ShapeTool = "square" | "circle" | "line" | "arrow" | "distance";

function shapeDown(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer, tool: ShapeTool) {
  const style = editor.s.styles[tool];
  const lined = tool === "line" || tool === "arrow" || tool === "distance";
  const shape = (q: Point, snap: boolean): Draft => {
    const end = snap ? snapEnd(p, q, !lined) : q;
    return lined
      ? { type: tool, style, strokes: [[p, end]], label: measureLabel(tool, [p, end], style) }
      : { type: tool, style, rect: rectFrom(p, end) };
  };
  track(editor, el, e, {
    move(q, ev, moved) {
      if (moved) layer.setDraft(shape(q, ev.shiftKey));
    },
    up(q, ev, moved) {
      layer.setDraft(null);
      if (!moved) return;
      const d = shape(q, ev.shiftKey);
      const init: AnnotInit = {
        type: tool,
        color: style.color,
        fill: style.fill,
        width: style.width,
        opacity: style.opacity,
      };
      if (d.strokes) init.strokes = d.strokes;
      else init.rect = d.rect;
      if (tool === "distance") init.scale = scaleOf(style);
      editor.addAnnot(key, init, d);
    },
    cancel() {
      layer.setDraft(null);
    },
  });
}

function pathDown(editor: Editor, key: string, e: Press, p: Point) {
  const path = editor.s.path;
  const again = e.timeStamp - lastClick.at < 400 && Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < 6;
  lastClick = { at: e.timeStamp, x: e.clientX, y: e.clientY };
  // 双击的第二下只用来结束，不再加点
  if (again && path?.key === key) return editor.finishPath();
  if (path && path.key !== key) editor.finishPath();
  const last = editor.s.path?.points.at(-1);
  editor.addPathPoint(key, e.shiftKey && last ? snapEnd(last, p, false) : p);
}

const corners = (r: Rect): Point[] => [
  [r.x, r.y],
  [r.x + r.w, r.y],
  [r.x + r.w, r.y + r.h],
  [r.x, r.y + r.h],
];

/** 云状框：拖出矩形；按住 Alt（或已经在逐点画）则当多边形 */
function cloudDown(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  if (e.altKey || editor.s.path) return pathDown(editor, key, e, p);
  const style = editor.s.styles.cloud;
  const draft = (r: Rect): Draft => ({ type: "cloud", style, strokes: [corners(r)] });
  boxDown(editor, el, e, p, layer, draft, (r, d) =>
    editor.addAnnot(
      key,
      {
        type: "cloud",
        strokes: [corners(r)],
        rect: r,
        color: style.color,
        fill: style.fill,
        width: style.width,
        opacity: style.opacity,
      },
      d,
    ),
  );
}

function eraseDown(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  const style = editor.s.styles.eraser;
  const radius = style.radius ?? 8;
  const points: Point[] = [p];
  const trail = (): Draft => ({
    type: "ink",
    style: { ...style, color: [0.5, 0.52, 0.56], width: radius * 2, opacity: 0.35 },
    strokes: [points.slice()],
  });
  layer.setDraft(trail());
  track(editor, el, e, {
    move(q) {
      points.push(q);
      layer.setDraft(trail());
    },
    up() {
      layer.setDraft(null);
      editor.erase(key, points, radius);
    },
    cancel() {
      layer.setDraft(null);
    },
  });
}

export function stampRect(editor: Editor, p: Point): Rect | null {
  const stamp = editor.s.stamp;
  if (!stamp) return null;
  let w: number;
  let h: number;
  if ("image" in stamp) {
    w = Math.min(120, stamp.width * 0.75);
    h = (w * stamp.height) / stamp.width;
  } else {
    // 中文按一个字宽、其余按半个字宽估算
    const units = [...stamp.text].reduce((n, c) => n + (c.codePointAt(0)! > 0x2e7f ? 1 : 0.58), 0);
    w = Math.max(80, units * 18 + 28);
    h = stamp.date ? 46 : 32;
  }
  return { x: p[0] - w / 2, y: p[1] - h / 2, w, h };
}

function stampDown(editor: Editor, key: string, p: Point) {
  const stamp = editor.s.stamp;
  const rect = stampRect(editor, p);
  if (!stamp || !rect) return editor.openDialog({ type: "stamp" });
  editor.addAnnot(
    key,
    "image" in stamp
      ? { type: "stamp", rect, image: stamp.image }
      : { type: "stamp", rect, color: stamp.color, stamp: { text: stamp.text, date: stamp.date } },
  );
}

function redactBox(editor: Editor, key: string, el: Element, e: Press, p: Point, layer: Layer) {
  const style = editor.s.styles.square;
  boxDown(
    editor,
    el,
    e,
    p,
    layer,
    (r) => ({ type: "redact", style, rects: [r] }),
    (r, d) => editor.addAnnot(key, { type: "redact", rects: [r] }, d),
  );
}

function cropDown(editor: Editor, key: string, el: Element, e: Press, p: Point) {
  const page = editor.page(key);
  if (!page) return;
  const clamp = (q: Point): Point => [Math.max(0, Math.min(page.w, q[0])), Math.max(0, Math.min(page.h, q[1]))];
  const set = (q: Point) => editor.store.set({ crop: { key, rect: rectFrom(clamp(p), clamp(q)) } });
  editor.store.set({ crop: null });
  track(editor, el, e, {
    move(q, _ev, moved) {
      if (moved) set(q);
    },
    up() {
      const r = editor.s.crop?.rect;
      if (r && (r.w < 8 || r.h < 8)) editor.store.set({ crop: null });
    },
    cancel() {
      editor.store.set({ crop: null });
    },
  });
}

// ---------------------------------------------------------------- 双击与手柄

export function pageDoubleClick(editor: Editor, key: string, e: React.MouseEvent) {
  const tool = editor.s.tool;
  if (editor.s.session || editor.locked || (tool !== "edit" && tool !== "select" && tool !== "pick")) return;
  const p = pointOn(editor, e.currentTarget, e);
  const hit = itemAt(editor, key, p);
  if (hit?.kind === "object" && hit.object.kind === "image") {
    editor.select(selectionOf(key, hit));
    void pickFile("image/*").then((f) => f && editor.replaceImage(f));
  } else if (hit?.kind === "annot" && (hit.annot.type === "freetext" || hit.annot.type === "callout")) {
    // 引线标注的 rect 含引线，就地改字要贴在文本框上
    if (!editor.locked)
      editor.openInline({
        key,
        kind: hit.annot.type,
        rect: hit.annot.rects?.[0] ?? hit.annot.rect,
        id: hit.annot.id,
        text: hit.annot.contents ?? "",
      });
  } else if (hit?.kind === "annot") {
    editor.select(selectionOf(key, hit));
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("[data-contents]")?.focus());
  } else if (tool === "select") {
    // 选择模式下双击文字直接进入编辑
    editor.store.set({ textSel: null });
    void editor.openTextAt(key, p);
  }
}

/** 变换框手柄：hx/hy 是单位正方形上的位置，对角为锚点 */
export function handleDown(
  editor: Editor,
  key: string,
  sel: Selection,
  frame: Mat,
  handle: [number, number] | "rotate",
  e: React.PointerEvent,
  page: Element,
) {
  if (e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  const inv = invert(frame);
  const p0 = pointOn(editor, page, e);
  const [cx, cy] = apply(frame, 0.5, 0.5);
  const lenX = Math.hypot(frame[0], frame[1]);
  const lenY = Math.hypot(frame[2], frame[3]);
  let started = false;
  track(editor, page, e, {
    move(q, ev, moved) {
      if (!moved) return;
      if (!started) {
        started = true;
        editor.startDrag(key, sel);
      }
      if (handle === "rotate") {
        let a = Math.atan2(q[1] - cy, q[0] - cx) - Math.atan2(p0[1] - cy, p0[0] - cx);
        if (ev.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
        return editor.moveDrag(rotateAbout(cx, cy, a));
      }
      const [hx, hy] = handle;
      const [u, v] = apply(inv, q[0], q[1]);
      const ax = 1 - hx;
      const ay = 1 - hy;
      let sx = hx === 0.5 || lenX < 1 ? 1 : (u - ax) / (hx - ax);
      let sy = hy === 0.5 || lenY < 1 ? 1 : (v - ay) / (hy - ay);
      if (ev.shiftKey) {
        const s = hx === 0.5 ? sy : hy === 0.5 ? sx : Math.max(sx, sy);
        sx = sy = s;
      }
      sx = Math.max(0.02, sx);
      sy = Math.max(0.02, sy);
      editor.moveDrag(mul(mul(inv, scaleAbout(ax, ay, sx, sy)), frame));
    },
    up() {
      if (started) editor.endDrag();
    },
    cancel() {
      editor.dropDrag();
    },
  });
}
