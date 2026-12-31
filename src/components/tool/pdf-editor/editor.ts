import type {
  AnnotInit,
  AnnotPatch,
  Args,
  DocState,
  LinkTarget,
  Mat,
  OpName,
  Ops,
  PageContent,
  Point,
  RGB,
  Rect,
  Result,
  SessionModel,
  StyleInfo,
} from "@/lib/pdf-editor/protocol";
import { PASSWORD_REQUIRED } from "@/lib/pdf-editor/protocol";
// 控制器：所有对内核的调用与界面状态的变更都从这里走。
// 改文档的操作排成一条串行链，参数（尤其对象 id）在轮到它执行时才取，避免拿旧版本的 id。
import { createContext, useContext } from "react";
import { bitmapToPng, download, onDownload, pickFile, readImage } from "./files";
import { IDENTITY, translate } from "./geom";
import {
  type Expect,
  type Selection,
  expectOf,
  hitTest,
  reselect,
  selectedItems,
  selectionOf,
  selectionSize,
} from "./items";
import type { KernelLike } from "./kernel";
import {
  type Draft,
  type Ghost,
  type Inline,
  type SidePanel,
  type StampSpec,
  type State,
  type Tab,
  type Toast,
  type Tool,
  type ToolStyle,
  initialState,
  scaleOf,
} from "./model";
import { RenderQueue } from "./render";
import { SaveMark } from "./saved";
import { Store, useStore } from "./store";
import { type Affinity, hitText, toLocal } from "./textGeom";
import { type ParaPatch, type TextJob, TextQueue, applyEdit, diffText } from "./textQueue";
import { bridgeToasts } from "./toasts";
import { defaultTool, isFieldTool } from "./tools";

/** 返回值里带 DocState 的操作 */
export type DocOp = { [K in OpName]: Ops[K][1] extends DocState ? K : never }[OpName];

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface LocalFontData {
  family: string;
  fullName: string;
  postscriptName: string;
  style: string;
  blob(): Promise<Blob>;
}

export class Editor {
  readonly kernel: KernelLike;
  readonly store = new Store<State>(initialState);
  readonly renders = new RenderQueue();
  /** 由 Viewer 提供：当前视口中心落在哪一页的哪个位置 */
  viewCenter: () => { key: string; point: Point } | null = () => null;

  private chain: Promise<unknown> = Promise.resolve();
  private queue: TextQueue | null = null;
  private committing: Promise<unknown> | null = null;
  private loading = new Map<string, { version: number; promise: Promise<PageContent | null> }>();
  private queuedNudge: Point = [0, 0];
  private serialNo = 0;
  private toastTimer = 0;
  private findTimer = 0;
  private radioNo = 0;
  private mark = new SaveMark();
  /** 正在套用的是撤销还是重做的结果 */
  private replaying: "undo" | "redo" | null = null;
  /** 连续放置单选框时共用的组名 */
  private radioGroup = "";
  /** 用户每换一次选择加一；改动排队期间据此判断选的还是不是原来那些 */
  private picked = 0;

  private closeToasts: () => void;
  /** 用户已确认放弃修改、正在离开页面 */
  leaving = false;

  constructor(kernel: KernelLike) {
    this.kernel = kernel;
    onDownload((bytes, type) => this.warnUnencrypted(bytes, type));
    this.closeToasts = bridgeToasts(this.store, () => this.dismissToast());
  }

  /** 离开页面：撤掉提示和还没到点的计时器 */
  dispose() {
    clearTimeout(this.toastTimer);
    clearTimeout(this.findTimer);
    this.closeToasts();
    onDownload(() => {});
  }

  /** 作者限制了修改、又还没输权限密码：只能看、查、复制 */
  get locked() {
    return !!this.s.doc?.security?.locked;
  }

  /** 源文件带加密、下载的却是明文时说一声；紧跟在别的提示后面也要让人看到 */
  private warnUnencrypted(bytes: Uint8Array, type: string) {
    const security = this.s.doc?.security;
    if (!security || security.locked || type !== "application/pdf") return;
    if (new TextDecoder("latin1").decode(bytes.subarray(-4096)).includes("/Encrypt")) return;
    this.toast("导出的文件不再加密", "warn", true, {
      label: "加密锁",
      run: () => this.openDialog({ type: "encrypt" }),
    });
  }

  async unlock(password: string) {
    await this.mutate(async () => {
      try {
        this.apply(await this.kernel.call("unlock", { password }), { dialog: null });
        // 解锁是按原始文件重新加载，还没有任何修改
        this.mark.reset();
      } catch (e) {
        if (!message(e).includes(PASSWORD_REQUIRED)) throw e;
        this.set({ dialog: { type: "unlock", wrong: true } });
      }
    });
  }

  get s() {
    return this.store.state;
  }
  private set(patch: Partial<State>) {
    this.store.set(patch);
  }

  /** 设备像素 / pt，预览位图与浮层按它渲染 */
  get deviceScale() {
    return Math.min(6, this.s.zoom * (window.devicePixelRatio || 1));
  }

  indexOf(key: string) {
    return this.s.doc?.pages.findIndex((p) => p.key === key) ?? -1;
  }
  page(key: string) {
    return this.s.doc?.pages.find((p) => p.key === key) ?? null;
  }

  toast(text: string, kind: Toast["kind"] = "info", sticky = false, action?: Toast["action"]) {
    clearTimeout(this.toastTimer);
    this.set({ toast: { id: ++this.serialNo, text, kind, sticky, action } });
    if (!sticky)
      this.toastTimer = window.setTimeout(() => this.set({ toast: null }), kind === "error" || action ? 7000 : 3500);
  }
  dismissToast() {
    this.set({ toast: null });
  }

  private mutate<T>(fn: () => Promise<T>): Promise<T | undefined> {
    const next = this.chain.then(fn).catch((e) => {
      this.toast(message(e), "error");
      return undefined;
    });
    this.chain = next;
    return next;
  }

  /**
   * 执行一个会返回文档状态的操作：先提交正在编辑的文字，排进串行链，再套用结果。
   * 失败时弹出提示并返回 undefined。对话框和页面视图统一用它，不要直接 kernel.call。
   */
  async act<K extends DocOp>(
    op: K,
    args: Args<K> | (() => Args<K>),
    patch?: Partial<State>,
  ): Promise<Result<K> | undefined> {
    await this.commitText();
    return this.mutate(async () => {
      const r = await this.kernel.call(op, typeof args === "function" ? (args as () => Args<K>)() : args);
      this.apply(r as DocState, patch);
      return r;
    });
  }

  /** 只读或导出类操作：同样先提交文字、排队，但不改文档状态 */
  async ask<K extends OpName>(op: K, args: Args<K>): Promise<Result<K> | undefined> {
    await this.commitText();
    return this.mutate(async () => {
      const at = this.mark.position;
      const result = await this.kernel.call(op, args);
      // 加密导出与签名拿到字节后对话框随即下载
      if (op === "exportEncrypted" || op === "exportSigned") this.saved(at);
      return result;
    });
  }

  openDialog(dialog: State["dialog"]) {
    void this.commitText().then(() => this.set({ dialog }));
  }

  // ------------------------------------------------------------ 文档状态

  private apply(doc: DocState, patch: Partial<State> = {}, ghost?: Omit<Ghost, "id" | "fromRev" | "untilRev">) {
    const before = this.s.doc;
    if (before && doc.version !== before.version) {
      if (this.replaying) this.mark[this.replaying]();
      else this.mark.change(doc.history.depth - before.history.depth);
    }
    const revs = { ...this.s.revs };
    const dirty = doc.dirty === "all" ? doc.pages.map((_, i) => i) : doc.dirty;
    for (const i of dirty) {
      const key = doc.pages[i]?.key;
      if (key) revs[key] = (revs[key] ?? 0) + 1;
    }
    for (const p of doc.pages) revs[p.key] ??= 1;
    const keys = new Set(doc.pages.map((p) => p.key));
    let ghosts = patch.ghosts ?? this.s.ghosts;
    if (ghost && keys.has(ghost.key)) {
      ghosts = [
        ...ghosts,
        { ...ghost, id: ++this.serialNo, fromRev: this.s.revs[ghost.key] ?? 0, untilRev: revs[ghost.key] },
      ];
    }
    const redacts = Object.fromEntries(Object.entries(this.s.redacts).filter(([k]) => keys.has(k)));
    this.set({
      sel: null,
      textSel: null,
      crop: null,
      path: this.s.path && keys.has(this.s.path.key) ? this.s.path : null,
      ...patch,
      doc,
      revs,
      ghosts,
      redacts: patch.redacts ?? redacts,
      current: patch.current ?? Math.min(this.s.current, doc.pages.length - 1),
      pageSel: patch.pageSel ?? this.s.pageSel.filter((k) => keys.has(k)),
    });
    // 不在视口里的脏页也要重新数一遍涂黑标记
    for (const i of dirty) {
      const key = doc.pages[i]?.key;
      if (key && this.s.redacts[key]) void this.ensureContent(key);
    }
    if (this.s.find?.query && doc.dirty.length) this.scheduleFind(0);
  }

  /** 应用结果的同时换上目标页的新内容并重新选中，避免选框闪一下 */
  private async settle(
    doc: DocState,
    key: string,
    pick: (c: PageContent) => Selection | null,
    patch: Partial<State> = {},
    ghost?: Omit<Ghost, "id" | "fromRev" | "untilRev">,
  ) {
    const page = doc.pages.findIndex((p) => p.key === key);
    if (page < 0) return this.apply(doc, patch, ghost);
    const data = await this.kernel.call("content", { page });
    const contents = { ...this.s.contents, [key]: { version: doc.version, data } };
    this.apply(doc, { ...patch, contents, sel: pick(data) }, ghost);
    this.countRedacts(key, data);
  }

  private countRedacts(key: string, data: PageContent) {
    const n = data.annots.filter((a) => a.type === "redact").length;
    if ((this.s.redacts[key] ?? 0) !== n) this.set({ redacts: { ...this.s.redacts, [key]: n } });
  }

  fresh(key: string): PageContent | null {
    const c = this.s.contents[key];
    return c && c.version === this.s.doc?.version ? c.data : null;
  }

  ensureContent(key: string): Promise<PageContent | null> {
    const doc = this.s.doc;
    const page = this.indexOf(key);
    if (!doc || page < 0) return Promise.resolve(null);
    const have = this.fresh(key);
    if (have) return Promise.resolve(have);
    const running = this.loading.get(key);
    if (running?.version === doc.version) return running.promise;
    const version = doc.version;
    const promise = this.kernel.call("content", { page, version }).then(
      (data) => {
        if (data.stale || this.s.doc?.version !== version) return null;
        this.set({ contents: { ...this.s.contents, [key]: { version, data } } });
        this.countRedacts(key, data);
        return data;
      },
      (e) => {
        this.toast(message(e), "error");
        return null;
      },
    );
    this.loading.set(key, { version, promise });
    return promise;
  }

  private async scanRedacts(serial: number) {
    const pages = this.s.doc?.pages ?? [];
    if (pages.length > 200) return;
    for (const p of pages) {
      if (this.serialDoc !== serial) return;
      if (!(await this.ensureContent(p.key))) await this.settled(p.key);
    }
  }
  private serialDoc = 0;

  private saved(position: number) {
    this.mark.keep(position);
    // 状态没变，也要通知订阅者：离开保护按 unsaved() 增减历史记录
    this.set({});
  }

  /** 会丢掉修改时先问一句 */
  unsaved() {
    if (!this.s.doc) return false;
    const { session, inline } = this.s;
    // 还没落成事务的输入也算：正在编辑的文字、页面上的就地输入框、正在填的表单域
    const typing =
      session &&
      !(session.block === null && !session.text.trim()) &&
      (session.model.changed || session.text !== session.model.text);
    const field = document.activeElement;
    const filling =
      field instanceof HTMLElement &&
      field.dataset.value !== undefined &&
      (field as HTMLInputElement).value !== field.dataset.value;
    return this.mark.dirty || !!typing || (!!inline && inline.text !== (inline.original ?? "")) || filling;
  }

  private confirmDiscard(label: string, run: () => void) {
    if (!this.unsaved()) return false;
    // 不经 openDialog：那会提交正在编辑的文字，取消时应当原样留着
    this.set({ dialog: { type: "discard", label, run } });
    return true;
  }

  async open(bytes: Uint8Array, name: string, password?: string, confirmed = false) {
    if (!confirmed && this.confirmDiscard("放弃修改并打开", () => void this.open(bytes, name, password, true))) return;
    await this.cancelText();
    this.set({ busy: true, dialog: null });
    await this.mutate(async () => {
      try {
        // bytes 传给 Worker 时是拷贝，弹密码框后还能再用
        const doc = await this.kernel.call("open", { bytes, password });
        this.reset(doc, name);
      } catch (e) {
        if (message(e).includes(PASSWORD_REQUIRED))
          this.set({ dialog: { type: "password", bytes, name, wrong: password !== undefined } });
        else throw e;
      }
    });
    this.set({ busy: false });
  }

  async openBlank(confirmed = false) {
    if (!confirmed && this.confirmDiscard("放弃修改并新建", () => void this.openBlank(true))) return;
    this.set({ dialog: null });
    await this.cancelText();
    await this.mutate(async () => this.reset(await this.kernel.call("blank", {}), "未命名.pdf"));
  }

  private reset(doc: DocState, name: string) {
    this.loading.clear();
    const serial = ++this.serialDoc;
    this.apply(
      { ...doc, dirty: "all" },
      {
        fileName: name,
        contents: {},
        drawn: {},
        redacts: {},
        ghosts: [],
        drag: null,
        session: null,
        current: 0,
        pageSel: [],
        find: null,
        toast: null,
        fit: true,
        tool: doc.security?.locked ? "select" : defaultTool(this.s.tab),
        path: null,
        inline: null,
        scrollTo: { page: 0, nonce: ++this.serialNo },
      },
    );
    // 放在 apply 之后：换文档带来的版本变化不算修改
    this.mark.reset();
    void this.loadFonts();
    void this.scanRedacts(serial);
  }

  async exportPdf() {
    await this.commitText();
    await this.mutate(async () => {
      const at = this.mark.position;
      const bytes = await this.kernel.call("export", {});
      download(bytes, this.s.fileName || "document.pdf");
      this.saved(at);
    });
  }

  undo() {
    return this.history("undo");
  }
  redo() {
    return this.history("redo");
  }
  private history(op: "undo" | "redo") {
    if (this.s.session) {
      this.queue?.push({ t: op });
      return;
    }
    this.cancelInline();
    void this.mutate(async () => {
      const doc = await this.kernel.call(op, {});
      this.replaying = op;
      try {
        this.apply(doc, { drag: null, path: null });
      } finally {
        this.replaying = null;
      }
    });
  }

  /** 排队中的改动做完、该页内容换新之后 */
  settled(key: string) {
    return this.chain.then(() => this.ensureContent(key));
  }

  // ------------------------------------------------------------ 工具与选择

  setTab(tab: Tab) {
    if (tab === this.s.tab) return;
    this.leaveTool();
    this.set({ tab, tool: this.locked ? "select" : defaultTool(tab), sel: null });
  }

  setTool(tool: Tool) {
    if (this.locked && !READ_ONLY_TOOLS.has(tool)) return;
    this.leaveTool();
    const keep = tool === "edit" || tool === "select" || tool === "pick";
    if (tool === "field-radio") this.radioGroup = `单选组${++this.radioNo}`;
    this.set({ tool, sel: keep ? this.s.sel : null });
  }

  /** 换工具前把进行中的东西收尾 */
  private leaveTool() {
    if (this.s.session) void this.commitText();
    this.commitInline();
    if (this.s.path) this.finishPath();
    this.set({ textSel: null, crop: null });
  }

  openSidebar(panel: SidePanel) {
    this.set({ sidebar: { open: true, panel } });
  }

  setToolStyle(tool: string, patch: Partial<ToolStyle>) {
    this.set({ styles: { ...this.s.styles, [tool]: { ...this.s.styles[tool], ...patch } } });
  }

  select(sel: Selection | null) {
    if (sel === this.s.sel) return;
    this.picked++;
    this.set({ sel: sel && selectionSize(sel) ? sel : null });
  }

  private selection() {
    const sel = this.s.sel;
    const content = sel && this.fresh(sel.key);
    if (!sel || !content) return null;
    return { sel, content, items: selectedItems(sel, content), page: this.indexOf(sel.key) };
  }

  // ------------------------------------------------------------ 拖动与变换

  startDrag(key: string, sel: Selection) {
    if (this.s.drag || this.locked) return;
    this.set({ sel, drag: { key, sel, delta: IDENTITY, float: null, committing: false } });
    const { blocks, objects, annots } = sel;
    this.kernel.call("lift", { page: this.indexOf(key), scale: this.deviceScale, blocks, objects, annots }).then(
      (float) => {
        const drag = this.s.drag;
        if (drag && drag.sel === sel && !drag.committing) this.set({ drag: { ...drag, float } });
        else if (drag && drag.sel === sel) drag.float = float;
      },
      () => {},
    );
  }

  moveDrag(delta: Mat) {
    const drag = this.s.drag;
    if (drag && !drag.committing) this.set({ drag: { ...drag, delta } });
  }

  endDrag() {
    const drag = this.s.drag;
    if (!drag || drag.committing) return;
    if (drag.delta.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-6)) return this.dropDrag();
    this.transformSelection(drag.delta);
  }

  dropDrag() {
    const drag = this.s.drag;
    if (!drag) return;
    const rev = this.s.revs[drag.key];
    const hideSig = hideSignature(this.s, drag.key);
    this.set({
      drag: null,
      ghosts: drag.float
        ? [
            ...this.s.ghosts,
            { id: ++this.serialNo, key: drag.key, fromRev: rev, untilRev: rev, hideSig, float: drag.float },
          ]
        : this.s.ghosts,
    });
  }

  transformSelection(delta: Mat) {
    const cur = this.selection();
    if (!cur) return this.dropDrag();
    const { sel, items } = cur;
    const expects = items.map((it) => expectOf(it, delta));
    this.set({ drag: { key: sel.key, sel, float: this.s.drag?.float ?? null, delta, committing: true } });
    void this.mutate(async () => {
      try {
        const doc = await this.kernel.call("transform", {
          page: this.indexOf(sel.key),
          delta,
          blocks: sel.blocks,
          objects: sel.objects,
          annots: sel.annots,
        });
        const drag = this.s.drag;
        await this.settle(
          doc,
          sel.key,
          (c) => reselect(sel.key, c, expects),
          { drag: null },
          drag?.float
            ? { key: sel.key, hideSig: hideSignature(this.s, sel.key), float: { ...drag.float, m: delta } }
            : undefined,
        );
      } finally {
        if (this.s.drag?.committing) this.set({ drag: null });
      }
    }).then(() => {
      const [x, y] = this.queuedNudge;
      this.queuedNudge = [0, 0];
      if (x || y) this.transformSelection(translate(x, y));
    });
  }

  nudge(dx: number, dy: number) {
    if (this.s.drag?.committing) this.queuedNudge = [this.queuedNudge[0] + dx, this.queuedNudge[1] + dy];
    else this.transformSelection(translate(dx, dy));
  }

  deleteSelection() {
    if (this.locked) return;
    void this.mutate(async () => {
      const cur = this.selection();
      if (!cur) return;
      const { sel, page } = cur;
      this.apply(
        await this.kernel.call("remove", { page, blocks: sel.blocks, objects: sel.objects, annots: sel.annots }),
      );
    });
  }

  /**
   * 对当前选择做一次改动，做完仍选中原来那些。
   * 属性框常在点别处失焦时才提交，轮到执行时选择已经换了：按提交那一刻的位置找回目标，也不动用户新选的东西。
   */
  private editSelection(run: (page: number, sel: Selection) => Promise<DocState | null>, expects?: Expect[]) {
    const before = this.selection();
    const picked = this.picked;
    const marks = before?.items.map((it) => expectOf(it, IDENTITY));
    void this.mutate(async () => {
      let cur = picked === this.picked ? this.selection() : null;
      if (!cur && before && marks) {
        const content = await this.ensureContent(before.sel.key);
        const sel = content && reselect(before.sel.key, content, marks);
        cur = sel && { sel, content, items: selectedItems(sel, content), page: this.indexOf(sel.key) };
      }
      if (!cur || cur.page < 0) return;
      const { sel, page, items } = cur;
      const keep = expects ?? items.map((it) => expectOf(it, IDENTITY));
      const doc = await run(page, sel);
      if (!doc) return;
      const other = picked === this.picked ? null : this.selection();
      const theirs = other?.items.map((it) => expectOf(it, IDENTITY));
      await this.settle(doc, sel.key, (c) =>
        picked === this.picked
          ? reselect(sel.key, c, keep)
          : other && theirs && other.sel.key === sel.key
            ? reselect(sel.key, c, theirs)
            : this.s.sel,
      );
    });
  }

  objectStyle(patch: { opacity?: number; fill?: RGB; stroke?: RGB; lineWidth?: number }) {
    this.editSelection((page, sel) => this.kernel.call("objectStyle", { page, objects: sel.objects, patch }));
  }
  objectOrder(to: "front" | "back") {
    this.editSelection((page, sel) => this.kernel.call("objectOrder", { page, objects: sel.objects, to }));
  }
  updateAnnot(patch: AnnotPatch) {
    this.editSelection(async (page, sel) => {
      let doc: DocState | null = null;
      const dirty = new Set<number>();
      for (const id of sel.annots) {
        doc = await this.kernel.call("annotUpdate", { page, id, patch });
        if (doc.dirty !== "all") for (const i of doc.dirty) dirty.add(i);
      }
      return doc && { ...doc, dirty: [...dirty] };
    });
  }

  // ------------------------------------------------------------ 图片

  async addImage(file: Blob, at?: { key: string; point: Point }) {
    const where = at ?? this.viewCenter();
    if (!where || !this.s.doc || this.locked) return;
    await this.commitText();
    await this.mutate(async () => {
      const page = this.indexOf(where.key);
      const info = this.page(where.key);
      if (!info) return;
      const img = await readImage(file);
      let w = img.width * 0.75;
      let h = img.height * 0.75;
      const k = Math.min(1, (info.w * 0.6) / w, (info.h * 0.6) / h);
      w *= k;
      h *= k;
      const rect: Rect = {
        x: Math.max(0, Math.min(info.w - w, where.point[0] - w / 2)),
        y: Math.max(0, Math.min(info.h - h, where.point[1] - h / 2)),
        w,
        h,
      };
      const doc = await this.kernel.call("addImage", { page, bytes: img.bytes, mime: img.mime, rect });
      await this.settle(doc, where.key, (c) => reselect(where.key, c, [{ kind: "object", image: true, rect }]), {
        tool: "edit",
      });
    });
  }

  async replaceImage(file: Blob) {
    const img = await readImage(file);
    const cur = this.selection();
    this.editSelection(
      (page, sel) =>
        this.kernel.call("replaceImage", { page, object: sel.objects[0], bytes: img.bytes, mime: img.mime }),
      cur?.items.map((it) => ({ ...expectOf(it, IDENTITY), byCenter: true })),
    );
  }

  extractImage() {
    void this.mutate(async () => {
      const cur = this.selection();
      if (!cur) return;
      const bitmap = await this.kernel.call("extractImage", { page: cur.page, object: cur.sel.objects[0] });
      download(await bitmapToPng(bitmap), "image.png", "image/png");
    });
  }

  // ------------------------------------------------------------ 批注与涂黑

  addAnnot(key: string, init: AnnotInit, draft?: Draft, select = false) {
    void this.mutate(async () => {
      const page = this.indexOf(key);
      if (page < 0) return;
      const doc = await this.kernel.call("annotAdd", { page, init });
      const ghost = draft && { key, hideSig: hideSignature(this.s, key), draft };
      if (select)
        await this.settle(
          doc,
          key,
          () => ({ key, blocks: [], objects: [], annots: [doc.id] }),
          { tool: defaultTool(this.s.tab) },
          ghost,
        );
      else {
        this.apply(doc, {}, ghost);
        if (init.type === "redact") void this.ensureContent(key);
      }
    });
  }

  flatten(page?: number) {
    void this.act("flatten", {
      pages: page === undefined ? undefined : [page],
      annots: true,
      forms: false,
      layers: false,
    });
  }

  async applyRedactions() {
    await this.commitText();
    await this.mutate(async () => {
      const doc = await this.kernel.call("redactApply", {});
      this.apply(doc, { redacts: {} });
      const r = doc.report;
      const parts = (
        [
          [r.glyphs, "个字符"],
          [r.images, "处图像"],
          [r.paths, "个图形"],
          [r.annots, "个批注"],
        ] as const
      )
        .filter(([n]) => n > 0)
        .map(([n, unit]) => `${n} ${unit}`);
      const done = parts.length ? `已删除 ${parts.join("、")}。` : "标记处没有可删除的内容，已涂黑。";
      if (r.partialPaths)
        this.toast(
          `${done}注意：另有 ${r.partialPaths} 个矢量图形只被部分盖住、无法裁切，仍完整保留在文件里。`,
          "warn",
          true,
        );
      else this.toast(done, "info", true);
      for (const p of doc.pages) void this.ensureContent(p.key);
    });
  }

  // ------------------------------------------------------------ 表单

  setWidget(key: string, id: string, value: string) {
    void this.mutate(async () => {
      const page = this.indexOf(key);
      if (page < 0) return;
      this.apply(await this.kernel.call("widgetSet", { page, id, value }));
    });
  }

  addWidget(key: string, type: Args<"widgetAdd">["type"], rect: Rect) {
    const radio = type === "radio";
    void this.mutate(async () => {
      const page = this.indexOf(key);
      if (page < 0) return;
      const options = type === "choice" || type === "list" ? ["选项 1", "选项 2", "选项 3"] : undefined;
      const doc = await this.kernel.call("widgetAdd", {
        page,
        type,
        rect,
        options,
        multiline: type === "text" && rect.h > 30,
        name: radio ? this.radioGroup : undefined,
        barcode: type === "barcode" ? this.s.styles["field-barcode"].barcode : undefined,
      });
      // 单选框通常成组地放，工具保持不动
      await this.settle(doc, key, () => null, radio ? {} : { tool: defaultTool(this.s.tab) });
    });
  }

  widgetPhoto(key: string, id: string) {
    void pickFile("image/png,image/jpeg").then(async (file) => {
      if (!file) return;
      const img = await readImage(file);
      await this.act("widgetPhoto", () => ({ page: this.indexOf(key), id, bytes: img.bytes, mime: img.mime }));
    });
  }

  updateWidget(key: string, id: string, patch: Args<"widgetUpdate">["patch"]) {
    void this.act("widgetUpdate", () => ({ page: this.indexOf(key), id, patch }));
  }

  // ------------------------------------------------------------ 就地输入、逐点路径、图章、橡皮擦

  openInline(inline: Omit<Inline, "nonce">) {
    this.commitInline();
    this.set({ inline: { ...inline, original: inline.text, nonce: ++this.serialNo }, sel: null });
  }
  setInlineText(text: string) {
    if (this.s.inline) this.set({ inline: { ...this.s.inline, text } });
  }
  cancelInline() {
    this.set({ inline: null });
  }

  /** 把就地输入的内容落成批注；空内容什么都不做 */
  commitInline() {
    const it = this.s.inline;
    if (!it) return;
    this.set({ inline: null });
    const text = it.text;
    const { key, rect, rects, strokes, id } = it;
    if (it.kind === "freetext" || it.kind === "callout") {
      if (id) {
        void this.act("annotUpdate", () => ({ page: this.indexOf(key), id, patch: { contents: text } }));
        return;
      }
      if (!text.trim()) return;
      const style = this.s.styles[it.kind];
      this.addAnnot(key, {
        type: it.kind,
        rect,
        strokes,
        contents: text,
        color: style.border,
        fill: style.fill,
        width: style.border ? style.width : 0,
        opacity: style.opacity,
        look: { size: style.size ?? 12, color: style.color },
      });
      return;
    }
    if (!text) return;
    const { caret, replace } = this.s.styles;
    if (it.kind === "caret" || !rects?.length) {
      this.addAnnot(key, {
        type: "caret",
        rect,
        rects: [rect],
        contents: text,
        color: caret.color,
        opacity: caret.opacity,
      });
    } else {
      this.addAnnot(
        key,
        { type: "replace", rects, contents: text, color: replace.color, opacity: replace.opacity },
        { type: "strikeout", style: replace, rects },
      );
    }
  }

  strike(key: string, rects: Rect[]) {
    this.cancelInline();
    const style = this.s.styles.strikeout;
    this.addAnnot(
      key,
      { type: "strikeout", rects, color: style.color, opacity: style.opacity },
      { type: "strikeout", style, rects },
    );
  }

  addPathPoint(key: string, point: Point) {
    const path = this.s.path;
    if (path && path.key === key && path.tool === this.s.tool)
      this.set({ path: { ...path, points: [...path.points, point], hover: null } });
    else this.set({ path: { key, tool: this.s.tool, points: [point], hover: null }, sel: null });
  }
  hoverPath(point: Point) {
    if (this.s.path) this.set({ path: { ...this.s.path, hover: point } });
  }
  popPath() {
    const path = this.s.path;
    if (path) this.set({ path: path.points.length > 1 ? { ...path, points: path.points.slice(0, -1) } : null });
  }

  finishPath() {
    const path = this.s.path;
    if (!path) return;
    this.set({ path: null });
    const open = path.tool === "polyline" || path.tool === "perimeter";
    if (path.points.length < (open ? 2 : 3)) return;
    const type = path.tool as "polygon" | "polyline" | "cloud" | "perimeter" | "area";
    const style = this.s.styles[type];
    const scale = type === "perimeter" || type === "area" ? scaleOf(style) : undefined;
    const strokes = [path.points];
    this.addAnnot(
      path.key,
      { type, strokes, color: style.color, fill: style.fill, width: style.width, opacity: style.opacity, scale },
      { type, style, strokes },
    );
  }

  erase(key: string, path: Point[], radius: number) {
    void this.act("annotErase", () => ({ page: this.indexOf(key), path, radius }));
  }

  /** 图章对话框选定样式后调用 */
  setStamp(
    spec: StampSpec | { text: string; date?: string; color?: RGB } | { image: { bytes: Uint8Array; mime: string } },
  ) {
    void (async () => {
      let stamp: StampSpec;
      if ("image" in spec) {
        const bitmap = await createImageBitmap(
          new Blob([spec.image.bytes as Uint8Array<ArrayBuffer>], { type: spec.image.mime }),
        );
        stamp = { image: spec.image, width: bitmap.width, height: bitmap.height };
        bitmap.close();
      } else stamp = { text: spec.text, date: spec.date, color: spec.color ?? [0.7, 0.12, 0.1] };
      this.setTool("stamp");
      this.set({ stamp, dialog: null });
    })().catch((e) => this.toast(message(e), "error"));
  }

  // ------------------------------------------------------------ 链接、截图、复制

  followLink(target: LinkTarget) {
    if ("page" in target) this.goToPage(target.page);
    else if (/^(https?:|mailto:)/i.test(target.uri)) this.set({ dialog: { type: "openUrl", url: target.uri } });
    else this.toast(`不打开这种链接：${target.uri}`, "warn");
  }

  async copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      this.toast("已复制");
    } catch (e) {
      this.toast(message(e), "error");
    }
  }

  async snapshot(key: string, clip: Rect) {
    const bitmap = await this.ask("render", { page: this.indexOf(key), scale: Math.max(2, this.deviceScale), clip });
    if (!bitmap) return;
    const png = await bitmapToPng(bitmap);
    const save = { label: "另存", run: () => download(png, "snapshot.png", "image/png") };
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }) }),
      ]);
      this.toast("截图已复制", "info", false, save);
    } catch {
      this.toast("浏览器没让写剪贴板", "warn", false, save);
    }
  }

  async cropPages(rect: Rect | null, all: boolean) {
    const crop = this.s.crop;
    const pages = all
      ? (this.s.doc?.pages.map((p) => p.index) ?? [])
      : [crop ? this.indexOf(crop.key) : this.s.current];
    this.set({ crop: null });
    await this.act("pageCrop", { pages, rect });
  }

  /** 从批注列表点过来：定位、选中 */
  async selectAnnot(page: number, id: string) {
    await this.commitText();
    const key = this.s.doc?.pages[page]?.key;
    if (!key) return;
    const content = await this.ensureContent(key);
    const annot = content?.annots.find((a) => a.id === id);
    this.goToPage(page, annot?.rect);
    if (isFieldTool(this.s.tool) || !["select", "pick", "edit"].includes(this.s.tool)) this.setTool("select");
    this.select({ key, blocks: [], objects: [], annots: [id] });
  }

  // ------------------------------------------------------------ 页面

  /** 页面操作的目标：缩略图里选中的页，没有就是当前页 */
  targetPages(): number[] {
    const picked = this.s.pageSel
      .map((k) => this.indexOf(k))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b);
    return picked.length ? picked : this.s.doc ? [this.s.current] : [];
  }

  private pageOp(run: (targets: number[]) => Promise<DocState | null>, after?: (doc: DocState) => Partial<State>) {
    return this.commitText().then(() =>
      this.mutate(async () => {
        const doc = await run(this.targetPages());
        if (doc) this.apply(doc, { drag: null, ...after?.(doc) });
      }),
    );
  }

  rotatePages(by: 90 | -90) {
    return this.pageOp((pages) => this.kernel.call("pageRotate", { pages, by }));
  }

  deletePages() {
    return this.pageOp(
      async (pages) => {
        if (pages.length >= (this.s.doc?.pages.length ?? 0)) {
          this.toast("至少要保留一页", "warn");
          return null;
        }
        return this.kernel.call("pageDelete", { pages });
      },
      () => ({ pageSel: [] }),
    );
  }

  insertPage() {
    let at = 0;
    return this.pageOp(
      (pages) => {
        const ref = this.s.doc!.pages[pages.at(-1) ?? 0];
        at = (pages.at(-1) ?? -1) + 1;
        return this.kernel.call("pageInsert", { at, w: ref?.w, h: ref?.h });
      },
      (doc) => ({
        current: at,
        pageSel: doc.pages[at] ? [doc.pages[at].key] : [],
        scrollTo: { page: at, nonce: ++this.serialNo },
      }),
    );
  }

  duplicatePages() {
    return this.pageOp(async (pages) => {
      let doc: DocState | null = null;
      // 从后往前复制，前面的下标不受影响
      for (const page of [...pages].reverse()) doc = await this.kernel.call("pageDuplicate", { page });
      return doc && { ...doc, dirty: "all" };
    });
  }

  /** before：原序列里的插入点 0..n */
  movePages(pages: number[], before: number) {
    const to = before - pages.filter((i) => i < before).length;
    if (pages.every((p, i) => p === to + i)) return;
    void this.pageOp(() => this.kernel.call("pageMove", { pages, to }));
  }

  async mergePdf(bytes: Uint8Array, name: string, password?: string, at?: number) {
    this.set({ dialog: null });
    const index = at ?? this.s.doc?.pages.length ?? 0;
    await this.pageOp(
      async () => {
        try {
          return await this.kernel.call("pageMerge", { bytes, at: index, password });
        } catch (e) {
          if (!message(e).includes(PASSWORD_REQUIRED)) throw e;
          this.set({ dialog: { type: "password", bytes, name, wrong: password !== undefined, merge: index } });
          return null;
        }
      },
      () => ({ current: index, scrollTo: { page: index, nonce: ++this.serialNo } }),
    );
    void this.scanRedacts(this.serialDoc);
  }

  async extractPages() {
    await this.commitText();
    await this.mutate(async () => {
      const pages = this.targetPages();
      const bytes = await this.kernel.call("pageExtract", { pages });
      const base = (this.s.fileName || "document").replace(/\.pdf$/i, "");
      download(bytes, `${base}-p${pages.map((p) => p + 1).join("_")}.pdf`);
    });
  }

  closeDialog() {
    this.set({ dialog: null });
  }

  goToPage(page: number, rect?: Rect) {
    this.set({ current: page, scrollTo: { page, rect, nonce: ++this.serialNo } });
  }

  // ------------------------------------------------------------ 查找替换

  openFind() {
    this.set({ find: this.s.find ?? { query: "", replacement: "", matchCase: false, hits: null, index: 0 } });
  }
  closeFind() {
    this.set({ find: null });
  }

  setFind(patch: { query?: string; replacement?: string; matchCase?: boolean }) {
    const find = this.s.find;
    if (!find) return;
    this.set({ find: { ...find, ...patch, ...(patch.replacement === undefined ? { hits: null, index: 0 } : {}) } });
    if (patch.replacement === undefined) this.scheduleFind(180);
  }

  private scheduleFind(delay: number) {
    clearTimeout(this.findTimer);
    this.findTimer = window.setTimeout(() => void this.runFind(), delay);
  }

  private async runFind() {
    const find = this.s.find;
    if (!find?.query) return;
    await this.commitText();
    await this.mutate(async () => {
      const hits = await this.kernel.call("find", { query: find.query, matchCase: find.matchCase });
      const now = this.s.find;
      if (!now || now.query !== find.query || now.matchCase !== find.matchCase) return;
      const first = now.hits === null;
      const index = Math.max(0, Math.min(now.index, hits.length - 1));
      this.set({ find: { ...now, hits, index } });
      if (first && hits[index]) this.goToHit(index);
    });
  }

  goToHit(index: number) {
    const find = this.s.find;
    if (!find?.hits?.length) return;
    const i = (index + find.hits.length) % find.hits.length;
    const hit = find.hits[i];
    this.set({ find: { ...find, index: i } });
    this.goToPage(hit.page, hit.rects[0]);
  }

  replace(all: boolean) {
    void this.mutate(async () => {
      const find = this.s.find;
      if (!find?.hits?.length || this.locked || (!all && find.hits[find.index].block < 0)) return;
      const hits = (all ? find.hits : [find.hits[find.index]]).map(({ page, block, start, end }) => ({
        page,
        block,
        start,
        end,
      }));
      const doc = await this.kernel.call("replace", { hits, text: find.replacement });
      this.apply(doc);
      if (all) this.toast(`已替换 ${doc.replaced} 处`);
    });
  }

  // ------------------------------------------------------------ 字体

  async loadFonts() {
    try {
      const fonts = await this.kernel.call("fonts", {});
      const textStyle = this.s.textStyle.font
        ? this.s.textStyle
        : { ...this.s.textStyle, font: (fonts.find((f) => f.cjk && f.kind === "library") ?? fonts[0])?.id ?? "" };
      this.set({ fonts, textStyle });
    } catch (e) {
      this.toast(message(e), "error");
    }
  }

  async addLocalFont(data: LocalFontData): Promise<string | null> {
    try {
      const bytes = new Uint8Array(await (await data.blob()).arrayBuffer());
      const font = await this.kernel.call("addLocalFont", {
        label: data.fullName,
        postscript: data.postscriptName,
        bytes,
      });
      await this.loadFonts();
      return font.id;
    } catch (e) {
      this.toast(message(e), "error");
      return null;
    }
  }

  // ------------------------------------------------------------ 文本会话

  private begin(key: string, model: SessionModel, at?: Point) {
    const sid = model.sid;
    this.queue = new TextQueue(
      {
        kernel: this.kernel,
        scale: () => this.deviceScale,
        onModel: (m, job, more) => this.onModel(sid, m, job, more),
        onError: (e) => this.toast(message(e), "error"),
      },
      sid,
    );
    let caret = model.text.length;
    let affinity: Affinity = "up";
    if (at) {
      const [x, y] = toLocal(model, at);
      ({ index: caret, affinity } = hitText(model, x, y));
    }
    this.set({
      sel: null,
      session: {
        key,
        block: model.block,
        model,
        text: model.text,
        anchor: caret,
        focus: caret,
        affinity,
        composeStart: null,
        pending: null,
        offset: [0, 0],
        opened: ++this.serialNo,
      },
    });
  }

  /** 打开 point 处的文本块；会话中点到另一块时先提交，所以用位置而不是 id 找 */
  async openTextAt(key: string, point: Point) {
    if (this.locked) return;
    await this.commitText();
    await this.mutate(async () => {
      const content = await this.ensureContent(key);
      if (!content) return;
      const item = hitTest({ ...content, annots: [], objects: [] }, point, 4);
      if (item?.kind !== "block") return;
      if (!item.block.editable) return this.select(selectionOf(key, item));
      const model = await this.kernel.call("textOpen", {
        page: this.indexOf(key),
        block: item.block.id,
        scale: this.deviceScale,
      });
      this.begin(key, model, point);
      // 文档内嵌字体随页面解析才出现在列表里
      void this.loadFonts();
    });
  }

  async createText(key: string, point: Point, width?: number) {
    await this.commitText();
    await this.mutate(async () => {
      const { font, size, color, bold, italic } = this.s.textStyle;
      const model = await this.kernel.call("textCreate", {
        page: this.indexOf(key),
        x: point[0],
        y: point[1],
        width,
        scale: this.deviceScale,
        style: { ...(font ? { font } : {}), size, color, bold, italic },
      });
      this.begin(key, model);
    });
    this.set({ tool: defaultTool(this.s.tab) });
  }

  private patchSession(patch: Partial<NonNullable<State["session"]>>) {
    const session = this.s.session;
    if (session) this.set({ session: { ...session, ...patch } });
  }

  private onModel(sid: number, model: SessionModel, job: TextJob, more: boolean) {
    const s = this.s.session;
    if (!s || s.model.sid !== sid) return;
    if (job.t === "undo" || job.t === "redo") {
      const text = this.queue!.rebase(s.model.text, model.text);
      const change = diffText(s.model.text, model.text);
      const caret = change && !more ? change.start + change.insert.length : Math.min(s.focus, text.length);
      this.patchSession({ model, text, anchor: caret, focus: caret });
    } else if (!more && s.composeStart === null && model.text !== s.text) {
      this.patchSession({
        model,
        text: model.text,
        anchor: Math.min(s.anchor, model.text.length),
        focus: Math.min(s.focus, model.text.length),
      });
    } else this.patchSession({ model });
  }

  /** textarea 的 input 事件：本地文本先行，引擎异步跟上 */
  textInput(next: string, anchor: number, focus: number, prev?: [number, number], group?: number) {
    const s = this.s.session;
    if (!s || this.committing) return;
    const edit = diffText(s.text, next, Math.max(anchor, focus), prev);
    if (!edit) return this.patchSession({ anchor, focus });
    const style = s.pending ?? undefined;
    this.patchSession({ text: applyEdit(s.text, edit), anchor, focus, affinity: "down" });
    this.queue?.push({ t: "edit", ...edit, style, group });
  }

  textSelect(anchor: number, focus: number, affinity?: Affinity) {
    const s = this.s.session;
    if (!s) return;
    const aff = affinity ?? s.affinity;
    if (s.anchor === anchor && s.focus === focus && s.affinity === aff) return;
    this.patchSession({
      anchor,
      focus,
      affinity: aff,
      pending: s.focus === focus && s.anchor === anchor ? s.pending : null,
    });
  }

  textCompose(start: number | null) {
    this.patchSession({ composeStart: start });
  }

  textStyle(patch: Partial<StyleInfo>) {
    const s = this.s.session;
    if (!s) return;
    const start = Math.min(s.anchor, s.focus);
    const end = Math.max(s.anchor, s.focus);
    if (start === end) this.patchSession({ pending: { ...s.pending, ...patch } });
    else this.queue?.push({ t: "style", start, end, patch });
  }

  textPara(patch: ParaPatch, done?: () => void) {
    this.queue?.push({ t: "para", patch, done });
  }

  textOffset(offset: Point) {
    this.patchSession({ offset });
  }

  moveTextFrame(dx: number, dy: number, width?: number) {
    const s = this.s.session;
    if (!s) return;
    const { frame } = s.model;
    const patch: ParaPatch = { frame: { x: frame.x + dx, y: frame.y + dy, angle: frame.angle } };
    if (width !== undefined) Object.assign(patch, { width, wrap: true });
    this.textPara(patch, () => this.textOffset([0, 0]));
  }

  /** 缩放后让预览位图按新比例重画 */
  refreshPreview() {
    this.textPara({});
  }

  commitText(): Promise<unknown> {
    if (this.committing) return this.committing;
    if (!this.s.session) return Promise.resolve();
    const run = this.mutate(async () => {
      await this.queue!.drain();
      const s = this.s.session;
      if (!s) return;
      const sid = s.model.sid;
      if (s.block === null && !s.model.text.trim()) {
        await this.kernel.call("textCancel", { sid });
        this.set({ session: null });
        return;
      }
      const hideSig = hideSignature(this.s, s.key);
      const preview = s.model.preview;
      try {
        const doc = await this.kernel.call("textCommit", { sid });
        this.apply(doc, { session: null }, preview ? { key: s.key, hideSig, float: preview } : undefined);
      } catch (e) {
        this.set({ session: null });
        throw e;
      }
    });
    this.committing = run.finally(() => {
      this.committing = null;
      this.queue = null;
    });
    return this.committing;
  }

  private async cancelText() {
    const s = this.s.session;
    if (!s) return;
    this.set({ session: null });
    await this.kernel.call("textCancel", { sid: s.model.sid }).catch(() => {});
  }

  deleteTextBlock() {
    const s = this.s.session;
    if (!s) return;
    this.queue?.push({ t: "edit", start: 0, end: s.text.length, insert: "" });
    this.patchSession({ text: "", anchor: 0, focus: 0 });
    void this.commitText();
  }

  // ------------------------------------------------------------ 底图回报

  onDrawn(key: string, rev: number, hide: string) {
    const ghosts = this.s.ghosts.filter(
      (g) => !(g.key === key && rev >= g.untilRev && (hide !== g.hideSig || rev > g.fromRev)),
    );
    this.set({
      drawn: { ...this.s.drawn, [key]: { rev, hide } },
      ghosts: ghosts.length === this.s.ghosts.length ? this.s.ghosts : ghosts,
    });
  }

  forgetPage(key: string) {
    if (!this.s.drawn[key] && !this.s.ghosts.some((g) => g.key === key)) return;
    const drawn = { ...this.s.drawn };
    delete drawn[key];
    this.set({ drawn, ghosts: this.s.ghosts.filter((g) => g.key !== key) });
  }
}

const READ_ONLY_TOOLS: ReadonlySet<Tool> = new Set(["select", "hand", "preview", "snapshot"]);

export interface Hidden {
  blocks: number[];
  objects: number[];
  annots: string[];
}

/** 这一页的底图此刻要抠掉什么（正在编辑的块、正在拖动的对象） */
export function hideSignature(s: State, key: string): string {
  const blocks: number[] = [];
  const objects: number[] = [];
  const annots: string[] = [];
  if (s.session?.key === key && s.session.block !== null) blocks.push(s.session.block);
  if (s.drag?.key === key) {
    blocks.push(...s.drag.sel.blocks);
    objects.push(...s.drag.sel.objects);
    annots.push(...s.drag.sel.annots);
  }
  return blocks.length + objects.length + annots.length ? JSON.stringify({ blocks, objects, annots }) : "";
}

export const EditorContext = createContext<Editor | null>(null);
export const useEditor = () => useContext(EditorContext)!;

export function useEditorState<R>(selector: (s: State) => R): R {
  return useStore(useEditor().store, selector);
}
