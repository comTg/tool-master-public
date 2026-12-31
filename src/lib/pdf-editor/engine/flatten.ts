/** 拼合：把表单控件并入页面内容，删掉默认不可见的可选内容层。 */
import { PDFArray, PDFDict, type PDFObject, PDFRef, PDFStream } from "@cantoo/pdf-lib";
import { annotAppearances, annotEntries, paintAppearances, removeAnnots, resolveAnnots } from "./annots";
import { PageEdit } from "./edit";
import { isPlaceholder, settleForms } from "./forms";
import { type Container, type Item, interpret } from "./interp";
import { Lexer } from "./lexer";
import type { FontCache } from "./pdffont";
import { N, nameOf, numOf } from "./pdfobj";
import type { Store } from "./store";
import type { Fonts } from "./textlayout";

export async function flattenForms(store: Store, fonts: FontCache, pages: number[], text?: Fonts) {
  await settleForms(store, text);
  for (const page of pages) {
    const widgets = annotEntries(store, page).filter(
      (e) => nameOf(store.ctx.lookup(e.dict.get(N("Subtype")))) === "Widget",
    );
    if (!widgets.length) continue;
    const refs = resolveAnnots(
      store,
      page,
      widgets.map((w) => w.id),
    );
    const shown = refs.filter(({ ref }) => {
      const d = store.ctx.lookup(ref, PDFDict);
      return !((numOf(store.ctx.lookup(d.get(N("F")))) ?? 0) & (2 | 32)) && !isPlaceholder(store, d);
    });
    paintAppearances(
      store,
      fonts,
      page,
      annotAppearances(
        store,
        page,
        shown.map((r) => r.ref.toString()),
      ),
    );
    removeAnnots(
      store,
      page,
      refs.map((r) => r.ref.toString()),
    );
  }
  const acro = store.ctx.lookup(store.root.get(N("AcroForm")));
  const fields = acro instanceof PDFDict ? store.ctx.lookup(acro.get(N("Fields"))) : undefined;
  if (acro instanceof PDFDict && !(fields instanceof PDFArray && fields.size())) {
    store.mutate<PDFDict>(store.ctx.trailerInfo.Root as PDFRef).delete(N("AcroForm"));
  }
}

/** 按 OCProperties 默认配置判断一个 OCG / OCMD 是否可见 */
function visibility(store: Store, config: PDFDict | undefined) {
  const { ctx } = store;
  const refs = (k: string) => {
    const a = ctx.lookup(config?.get(N(k)));
    return new Set(a instanceof PDFArray ? a.asArray() : []);
  };
  const baseOff = nameOf(ctx.lookup(config?.get(N("BaseState")))) === "OFF";
  const on = refs("ON");
  const off = refs("OFF");
  const visible = (o: PDFObject | undefined, depth = 0): boolean => {
    const d = ctx.lookup(o);
    if (d instanceof PDFArray) {
      // 可见性表达式 /VE
      const op = nameOf(ctx.lookup(d.get(0)));
      const args = d
        .asArray()
        .slice(1)
        .map((x) => depth > 16 || visible(x, depth + 1));
      return op === "Not" ? !args[0] : op === "Or" ? args.some(Boolean) : args.every(Boolean);
    }
    if (!(d instanceof PDFDict)) return true;
    if (nameOf(d.get(N("Type"))) !== "OCMD") return !(o instanceof PDFRef) || (baseOff ? on.has(o) : !off.has(o));
    if (d.has(N("VE"))) return visible(d.get(N("VE")), depth + 1);
    const list = ctx.lookup(d.get(N("OCGs")));
    const members = list instanceof PDFArray ? list.asArray() : d.get(N("OCGs")) ? [d.get(N("OCGs"))!] : [];
    if (!members.length) return true;
    const states = members.map((m) => visible(m, depth + 1));
    const policy = nameOf(ctx.lookup(d.get(N("P")))) ?? "AnyOn";
    return policy === "AllOn"
      ? states.every(Boolean)
      : policy === "AnyOff"
        ? states.some((v) => !v)
        : policy === "AllOff"
          ? states.every((v) => !v)
          : states.some(Boolean);
  };
  return visible;
}

/** 容器里落在不可见层内的操作符下标，以及所有 /OC 标记的起始下标 */
function scanLayers(store: Store, c: Container, visible: (o: PDFObject | undefined) => boolean) {
  const { ctx } = store;
  const resource = (cat: string, name: string) => {
    const d = ctx.lookup(c.res.get(N(cat)));
    return d instanceof PDFDict ? d.get(N(name)) : undefined;
  };
  const argsOf = (i: number) => [...new Lexer(c.bytes.subarray(c.ops[i].start, c.ops[i].end)).ops()][0]?.args ?? [];
  const out = new Set<number>();
  const marks: number[] = [];
  const stack: boolean[] = [];
  for (let i = 0; i < c.ops.length; i++) {
    const name = c.ops[i].name;
    if (name === "BMC") stack.push(false);
    else if (name === "BDC") {
      const [tag, props] = argsOf(i);
      const oc = tag?.t === "name" && tag.v === "OC" && props?.t === "name";
      if (oc) marks.push(i);
      stack.push(!!oc && !visible(resource("Properties", (props as { v: string }).v)));
    } else if (name === "EMC") stack.pop();
    else if (stack.includes(true)) out.add(i);
    else if (name === "Do") {
      const [x] = argsOf(i);
      const o = x?.t === "name" ? ctx.lookup(resource("XObject", x.v)) : undefined;
      if (!(o instanceof PDFStream) || !o.dict.has(N("OC"))) continue;
      if (!visible(o.dict.get(N("OC")))) out.add(i);
    }
  }
  return { hidden: out, marks };
}

/** 不可见层里的绘制内容从内容流里真正删掉，状态操作符保留 */
function stripPage(
  store: Store,
  fonts: FontCache,
  page: number,
  visible: (o: PDFObject | undefined) => boolean,
  neutralize: boolean,
) {
  const model = interpret(store, fonts, page);
  const edit = new PageEdit(store, model);
  const layers = model.containers.map((c) => scanLayers(store, c, visible));
  const hidden = layers.map((l) => l.hidden);
  /** 整个调用都被删掉的子容器，里面的东西不用再改 */
  const dead = new Set<number>();
  let changed = false;
  for (const c of model.containers) {
    if (c.parent < 0) continue;
    const at = model.containers[c.parent].ops.findIndex((o) => o.start === c.at[0]);
    if (dead.has(c.parent) || hidden[c.parent].has(at)) dead.add(c.index);
  }
  const covered = new Set<string>();
  for (const it of model.items as Item[]) {
    if (dead.has(it.ci) || !hidden[it.ci].has(it.op)) continue;
    edit.removeItem(it);
    covered.add(`${it.ci}:${it.op}`);
    changed = true;
  }
  for (const c of model.containers) {
    if (dead.has(c.index)) continue;
    // OCProperties 一删，所有图层都算打开，AllOff 之类的策略会反过来；标记要一并解除
    for (const i of neutralize ? layers[c.index].marks : []) {
      edit.replace(c.index, c.ops[i].start, c.ops[i].end, "/PeLayer BMC");
      changed = true;
    }
    for (const i of hidden[c.index]) {
      const { name, start, end } = c.ops[i];
      if (covered.has(`${c.index}:${i}`)) continue;
      if (name === "Do" || name === "sh" || name === "Tj" || name === "TJ" || name === "BI")
        edit.replace(c.index, start, end, "");
      else if (name === "'" || name === '"') edit.replace(c.index, start, end, "T*");
      else continue;
      changed = true;
    }
  }
  if (changed) edit.commit();
}

/** 留下来的对象上的 /OC 键、资源里指向图层的 /Properties 同样要摘掉，否则图层名还留在文件里 */
function unlayer(store: Store, page: number) {
  const { ctx } = store;
  const seen = new Set<PDFRef>();
  const isLayer = (o: PDFObject) => {
    const d = ctx.lookup(o);
    const type = d instanceof PDFDict ? nameOf(d.get(N("Type"))) : undefined;
    return type === "OCG" || type === "OCMD";
  };
  const walk = (owner: PDFDict, depth: number) => {
    const res = ctx.lookup(owner.get(N("Resources")));
    if (!(res instanceof PDFDict) || depth > 8) return;
    const props = ctx.lookup(res.get(N("Properties")));
    if (props instanceof PDFDict && props.values().some(isLayer)) {
      const own = store.mutableSub(store.mutableSub(owner, "Resources"), "Properties");
      for (const [k, v] of own.entries()) if (isLayer(v)) own.delete(k);
    }
    const xo = ctx.lookup(res.get(N("XObject")));
    if (!(xo instanceof PDFDict)) return;
    for (const ref of xo.values()) {
      const o = ctx.lookup(ref);
      if (!(ref instanceof PDFRef) || !(o instanceof PDFStream) || seen.has(ref)) continue;
      seen.add(ref);
      if (!o.dict.has(N("OC")) && !o.dict.has(N("Resources"))) continue;
      const dict = store.mutate<PDFStream>(ref).dict;
      dict.delete(N("OC"));
      walk(dict, depth + 1);
    }
  };
  walk(store.mutate<PDFDict>(store.pageRefs[page]), 0);
  for (const e of annotEntries(store, page)) {
    if (e.ref && e.dict.has(N("OC"))) store.mutate<PDFDict>(e.ref).delete(N("OC"));
  }
}

/**
 * 按默认配置删掉不可见图层的内容与批注（须在事务内调用）。
 * 不传 page 时处理全部页并移除 OCProperties；只传一页时保留 OCProperties 和图层标记之外的设置，
 * 否则其它页的隐藏内容会露出来。返回文档原本是否带图层。
 */
export function removeHiddenLayers(store: Store, fonts: FontCache, page?: number): boolean {
  const props = store.ctx.lookup(store.root.get(N("OCProperties")));
  if (!(props instanceof PDFDict)) return false;
  const config = store.ctx.lookup(props.get(N("D")));
  const visible = visibility(store, config instanceof PDFDict ? config : undefined);
  const whole = page === undefined;
  for (const i of whole ? store.pageRefs.map((_, n) => n) : [page]) {
    stripPage(store, fonts, i, visible, whole);
    const gone = annotEntries(store, i).filter((e) => e.dict.has(N("OC")) && !visible(e.dict.get(N("OC"))));
    if (gone.length)
      removeAnnots(
        store,
        i,
        gone.map((e) => e.id),
      );
    if (whole) unlayer(store, i);
    store.touchPage(i);
  }
  if (whole) {
    store.mutate<PDFDict>(store.ctx.trailerInfo.Root as PDFRef).delete(N("OCProperties"));
    store.touchPage("all");
  }
  return true;
}
