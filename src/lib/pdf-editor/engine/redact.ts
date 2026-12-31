import { PDFArray, PDFDict, PDFRef, PDFStream } from "@cantoo/pdf-lib";
import type { Rect, RedactReport } from "../protocol";
import type { Bitmap } from "../protocol";
import { PageEdit, drawnNames, itemRect, privateSub, rewriteObject } from "./edit";
import { type Mat, apply, contains, intersect, inv } from "./geom";
import { bitmapObject } from "./images";
import type { ImageItem, PageModel, TextItem } from "./interp";
import { BLOCK_TAG } from "./interp";
import { Lexer, tokText } from "./lexer";
import { N, streamBytes } from "./pdfobj";
import type { Host } from "./session";
import type { Store } from "./store";
import { rectPath } from "./text";

const hit = (a: Rect, b: Rect) => {
  const r = intersect(a, b);
  return r.w > 0 && r.h > 0;
};

export function glyphBox(it: TextItem, i: number): Rect {
  const g = it.glyphs[i];
  const [a, b, c, d] = it.m;
  // 沿文字方向的跨度：横排用实际前进量；竖排前进方向是纵向，要改用字身宽度。
  // 零宽字符（组合符号等）也给一点宽度 —— 宽度为 0 的框永远不会被判定命中，涂黑就会漏掉它
  let ux = g.ax;
  let uy = g.ay;
  if (it.gs.font?.vertical || Math.hypot(ux, uy) < 0.1 * Math.hypot(a, b)) {
    const w = Math.max(g.w, 0.1);
    ux = a * w;
    uy = b * w;
  }
  // 垂直方向：基线下 0.22em 到基线上 0.8em
  const pts = [-0.22, 0.8].flatMap((t) => [
    [g.x + t * c, g.y + t * d],
    [g.x + ux + t * c, g.y + uy + t * d],
  ]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
}

/** 真正删除矩形之下的内容，而不是盖一个黑块。返回统计；annots 由调用方处理。 */
export function redactPage(
  host: Host,
  model: PageModel,
  rects: Rect[],
  pixels: (it: ImageItem) => Bitmap | null,
  removed: Set<PDFRef>,
): Omit<RedactReport, "annots"> {
  const { store } = host;
  const edit = new PageEdit(store, model);
  const rep = { glyphs: 0, images: 0, paths: 0, partialPaths: 0 };
  const touched = new Set<string>();
  for (const it of model.items) {
    if (it.kind === "text") {
      const kill = new Set<number>();
      it.glyphs.forEach((_, i) => {
        const b = glyphBox(it, i);
        // 压到字身 15% 以上就算命中，擦边的相邻行不误伤
        if (
          rects.some((r) => {
            const x = intersect(r, b);
            return x.w * x.h > 0.15 * b.w * b.h;
          })
        )
          kill.add(i);
      });
      if (!kill.size) continue;
      rep.glyphs += kill.size;
      edit.removeGlyphs(it, kill);
      touched.add(`${it.ci}:${it.op}`);
    } else if (it.kind === "image") {
      const r = it.gs.clip ? intersect(itemRect(it), it.gs.clip) : itemRect(it);
      const over = rects.filter((q) => hit(q, r));
      if (!over.length) continue;
      rep.images++;
      if (it.ref) removed.add(it.ref);
      if (over.some((q) => contains(q, r, 0.5))) {
        edit.removeItem(it);
        continue;
      }
      const px = pixels(it);
      // 解不出像素时宁可整张删掉，也不留下可还原的原图
      if (!px) {
        edit.removeItem(it);
        continue;
      }
      blackout(px, it.m, over);
      const name = edit.resource(it.ci, "XObject", "PeIm", bitmapObject(store, px));
      rewriteObject(edit, it, undefined, { body: `/${name} Do` });
    } else {
      const r = itemRect(it);
      if (!r.w && !r.h) continue;
      const over = rects.filter((q) => hit(q, { x: r.x, y: r.y, w: Math.max(r.w, 0.01), h: Math.max(r.h, 0.01) }));
      if (!over.length) continue;
      if (over.some((q) => contains(q, r, 0.25))) {
        edit.removeItem(it);
        rep.paths++;
      }
      // 覆盖整页的底色之类不含信息，不必提醒
      else if (r.w * r.h < 0.5 * model.w * model.h) rep.partialPaths++;
    }
  }
  stripActualText(edit, model, touched);
  // 被改写过的表单对象，旧版本同样含有原文
  for (const c of model.containers) if (c.ref) removed.add(c.ref);
  const user = inv(model.view);
  edit.append(
    `q /${edit.alpha(0, { ca: 1, CA: 1, BM: "Normal" })} gs 0 g ${rects.map((r) => rectPath(user, r.x, r.y, r.w, r.h)).join(" ")} f Q`,
  );
  edit.commit();
  return rep;
}

const SPOKEN = ["ActualText", "Alt", "E"];

/**
 * 内容流之外还可能藏着原文的地方：
 * - 别的页面共享同一份资源字典，虽然不画，却仍引用着被涂黑的图片或表单对象
 * - 结构树节点上的 ActualText / Alt / E，页面缩略图，编辑软件的私有数据
 */
export function scrubResidue(store: Store, pages: number[], removed: Set<PDFRef>) {
  const { ctx } = store;
  store.pageRefs.forEach((ref, i) => {
    const page = store.page(i);
    if (pages.includes(i))
      for (const k of ["Thumb", "PieceInfo"]) if (page.has(N(k))) store.mutate<PDFDict>(ref).delete(N(k));
    const res = ctx.lookup(page.get(N("Resources")));
    const xo = res instanceof PDFDict ? ctx.lookup(res.get(N("XObject"))) : undefined;
    if (!(xo instanceof PDFDict)) return;
    const held = xo
      .entries()
      .filter(([, v]) => v instanceof PDFRef && removed.has(v))
      .map(([k]) => k.decodeText());
    if (!held.length) return;
    const used = usedNames(store, i);
    const idle = held.filter((n) => !used.has(n));
    if (!idle.length) return;
    const own = privateSub(store, privateSub(store, store.mutate<PDFDict>(ref), "Resources"), "XObject");
    for (const n of idle) own.delete(N(n));
  });

  const hit = new Set(pages.map((i) => store.pageRefs[i]));
  const seen = new Set<PDFRef>();
  const stack: [unknown, PDFRef | undefined][] = [[store.root.get(N("StructTreeRoot")), undefined]];
  while (stack.length) {
    const [o, inherited] = stack.pop()!;
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
    }
    const d = ctx.lookup(o as PDFRef);
    if (d instanceof PDFArray) {
      for (const v of d.asArray()) stack.push([v, inherited]);
      continue;
    }
    if (!(d instanceof PDFDict)) continue;
    const pg = d.get(N("Pg"));
    const at = pg instanceof PDFRef ? pg : inherited;
    if (o instanceof PDFRef && at && hit.has(at) && SPOKEN.some((k) => d.has(N(k)))) {
      const m = store.mutate<PDFDict>(o);
      for (const k of SPOKEN) m.delete(N(k));
    }
    stack.push([d.get(N("K")), at]);
  }
}

function usedNames(store: Store, i: number): Set<string> {
  const { ctx } = store;
  const c = ctx.lookup(store.page(i).get(N("Contents")));
  const out = new Set<string>();
  for (const s of c instanceof PDFArray ? c.asArray() : [c])
    for (const n of drawnNames(streamBytes(ctx.lookup(s)))) out.add(n);
  // 借用页面资源的表单对象也算使用
  const res = ctx.lookup(store.page(i).get(N("Resources"))) as PDFDict;
  const xo = ctx.lookup(res.get(N("XObject"))) as PDFDict;
  for (const n of [...out]) {
    const f = ctx.lookup(xo.get(N(n)));
    if (f instanceof PDFStream && !f.dict.has(N("Resources"))) for (const k of drawnNames(streamBytes(f))) out.add(k);
  }
  return out;
}

/** BDC 属性里的 ActualText / Alt 会原样保留被删文字，涉及的段落一并去掉。 */
function stripActualText(edit: PageEdit, model: PageModel, touched: Set<string>) {
  for (const c of model.containers) {
    const open: { start: number; end: number; dirty: boolean }[] = [];
    c.ops.forEach((o, i) => {
      if (o.name === "BDC" || o.name === "BMC") open.push({ start: o.start, end: o.end, dirty: false });
      else if (o.name === "EMC") {
        const t = open.pop();
        if (!t?.dirty) return;
        const op = [...new Lexer(c.bytes.subarray(t.start, t.end)).ops()][0];
        const tag = op?.args[0];
        const props = op?.args[1];
        if (tag?.t !== "name" || tag.v === BLOCK_TAG) return;
        if (props?.t === "name") {
          // 命名属性表：只保留结构编号，不再引用可能带替代文本的字典
          const { ctx } = edit.store;
          const all = ctx.lookup(c.res.get(N("Properties")));
          const d = all instanceof PDFDict ? ctx.lookup(all.get(N(props.v))) : undefined;
          if (d instanceof PDFDict && SPOKEN.some((k) => d.has(N(k)))) {
            const id = d.get(N("MCID"));
            edit.replace(c.index, t.start, t.end, `${tokText(tag)} <<${id ? `/MCID ${id}` : ""}>> BDC`);
          }
          return;
        }
        if (props?.t !== "dict") return;
        let cut = false;
        for (const k of SPOKEN) cut = props.v.delete(k) || cut;
        if (cut) edit.replace(c.index, t.start, t.end, `${tokText(tag)} ${tokText(props)} BDC`);
      } else if (touched.has(`${c.index}:${i}`)) for (const t of open) t.dirty = true;
    });
  }
}

function blackout(b: Bitmap, m: Mat, rects: Rect[]) {
  // 逐像素反查所在的视图坐标，旋转或倾斜放置的图片也能准确涂黑
  for (let y = 0; y < b.height; y++) {
    for (let x = 0; x < b.width; x++) {
      const [vx, vy] = apply(m, (x + 0.5) / b.width, 1 - (y + 0.5) / b.height);
      const pad = Math.max(Math.hypot(m[0], m[1]) / b.width, Math.hypot(m[2], m[3]) / b.height);
      if (rects.some((r) => vx >= r.x - pad && vx <= r.x + r.w + pad && vy >= r.y - pad && vy <= r.y + r.h + pad)) {
        const o = (y * b.width + x) * 4;
        b.data[o] = b.data[o + 1] = b.data[o + 2] = 0;
        b.data[o + 3] = 255;
      }
    }
  }
}
