// 引擎所在的 Worker：装配资源、按顺序执行主线程发来的操作。
import type * as HarfBuzz from "harfbuzzjs";
import { HARFBUZZ_WASM_URL } from "../font-subset";
import { HARFBUZZ_SHAPER_URL } from "./assets";
import { type FontSource, loadFontSource } from "./fonts";
import type { AssetProgress, Bitmap, Request, Response } from "./protocol";

/** @embedpdf/pdfium 自己也这样引用它，打包器只会产出一份（文件名带内容哈希，升级不用管版本号） */
const PDFIUM_WASM_URL = new URL("@embedpdf/pdfium/pdfium.wasm", import.meta.url).href;

/** 打包后 Worker 的 location 可能是 blob: 或 _next/ 下的路径，统一用 origin 拼绝对地址 */
const absolute = (path: string) => new URL(path, self.location.origin).href;

const report = (asset: AssetProgress) => self.postMessage({ asset });

async function bytes(path: string) {
  const r = await open(path);
  return r.arrayBuffer();
}

async function open(path: string) {
  const r = await fetch(absolute(path));
  if (!r.ok)
    throw new Error(
      r.status === 404
        ? `编辑器资源未就绪：${path}（部署时未执行 pnpm assets）`
        : `资源加载失败：${path}（HTTP ${r.status}）`,
    );
  return r;
}

/** 中文字体有 7~11MB，边下边报进度 */
async function font(source: FontSource, name: string) {
  // 连接慢时首块要等很久，从发起请求就算起
  report({ name, loaded: 0, total: 0, done: false });
  const r = await open(source.url(name)).catch((e) => {
    report({ name, loaded: 0, total: 0, done: true });
    throw e;
  });
  // 经过压缩传输时 Content-Length 是压缩后的大小，和读到的字节对不上，当作不知道
  const total = r.headers.get("content-encoding") ? 0 : Number(r.headers.get("content-length") ?? 0);
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  const reader = r.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    report({ name, loaded, total, done: false });
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  report({ name, loaded, total: loaded, done: true });
  return out;
}

const ready = (async () => {
  const [{ Engine }, harfbuzz, wasm, subset, source] = await Promise.all([
    import("./engine/kernel"),
    import(/* webpackIgnore: true */ absolute(HARFBUZZ_SHAPER_URL)) as Promise<typeof HarfBuzz>,
    bytes(PDFIUM_WASM_URL),
    bytes(HARFBUZZ_WASM_URL),
    loadFontSource(),
  ]);
  return Engine.create({
    wasm,
    harfbuzz,
    subsetWasm: await WebAssembly.compile(subset),
    families: source.families,
    fallback: source.fallback,
    font: (n) => font(source, n),
    encodeJpeg: async (b, quality) => {
      const c = new OffscreenCanvas(b.width, b.height);
      const g = c.getContext("2d")!;
      g.putImageData(new ImageData(b.data, b.width, b.height), 0, 0);
      return new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality })).arrayBuffer());
    },
    fontSync: (n) => {
      // PDFium 的字体回调是同步的；Worker 里允许同步 XHR，且只有遇到未嵌入中文字体的文档才会触发
      report({ name: n, loaded: 0, total: 0, done: false });
      const x = new XMLHttpRequest();
      x.open("GET", absolute(source.url(n)), false);
      x.responseType = "arraybuffer";
      x.send();
      const loaded = x.status === 200 ? (x.response as ArrayBuffer).byteLength : 0;
      report({ name: n, loaded, total: loaded, done: true });
      if (!loaded) throw new Error(`字体加载失败：${n}`);
      return new Uint8Array(x.response as ArrayBuffer);
    },
  });
})();

let queue: Promise<unknown> = Promise.resolve();

self.onmessage = (e: MessageEvent<Request>) => {
  const { id, op, args } = e.data;
  // 严格按到达顺序执行：编辑操作之间有先后依赖
  queue = queue.then(async () => {
    const t = performance.now();
    let res: Response;
    const transfer: Transferable[] = [];
    try {
      const result = await (await ready).run(op, args as never);
      for (const b of bitmaps(result)) transfer.push(b.data.buffer);
      if (result instanceof Uint8Array) transfer.push(result.buffer as ArrayBuffer);
      res = { id, ok: true, result, ms: performance.now() - t };
    } catch (err) {
      console.error(`[pdf-editor] ${op}`, err);
      res = { id, ok: false, error: err instanceof Error ? err.message : String(err), ms: performance.now() - t };
    }
    self.postMessage(res, { transfer });
  });
};

function bitmaps(r: unknown): Bitmap[] {
  if (!r || typeof r !== "object") return [];
  const o = r as { data?: unknown; bitmap?: Bitmap; preview?: { bitmap: Bitmap } | null };
  if (o.data instanceof Uint8ClampedArray) return [r as Bitmap];
  if (o.bitmap) return [o.bitmap];
  return o.preview ? [o.preview.bitmap] : [];
}
