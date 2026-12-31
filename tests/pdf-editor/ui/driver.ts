// 界面实测的驱动：本机 Chrome、真实鼠标键盘，连一个已经在运行的站点。
//   PDF_EDITOR_URL=http://localhost:3000/tool/pdf-editor pnpm test:pdf-editor:ui
// 页面里另有一段记录脚本，记下出现过哪些控件、哪些被真的操作过，最后由 coverage.ts 汇总出漏网的。
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test as nodeTest } from "node:test";
import zlib from "node:zlib";
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Download,
  type Locator,
  type Page,
  chromium,
} from "playwright-core";
import type { Editor } from "../../../src/components/tool/pdf-editor/editor";
import type { Tab } from "../../../src/components/tool/pdf-editor/tools";
import type { AnnotInfo, PageContent } from "../../../src/lib/pdf-editor/protocol";

export const EDITOR_URL = process.env.PDF_EDITOR_URL ?? "http://localhost:3000/tool/pdf-editor";
/** 截图和控件记录都写在系统临时目录，不落进仓库 */
export const OUT = path.join(os.tmpdir(), "pdf-editor-tests", "ui");
export const SAMPLE = path.resolve(import.meta.dirname, "../fixtures/sample.pdf");
/** 轻提示走站点的 sonner；离场中的不算 */
export const TOAST = "[data-sonner-toast].toast:not(.asset):not([data-removed=true])";

/** 页面内的记录脚本：给每个控件起一个稳定的名字，区分“出现过”和“操作过” */
function recorder() {
  const seen = new Set<string>(),
    used = new Set<string>(),
    enabled = new Set<string>();
  Object.assign(window, { __cover: { seen, used, enabled, touch: (el: Element) => used.add(id(el)) } });
  const PICK = "button, input, select, textarea, [role=option], svg.pad, .handle, .te-border, .te-width";
  const ours = (el: Element) => !!el.closest(".pdf-editor, [data-sonner-toast]");
  const clean = (s: string) =>
    s
      .replace(/\s*[（(].*?[)）]\s*$/, "")
      .replace(/[\w.-]+\.(pdf|png|txt|p12)/gi, "‹文件›")
      .replace(/#[0-9a-f]{6}/gi, "色块")
      .replace(/\d+(\.\d+)?( ?(KB|MB|B))?/g, "#")
      .trim();
  const nameOf = (el: Element): string => {
    if (el.matches(".handle")) return el.classList.contains("rotate") ? "旋转手柄" : "缩放手柄";
    if (el.matches(".te-border")) return "文本框边框";
    if (el.matches(".te-width")) return "文本框宽度手柄";
    if (el.matches(".hits button")) return "结果项";
    if (el.matches(".outline-title")) return "目录项";
    if (el.matches(".comment-head")) return "批注项";
    if (el.matches(".dlg-context, .dlg-results li input")) return "结果勾选";
    if (el.matches(".dlg-seal")) return "预设图章";
    if (el.matches(".dlg-item input[type=radio]")) return "身份";
    if (el.matches(".file-name")) return "文件菜单";
    if (el.matches(".comment button.icon")) return "删除批注";
    if (el.matches(".dlg-deco .dlg-file")) return "选择图片";
    // 同一类域共用一套控件，不按域名区分
    if (el.closest(".widget")) return el.tagName.toLowerCase();
    if (el.matches(".font-list button")) return "本机字体项";
    const row = el.closest(".dlg-row")?.firstElementChild?.textContent;
    const label =
      el.getAttribute("aria-label") ||
      el.closest("label")?.textContent?.trim() ||
      (el as HTMLElement).innerText?.replace(/\s+/g, " ") ||
      el.getAttribute("title") ||
      (el as HTMLInputElement).placeholder ||
      el.className.toString();
    const text = clean(label).replace(/^(撤销|重做) .*/, "$1");
    return row && !text.startsWith(row) ? `${row} ${text}` : text;
  };
  const scopeOf = (el: Element): string => {
    const dialog = el.closest("dialog");
    if (dialog) return `对话框「${clean(dialog.getAttribute("aria-label") ?? "")}」`;
    const tab = document.querySelector(".tabstrip [aria-selected=true]")?.textContent?.trim() ?? "";
    if (el.matches(".apply-redact")) return "工具条";
    if (el.closest(".toolbar")) return `工具条「${tab}」`;
    if (el.closest(".tabstrip")) return "分类标签";
    if (el.closest(".topbar")) return "顶栏";
    if (el.closest(".inspector"))
      return `属性「${clean(el.closest(".inspector")!.querySelector("h2")?.textContent ?? "")}${document.querySelector(".inspector .wide") ? "·选中" : ""}」`;
    for (const [sel, name] of [
      [".bottombar", "底栏"],
      [".cropbar", "裁剪栏"],
      [".findbar", "查找"],
      [".sidebar", "侧栏"],
      [".pg-root", "页面网格"],
      ["[data-sonner-toast]", "提示条"],
      [".lockbar", "锁定条"],
      [".empty", "空状态"],
    ])
      if (el.closest(sel)) return name;
    const widget = el.closest(".widget");
    if (widget) return `填表「${widget.classList[1]}」`;
    return "画布";
  };
  const id = (el: Element) => `${scopeOf(el)} ${nameOf(el)}`;
  const scan = () => {
    for (const el of document.querySelectorAll(PICK)) {
      if (!ours(el) || el.matches("input[type=file]") || !(el as HTMLElement).getClientRects().length) continue;
      const key = id(el);
      seen.add(key);
      if (!(el as HTMLButtonElement).disabled) enabled.add(key);
    }
  };
  // 点击会改变界面，先按当时的位置命名。点击只认浏览器派发的真实事件；下拉框和日期框由驱动直接赋值，认它们的 change
  const mark = (e: Event) => {
    if (!e.isTrusted && e.type !== "change") return;
    const el =
      (e.target as Element | null)?.closest?.(PICK) ??
      (e.target as Element | null)?.closest?.("label")?.querySelector("input");
    if (el && ours(el)) {
      const key = id(el);
      seen.add(key);
      used.add(key);
    }
  };
  for (const type of ["pointerdown", "click", "input", "change"]) window.addEventListener(type, mark, true);
  document.addEventListener("DOMContentLoaded", () => {
    new MutationObserver(scan).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "aria-selected"],
    });
    scan();
  });
}

declare global {
  interface Window {
    pdfEditor?: Editor;
    __cover: { seen: Set<string>; used: Set<string>; enabled: Set<string>; touch(el: Element): void };
  }
}

export class UI {
  page: Page;
  errors: string[] = [];
  /** 用例里故意触发的错误 */
  private expected: RegExp[] = [];
  constructor(page: Page) {
    this.page = page;
    page.on("pageerror", (e) => this.errors.push(`页面异常：${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error" && !/Failed to load resource/.test(m.text())) this.errors.push(`控制台：${m.text()}`);
    });
  }
  allow(...patterns: RegExp[]) {
    this.expected.push(...patterns);
  }
  problems() {
    return this.errors.filter((e) => !this.expected.some((r) => r.test(e)));
  }

  // ---------------------------------------------------------------- 状态

  /** 在页面里对 editor 求值 */
  eval<T, A = undefined>(fn: (arg: { e: Editor; a: A }) => T, a?: A): Promise<Awaited<T>> {
    return this.page.evaluate(`(${fn})({ e: window.pdfEditor, a: ${JSON.stringify(a) ?? "undefined"} })`) as Promise<
      Awaited<T>
    >;
  }

  /** 等在途的操作全部做完、可见内容换新 */
  async idle() {
    await this.page.evaluate(async () => {
      const e = window.pdfEditor as unknown as {
        chain: Promise<unknown>;
        queue: { drain(): Promise<unknown> } | null;
        s: Editor["s"];
        ensureContent: Editor["ensureContent"];
      };
      const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      // 用例已经离开了编辑器页面
      if (!e) return;
      await frame();
      await e.queue?.drain();
      for (let last: unknown = null; last !== e.chain; ) {
        last = e.chain;
        await last;
        await frame();
      }
      const page = e.s.doc?.pages[e.s.current];
      if (page) await e.ensureContent(page.key);
      await frame();
    });
  }
  async content(page = 0): Promise<PageContent> {
    await this.idle();
    return this.eval(({ e, a }) => e.kernel.call("content", { page: a }), page);
  }
  async annots(page = 0): Promise<AnnotInfo[]> {
    return (await this.content(page)).annots.filter((a) => a.type !== "link");
  }
  async texts(page = 0) {
    return (await this.content(page)).blocks.map((b) => b.text);
  }
  state<T>(fn: (s: Editor["s"]) => T): Promise<Awaited<T>> {
    return this.page.evaluate(`(${fn})(window.pdfEditor.s)`) as Promise<Awaited<T>>;
  }
  toast() {
    return this.page.locator(`${TOAST} [data-title]`).first().textContent({ timeout: 8000 });
  }

  // ---------------------------------------------------------------- 页面操作

  async tab(id: string) {
    await this.page.locator(".tabstrip").getByRole("tab", { name: id }).click();
    await this.idle();
  }
  tool(label: string): Locator {
    return this.page.locator(`.toolbar .tool`).filter({ has: this.page.locator(`span:text-is("${label}")`) });
  }
  async pick(label: string) {
    await this.tool(label).click();
    await this.idle();
  }
  dialog() {
    return this.page.locator(".pdf-editor dialog");
  }
  /** 对话框里的按钮 */
  button(name: string | RegExp) {
    return this.dialog().getByRole("button", { name, exact: typeof name === "string" });
  }
  inspector() {
    return this.page.locator(".inspector");
  }

  /** 页面坐标（pt）→ 视口坐标；不在视野里就先滚过去 */
  async at(x: number, y: number, page = 0): Promise<[number, number]> {
    return this.page.evaluate(
      async ([x, y, i]) => {
        const root = document.querySelector<HTMLElement>(".viewer")!;
        const find = () => document.querySelector<HTMLElement>(`.page[data-page="${i}"]`)!;
        const zoom = window.pdfEditor!.s.zoom;
        const spot = () => {
          const r = find().getBoundingClientRect();
          return [r.left + x * zoom, r.top + y * zoom] as [number, number];
        };
        let p = spot();
        const v = root.getBoundingClientRect();
        if (p[1] < v.top + 60 || p[1] > v.bottom - 110) {
          root.scrollTop += p[1] - (v.top + v.height * 0.4);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          await window.pdfEditor!.ensureContent(window.pdfEditor!.s.doc!.pages[i].key);
          p = spot();
        }
        return p;
      },
      [x, y, page],
    );
  }
  async click(x: number, y: number, page = 0, opts: { double?: boolean; shift?: boolean; alt?: boolean } = {}) {
    const [cx, cy] = await this.at(x, y, page);
    if (opts.shift) await this.page.keyboard.down("Shift");
    if (opts.alt) await this.page.keyboard.down("Alt");
    if (opts.double) await this.page.mouse.dblclick(cx, cy);
    else await this.page.mouse.click(cx, cy);
    if (opts.shift) await this.page.keyboard.up("Shift");
    if (opts.alt) await this.page.keyboard.up("Alt");
    await this.idle();
  }
  /** 按顺序拖过若干页面坐标 */
  async drag(points: [number, number][], page = 0, key?: "Shift" | "Alt") {
    const spots: [number, number][] = [];
    // 先都走一遍把滚动做完，再取坐标
    for (const p of points) await this.at(...p, page);
    for (const p of points) spots.push(await this.at(...p, page));
    await this.page.mouse.move(...spots[0]);
    if (key) await this.page.keyboard.down(key);
    await this.page.mouse.down();
    for (let i = 1; i < spots.length; i++) await this.page.mouse.move(...spots[i], { steps: 6 });
    await this.page.mouse.up();
    if (key) await this.page.keyboard.up(key);
    await this.idle();
  }
  /** 拖动某个元素 */
  async dragEl(el: Locator, dx: number, dy: number) {
    const b = (await el.boundingBox())!;
    await this.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await this.page.mouse.down();
    await this.page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 8 });
    await this.page.mouse.up();
    await this.idle();
  }
  async key(keys: string) {
    await this.page.keyboard.press(keys);
    await this.idle();
  }
  async type(text: string) {
    await this.page.keyboard.type(text);
    await this.idle();
  }

  /** 数字框：全选、输入、回车 */
  async number(box: Locator, value: number | string) {
    await box.click();
    await box.fill(String(value));
    await box.press("Enter");
    await this.idle();
  }
  /** 滑杆：真实按键到目标值 */
  async slide(range: Locator, key: "End" | "Home" | "ArrowLeft" | "ArrowRight", times = 1) {
    await range.focus();
    for (let i = 0; i < times; i++) await range.press(key);
    await this.idle();
  }
  /** 系统取色器无法自动化（点开后还会吞掉后续按键），直接走它确认之后的事件 */
  async color(input: Locator, value: string) {
    await input.fill(value);
    await input.evaluate((el) => window.__cover.touch(el));
    await this.idle();
  }

  // ---------------------------------------------------------------- 文件

  /** 触发系统文件框并选文件 */
  async choose(
    trigger: () => Promise<unknown>,
    files: string | string[] | { name: string; mimeType: string; buffer: Buffer },
  ) {
    const [chooser] = await Promise.all([this.page.waitForEvent("filechooser"), trigger()]);
    await chooser.setFiles(files as string);
    await this.page.waitForTimeout(80);
    await this.idle();
  }
  async download(trigger: () => Promise<unknown>): Promise<{ name: string; bytes: Buffer }> {
    const [d] = (await Promise.all([this.page.waitForEvent("download", { timeout: 60_000 }), trigger()])) as [
      Download,
      unknown,
    ];
    const bytes = readFileSync(await d.path());
    await this.idle();
    return { name: d.suggestedFilename(), bytes };
  }
  /** 直接打开一份文件（文件菜单本身另有测试） */
  async open(bytes: Uint8Array | string, name = "input.pdf") {
    const data = typeof bytes === "string" ? readFileSync(bytes) : Buffer.from(bytes);
    await this.page.evaluate(
      async ([b64, name]) => {
        await window.pdfEditor!.open(
          Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)),
          name,
          undefined,
          true,
        );
      },
      [data.toString("base64"), name],
    );
    await this.idle();
  }
  /** 重新载入样例 */
  async fresh() {
    await this.open(SAMPLE, "sample.pdf");
  }
  /** 引擎重新打开导出的字节，核对写进文件的内容 */
  async reopen(bytes: Uint8Array, password?: string) {
    return this.page.evaluate(
      async ([b64, password]) => {
        const { kernel } = window.pdfEditor!;
        const K = kernel.constructor as new () => typeof kernel;
        const k = new K();
        const doc = await k.call("open", {
          bytes: Uint8Array.from(atob(b64!), (c) => c.charCodeAt(0)),
          password: password ?? undefined,
        });
        const pages = [];
        for (let page = 0; page < doc.pages.length; page++) pages.push(await k.call("content", { page }));
        const extra = {
          deco: await k.call("decoInfo", {}),
          attachments: await k.call("attachments", {}),
          security: doc.security,
        };
        (k as unknown as { worker: Worker }).worker.terminate();
        return { doc, pages, ...extra };
      },
      [Buffer.from(bytes).toString("base64"), password ?? null] as const,
    );
  }

  /** 某块区域的像素指纹；用来确认画面真的变了 */
  async pixels(locator = this.page.locator(".viewer")) {
    return (await locator.screenshot()).toString("base64");
  }
  /** 引擎画出来的整页，编码成指纹；比截图更适合前后对比 */
  async render(page = 0) {
    await this.idle();
    return this.eval(async ({ e, a }) => {
      const b = await e.kernel.call("render", { page: a, scale: 1 });
      const h = await crypto.subtle.digest("SHA-1", b.data);
      return [...new Uint8Array(h)].join(".");
    }, page);
  }
  shot(name: string) {
    return this.page.screenshot({ path: path.join(OUT, `${name}.png`) });
  }
}

/** 一张带渐变的 PNG，w×h */
export function png(w = 120, h = 80, seed = 0): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      raw.set([(x * 2 + seed) & 255, (y * 3) & 255, (160 - seed) & 255], y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (t: string, d: Buffer) => {
    const o = Buffer.alloc(12 + d.length);
    o.writeUInt32BE(d.length);
    o.write(t, 4, "latin1");
    d.copy(o, 8);
    o.writeUInt32BE(zlib.crc32(o.subarray(4, 8 + d.length)), 8 + d.length);
    return o;
  };
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(w);
  ih.writeUInt32BE(h, 4);
  ih[8] = 8;
  ih[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ih),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
export const image = (seed = 0) => ({ name: "pic.png", mimeType: "image/png", buffer: png(120, 80, seed) });
export const pdfFile = (bytes: Uint8Array, name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from(bytes),
});
export const near = (a: number, b: number, tol: number, what = "") =>
  assert.ok(Math.abs(a - b) <= tol, `${what} 期望约 ${b}，实际 ${a}`);

/** 打开编辑器页面，等引擎和字体清单就绪。开发服务器第一次访问要现编译，给足时间 */
export async function load(page: Page, url = EDITOR_URL) {
  await page.goto(url, { timeout: 120_000 });
  await page.waitForFunction(() => !!window.pdfEditor?.s.fonts.length, undefined, { timeout: 90_000 });
}

export interface RunOptions {
  /** 不打开样例，停在空状态 */
  empty?: boolean;
  /** 覆盖默认的浏览器上下文（视口、触屏、配色等） */
  context?: BrowserContextOptions;
  url?: string;
  /** 页面脚本执行前运行 */
  init?: (page: Page) => Promise<unknown>;
}

/**
 * 一个文件一个浏览器，每个用例一个新的上下文，从样例开始。
 * 用例结束时核对没有页面异常，并把控件记录攒到一起。
 */
export function suite(area: string) {
  let browser: Browser;
  const seen = new Set<string>(),
    used = new Set<string>(),
    enabled = new Set<string>();
  before(async () => {
    mkdirSync(OUT, { recursive: true });
    browser = await chromium.launch({ channel: "chrome", headless: true });
  });
  after(async () => {
    writeFileSync(
      path.join(OUT, `cover-${area}.json`),
      JSON.stringify({ seen: [...seen], used: [...used], enabled: [...enabled] }),
    );
    await browser?.close();
  });

  return function run(name: string, body: (ui: UI) => Promise<void>, opts: RunOptions = {}) {
    nodeTest(`${area}：${name}`, { timeout: 240_000 }, async () => {
      const context: BrowserContext = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        acceptDownloads: true,
        locale: "zh-CN",
        permissions: ["clipboard-read", "clipboard-write"],
        ...opts.context,
      });
      context.setDefaultTimeout(10_000);
      // 测速脚本只有部署在 Vercel 上才存在，本地跑正式构建时会 404 并报 MIME 错误，与编辑器无关
      await context.route("**/_vercel/**", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
      const page = await context.newPage();
      await page.addInitScript(recorder);
      const ui = new UI(page);
      try {
        await opts.init?.(page);
        await load(page, opts.url);
        if (opts.empty) await page.waitForSelector(".pdf-editor .empty button");
        else await ui.fresh();
        await ui.idle();
        await body(ui);
        await ui.idle();
        assert.deepEqual(ui.problems(), [], "页面不应有异常");
      } catch (e) {
        await ui.shot(`fail-${area}-${name.replace(/[^\p{L}\p{N}]+/gu, "_").slice(0, 40)}`).catch(() => {});
        throw e;
      } finally {
        const got = await page
          .evaluate(() => ({
            seen: [...window.__cover.seen],
            used: [...window.__cover.used],
            enabled: [...window.__cover.enabled],
          }))
          .catch(() => null);
        for (const k of got?.seen ?? []) seen.add(k);
        for (const k of got?.used ?? []) used.add(k);
        for (const k of got?.enabled ?? []) enabled.add(k);
        await context.close();
      }
    });
  };
}
export type { Tab };
