import { type WrappedPdfiumModule, init } from "@embedpdf/pdfium";
import type { Bitmap, Rect } from "../protocol";

/** 文档没嵌入中文字体时，用来顶替黑体、宋体的两个文件。必须是单个静态字体：可变字体会按默认字重画得过细 */
export interface FallbackFonts {
  sans: string;
  serif: string;
}
export const FALLBACK_FONTS: FallbackFonts = { sans: "NotoSansSC-400.ttf", serif: "NotoSerifSC-400.ttf" };

export interface PdfiumDeps {
  wasm: ArrayBuffer | Uint8Array;
  /** 同步读取编辑器字体目录下的文件（PDFium 的字体回调是同步的） */
  fontSync(name: string): Uint8Array;
  fallback?: FallbackFonts;
}

const CJK_CHARSETS = new Set([128, 129, 134, 136]);

/** 只负责「把字节画出来」。文档编辑不经过 PDFium，所以它的状态可以随时丢弃重开。 */
export class Renderer {
  private P: WrappedPdfiumModule;
  private fonts = new Map<number, { bytes: Uint8Array; tables: Map<number, [number, number]> }>();

  private constructor(P: WrappedPdfiumModule) {
    this.P = P;
  }

  static async create(deps: PdfiumDeps): Promise<Renderer> {
    const bytes = deps.wasm instanceof Uint8Array ? deps.wasm.slice().buffer : deps.wasm;
    const P = await init({ wasmBinary: bytes as ArrayBuffer });
    const r = new Renderer(P);
    P.PDFiumExt_Init();
    r.installFonts(deps);
    return r;
  }

  /** 文档没有嵌入中文字体时，用思源或系统字体顶上；拉丁文字 PDFium 自带替代字体。 */
  private installFonts(deps: PdfiumDeps) {
    const { pdfium: M } = this.P;
    const { sans, serif } = deps.fallback ?? FALLBACK_FONTS;
    const FILES = ["", sans, serif];
    const load = (h: number) => {
      let f = this.fonts.get(h);
      if (!f) {
        const b = deps.fontSync(FILES[h]);
        const v = new DataView(b.buffer, b.byteOffset, b.length);
        const tables = new Map<number, [number, number]>();
        for (let i = 0; i < v.getUint16(4); i++)
          tables.set(v.getUint32(12 + i * 16), [v.getUint32(20 + i * 16), v.getUint32(24 + i * 16)]);
        f = { bytes: b, tables };
        this.fonts.set(h, f);
      }
      return f;
    };
    const fn = (f: (...a: number[]) => number | void, sig: string) => M.addFunction(f as never, sig);
    const table = [
      fn(() => {}, "vi"),
      fn(() => {}, "vii"),
      fn((_t, _w, _i, charset, pitch, face) => {
        const name = M.UTF8ToString(face);
        const cjk =
          CJK_CHARSETS.has(charset) ||
          /song|hei|kai|fang|ming|gothic|mincho|sim|noto.*(cjk|sc|tc)|yahei|pingfang/i.test(name);
        if (!cjk) return 0;
        return /song|sun|ming|mincho|serif|kai|fang/i.test(name) || (pitch & 0x10) !== 0 ? 2 : 1;
      }, "iiiiiiii"),
      fn(() => 0, "iii"),
      fn((_t, h, tag, buf, size) => {
        try {
          const f = load(h);
          let off = 0;
          let len = f.bytes.length;
          if (tag) {
            const t = f.tables.get(tag >>> 0);
            if (!t) return 0;
            [off, len] = t;
          }
          if (buf && size >= len) M.HEAPU8.set(f.bytes.subarray(off, off + len), buf);
          return len;
        } catch {
          return 0;
        }
      }, "iiiiii"),
      fn(() => 0, "iiiii"),
      fn(() => 134, "iii"),
      fn(() => {}, "vii"),
    ];
    const info = M.wasmExports.malloc(4 + table.length * 4);
    M.setValue(info, 1, "i32");
    table.forEach((f, i) => M.setValue(info + 4 + i * 4, f, "i32"));
    this.P.FPDF_SetSystemFontInfo(info);
  }

  /** 源文件的加密状态；没有加密返回 null */
  security(bytes: Uint8Array, password = ""): { owner: boolean; modify: boolean } | null {
    const { P } = this;
    const d = new RenderDoc(P, [bytes], password);
    try {
      if (!P.EPDF_IsEncrypted(d.handle)) return null;
      const owner = P.EPDF_IsOwnerUnlocked(d.handle);
      return { owner, modify: owner || (P.FPDF_GetDocUserPermissions(d.handle) & 8) !== 0 };
    } finally {
      d.close();
    }
  }

  /** chunks 是首尾相接的字节段，按需读取，不会整份拷进 WASM 堆。 */
  open(chunks: Uint8Array[], password = ""): RenderDoc {
    return new RenderDoc(this.P, chunks, password);
  }
}

export class RenderDoc {
  private P: WrappedPdfiumModule;
  private doc: number;
  private form = 0;
  private formInfo = 0;
  private access: number;
  private cb: number;
  private pages = new Map<number, number>();
  closed = false;

  constructor(P: WrappedPdfiumModule, chunks: Uint8Array[], password: string) {
    this.P = P;
    const M = P.pdfium;
    const starts: number[] = [];
    let total = 0;
    for (const c of chunks) {
      starts.push(total);
      total += c.length;
    }
    this.cb = M.addFunction(
      ((_p: number, pos: number, buf: number, size: number) => {
        pos >>>= 0;
        let lo = 0;
        let hi = chunks.length - 1;
        while (lo < hi) {
          const m = (lo + hi + 1) >> 1;
          if (starts[m] <= pos) lo = m;
          else hi = m - 1;
        }
        let done = 0;
        for (let i = lo; i < chunks.length && done < size; i++) {
          const from = pos + done - starts[i];
          const n = Math.min(chunks[i].length - from, size - done);
          M.HEAPU8.set(chunks[i].subarray(from, from + n), buf + done);
          done += n;
        }
        return done === size ? 1 : 0;
      }) as never,
      "iiiii",
    );
    this.access = M.wasmExports.malloc(12);
    M.setValue(this.access, total, "i32");
    M.setValue(this.access + 4, this.cb, "i32");
    M.setValue(this.access + 8, 0, "i32");
    this.doc = P.FPDF_LoadCustomDocument(this.access, password);
    if (!this.doc) {
      const err = P.FPDF_GetLastError();
      this.release();
      throw new Error(err === 4 ? "PASSWORD_REQUIRED" : `渲染器无法打开文档（代码 ${err}）`);
    }
    if (P.FPDF_GetFormType(this.doc) > 0) {
      this.formInfo = P.PDFiumExt_OpenFormFillInfo();
      this.form = P.PDFiumExt_InitFormFillEnvironment(this.doc, this.formInfo);
      if (this.form) P.FPDF_RemoveFormFieldHighlight(this.form);
    }
  }

  get handle() {
    return this.doc;
  }
  get pageCount() {
    return this.P.FPDF_GetPageCount(this.doc);
  }

  private page(i: number): number {
    let p = this.pages.get(i);
    if (p) {
      this.pages.delete(i);
      this.pages.set(i, p);
      return p;
    }
    p = this.P.FPDF_LoadPage(this.doc, i);
    if (!p) throw new Error(`渲染器无法加载第 ${i + 1} 页`);
    if (this.form) this.P.FORM_OnAfterLoadPage(p, this.form);
    this.pages.set(i, p);
    if (this.pages.size > 6) this.closePage(this.pages.keys().next().value!);
    return p;
  }
  private closePage(i: number) {
    const p = this.pages.get(i);
    if (!p) return;
    this.pages.delete(i);
    if (this.form) this.P.FORM_OnBeforeClosePage(p, this.form);
    this.P.FPDF_ClosePage(p);
  }

  /** clip 为视图坐标（pt）；输出 RGBA。transparent 时背景透明，用作叠加层。 */
  render(index: number, scale: number, clip?: Rect, opts: { transparent?: boolean; annots?: boolean } = {}): Bitmap {
    const { P } = this;
    const M = P.pdfium;
    const page = this.page(index);
    const pw = P.FPDF_GetPageWidthF(page);
    const ph = P.FPDF_GetPageHeightF(page);
    const c = clip ?? { x: 0, y: 0, w: pw, h: ph };
    const x = Math.floor(c.x * scale + 1e-3);
    const y = Math.floor(c.y * scale + 1e-3);
    const w = Math.max(1, Math.ceil((c.x + c.w) * scale - 1e-3) - x);
    const h = Math.max(1, Math.ceil((c.y + c.h) * scale - 1e-3) - y);
    if (w * h > 120e6) throw new Error("渲染区域过大");
    const size = w * h * 4;
    const buf = M.wasmExports.malloc(size);
    if (!buf) throw new Error("渲染内存不足");
    try {
      const bmp = P.FPDFBitmap_CreateEx(w, h, 4, buf, w * 4);
      P.FPDFBitmap_FillRect(bmp, 0, 0, w, h, opts.transparent ? 0 : 0xffffffff);
      const flags = 0x10 | (opts.annots === false ? 0 : 1);
      const W = Math.round(pw * scale);
      const H = Math.round(ph * scale);
      P.FPDF_RenderPageBitmap(bmp, page, -x, -y, W, H, 0, flags);
      if (this.form && opts.annots !== false) P.FPDF_FFLDraw(this.form, bmp, page, -x, -y, W, H, 0, flags);
      const data = new Uint8ClampedArray(M.HEAPU8.buffer as ArrayBuffer, buf, size).slice();
      P.FPDFBitmap_Destroy(bmp);
      return { width: w, height: h, data };
    } finally {
      M.wasmExports.free(buf);
    }
  }

  close() {
    if (this.closed) return;
    for (const i of [...this.pages.keys()]) this.closePage(i);
    if (this.form) this.P.PDFiumExt_ExitFormFillEnvironment(this.form);
    if (this.formInfo) this.P.PDFiumExt_CloseFormFillInfo(this.formInfo);
    this.P.FPDF_CloseDocument(this.doc);
    this.release();
  }
  private release() {
    this.closed = true;
    this.P.pdfium.wasmExports.free(this.access);
    this.P.pdfium.removeFunction(this.cb);
  }
}
