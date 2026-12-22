// Windows 验收：经 CDP 驱动构建机上的验收构建（WebView2），逐项跑方案 8.3 里能自动化的部分。
// 用法：node desktop/verify/run.mjs [检查名 ...]，不带参数就跑全部。
// 前提（见 desktop/AGENTS.md「Windows 验收」）：已 session.mjs launch verify，且 session.mjs tunnel 在跑。
// 页面的选择器、按钮文案和成功判据取自各工具的源码；工具改版后对应检查项要跟着改。
// persistenceWrite 之后重启应用，再单独跑 persistenceVerify，才算验证了「重启后数据还在」。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Cdp, browserWsUrl, connectPage, listTargets, sleep, waitFor } from "./cdp.mjs";
import { fixture } from "./remote.mjs";

// 结果、截图和跨次运行的中间文件都放系统临时目录，不写进仓库
const here = path.join(tmpdir(), "tm-desktop-verify");
mkdirSync(here, { recursive: true });
const ORIGIN = "http://tauri.localhost";
export const results = [];
const downloads = [];
const stamp = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "");

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok === "manual" ? "◇" : ok ? "✓" : "✗"} ${name}：${detail}`);
}

// ---------------------------------------------------------------- 公共操作

async function mainPage() {
  const page = await connectPage((url) => url.startsWith(ORIGIN) && !url.includes("/tool/video-transcoder"));
  return page.cdp;
}

async function goto(cdp, pathname) {
  await cdp.send("Page.navigate", { url: `${ORIGIN}${pathname}` });
  await waitFor(async () => (await cdp.eval("document.readyState")) === "complete", { label: `${pathname} 加载` });
  await sleep(1200); // 等水合
}

const bodyHas = (cdp, text) => cdp.eval(`document.body.innerText.includes(${JSON.stringify(text)})`);

async function waitText(cdp, text, timeout = 60000) {
  return waitFor(() => bodyHas(cdp, text), { label: `出现「${text}」`, timeout });
}

/** 点按钮直到页面出现预期变化（水合抢跑时第一次点击可能被丢掉） */
async function clickUntil(cdp, selector, text, done, { tries = 5, gap = 1500, exact = false } = {}) {
  for (let i = 0; i < tries; i += 1) {
    await cdp.click(selector, { text, exact });
    const ok = await waitFor(done, { timeout: gap, label: `点击「${text}」后的变化` }).catch(() => false);
    if (ok) return ok;
  }
  throw new Error(`点击「${text}」没有反应`);
}

/** 用页面里现造的 File 填文件框（可以用中文文件名），走 DataTransfer + change 事件 */
async function setGeneratedFile(cdp, selector, script) {
  return cdp.eval(`(async () => {
    const file = await (${script})();
    const dt = new DataTransfer(); dt.items.add(file);
    const input = document.querySelector(${JSON.stringify(selector)});
    input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true }));
    return file.name;
  })()`);
}

/** 浏览器级连接：保持 WebView2 默认下载行为（存进「下载」），只打开事件用来记录文件名 */
let browser;
async function watchDownloads() {
  if (browser) return;
  browser = await Cdp.connect(await browserWsUrl());
  const pending = new Map();
  browser.on("Browser.downloadWillBegin", (p) => pending.set(p.guid, p.suggestedFilename));
  browser.on("Browser.downloadProgress", (p) => {
    if (p.state === "completed" || p.state === "canceled") {
      downloads.push({ name: pending.get(p.guid), state: p.state, bytes: p.receivedBytes });
    }
  });
  await browser.send("Browser.setDownloadBehavior", { behavior: "default", eventsEnabled: true }).catch((e) => {
    console.log(`（下载事件不可用：${e.message}，改为最后查「下载」目录）`);
  });
}

async function waitDownload(match, timeout = 30000) {
  return waitFor(() => downloads.find((d) => d.state === "completed" && match(d.name ?? "")), {
    label: "下载完成",
    timeout,
  }).catch(() => null);
}

// ---------------------------------------------------------------- 检查项

export const checks = {
  /** 基础环境：origin、安全上下文、WebGPU、Cache Storage */
  async env() {
    const cdp = await mainPage();
    await goto(cdp, "/");
    const info = await cdp.eval(`(async () => ({
      href: location.href, secure: isSecureContext, gpu: "gpu" in navigator,
      adapter: "gpu" in navigator ? await navigator.gpu.requestAdapter().then(a => a ? (a.info?.vendor || a.info?.architecture || "有") : "无").catch(e => "错误:" + e.message) : "无 navigator.gpu",
      caches: typeof caches, idb: typeof indexedDB, ua: navigator.userAgent.match(/Edg\\/[\\d.]+/)?.[0]
    }))()`);
    cdp.close();
    record("环境", info.secure && info.href.startsWith(ORIGIN), JSON.stringify(info));
    return info;
  },

  /** 8.3-2 路由：首页「进入工具」、页头「Tools」（桌面覆盖版 GoDashboard）、工具卡片、F5 刷新 */
  async routes() {
    const cdp = await mainPage();
    await goto(cdp, "/");
    await clickUntil(cdp, 'a[href="/tool"]', "进入工具", async () => (await cdp.eval("location.pathname")) === "/tool");
    await goto(cdp, "/");
    // 页头的 Tools 按钮是 <form action={goToToolHome}>，桌面版覆盖成 window.location.assign("/tool")
    await clickUntil(cdp, "form button", "Tools", async () => (await cdp.eval("location.pathname")) === "/tool");
    await sleep(1200);
    await cdp.eval("window.__navMarker = 1");
    await clickUntil(
      cdp,
      'section#dev a[href="/tool/json-formatter"], a[href="/tool/json-formatter"]',
      "",
      async () => (await cdp.eval("location.pathname")) === "/tool/json-formatter",
    );
    const clientNav = await cdp.eval("window.__navMarker === 1");
    await cdp.send("Page.reload", {});
    await sleep(3000);
    const after = await cdp.eval(
      "({ path: location.pathname, h1: document.querySelector('h1')?.textContent?.trim() || '' })",
    );
    cdp.close();
    record(
      "路由：进入工具 / 页头 Tools / 工具卡片 / F5",
      after.path === "/tool/json-formatter" && after.h1.length > 0,
      `客户端跳转=${clientNav}；F5 后 ${JSON.stringify(after)}`,
    );
  },

  /** 8.3-2 工作台浮窗：iframe 模式加载 ?bare=1 */
  async workspace() {
    const cdp = await mainPage();
    await goto(cdp, "/");
    await cdp.eval("localStorage.removeItem('workspace-windows')");
    await goto(cdp, "/workspace?open=whiteboard");
    const src = await waitFor(
      () => cdp.eval(`document.querySelector('iframe[src*="/tool/whiteboard"]')?.getAttribute("src")`),
      { label: "工作台 iframe", timeout: 30000 },
    );
    const inner = await waitFor(
      () =>
        cdp.eval(
          `(() => { const d = document.querySelector('iframe[src*="/tool/whiteboard"]')?.contentDocument; return d && d.querySelector(".tl-container") ? { tl: true, sidebar: !!d.querySelector("aside") } : null; })()`,
        ),
      { label: "iframe 里的白板", timeout: 40000 },
    );
    cdp.close();
    record("工作台浮窗（iframe ?bare=1）", src.includes("bare=1") && inner.tl, `src=${src}；${JSON.stringify(inner)}`);
  },

  /** 8.3-9 fetch 守卫：同源 /api/* 立即 404；其它同源资源照常 */
  async apiGuard() {
    const cdp = await mainPage();
    const r = await cdp.eval(`(async () => {
      const api = await fetch("/api/generate", { method: "POST", body: "x" });
      const page = await fetch("/tool");
      return { api: api.status, apiBody: await api.text(), page: page.status };
    })()`);
    cdp.close();
    record("fetch 守卫", r.api === 404 && r.page === 200, JSON.stringify(r));
  },

  /** 8.3-8 新窗口策略：外链不在应用内开、同源开应用窗口、about:blank 放行 */
  async windows() {
    const cdp = await mainPage();
    await goto(cdp, "/tool");
    const before = new Set((await listTargets()).map((t) => t.id));
    const fresh = async () => (await listTargets()).filter((t) => !before.has(t.id) && t.type === "page");

    await cdp.eval(`window.open("https://www.openstreetmap.org/?mlat=39.9075&mlon=116.3975", "_blank"); 1`);
    await sleep(3000);
    const external = await fresh();
    const mainStill = await cdp.eval("location.pathname");

    await cdp.eval(`window.open("/tool/video-transcoder", "_blank", "noopener"); 1`);
    const same = await waitFor(async () => (await fresh()).find((t) => t.url.includes("/tool/video-transcoder")), {
      label: "同源新窗口",
      timeout: 20000,
    }).catch((e) => e);
    let sameDetail = same instanceof Error ? same.message : same.url;
    if (!(same instanceof Error)) {
      const popup = await Cdp.connect(same.webSocketDebuggerUrl);
      await sleep(3000);
      sameDetail += `（h1：${await popup.eval("document.querySelector('h1')?.textContent || document.title").catch((e) => `错误 ${e.message}`)}）`;
      await popup.eval("window.close()").catch(() => undefined);
      popup.close();
    }
    const blank = await cdp.eval(
      `(() => { const w = window.open("", "_blank"); if (!w) return "被拦截"; w.document.write("<h1 id=x>打印测试</h1>"); w.document.close(); const t = w.document.getElementById("x")?.textContent || "空"; w.close(); return t; })()`,
    );
    cdp.close();
    record(
      "外链不在应用内打开",
      external.length === 0 && mainStill === "/tool",
      `新窗口 ${external.length} 个，主窗口仍在 ${mainStill}`,
    );
    record("同源 window.open 另开应用窗口", !(same instanceof Error), sameDetail);
    record("about:blank 弹窗放行且可写入", blank === "打印测试", `弹窗内容：${blank}`);
  },

  /** 8.3-8 EXIF 页的 OSM 链接：点击后应用内不跳转、不开应用窗口（交给系统浏览器） */
  async osmLink() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/image-exif");
    await cdp.setFiles('input[type=file][accept="image/*"]', [fixture("gps.jpg")]);
    const href = await waitFor(
      () => cdp.eval(`document.querySelector('a[href^="https://www.openstreetmap.org/?mlat="]')?.href`),
      { label: "OSM 链接", timeout: 20000 },
    );
    const before = new Set((await listTargets()).map((t) => t.id));
    const clickedAt = new Date();
    await cdp.click('a[href^="https://www.openstreetmap.org/?mlat="]');
    await sleep(4000);
    const extra = (await listTargets()).filter((t) => !before.has(t.id) && t.type === "page");
    const path2 = await cdp.eval("location.pathname");
    cdp.close();
    record(
      "EXIF 页 OSM 链接",
      extra.length === 0 && path2 === "/tool/image-exif",
      `href=${href.slice(0, 60)}…；点击后新窗口 ${extra.length} 个，页面仍在 ${path2}（系统浏览器是否拉起见 status：${clickedAt.toLocaleTimeString()} 之后）`,
    );
  },

  /** 8.3-8 Markdown 导出 PDF：弹窗写入内容并调起 print */
  async markdownPdf() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/markdown-converter");
    // 包一层 window.open：记录弹窗内容，并把 print 换成记录调用（原生打印对话框是模态的，会卡住自动化）
    await cdp.eval(
      "(() => { const open = window.open.bind(window); window.__popup = null; window.open = (...a) => { const w = open(...a); if (w) { window.__popup = w; w.print = () => { window.__printed = true; }; } return w; }; })()",
    );
    await clickUntil(cdp, "button", "导出 PDF", () => cdp.eval("!!window.__popup"));
    const r = await waitFor(
      () =>
        cdp.eval(
          `(() => { const w = window.__popup; if (!w || !window.__printed) return null; return { chars: w.document.body.innerText.length, title: w.document.title, h: w.document.querySelector("h1,h2")?.textContent }; })()`,
        ),
      { label: "打印被调起", timeout: 15000 },
    ).catch((e) => ({ error: e.message }));
    await cdp.eval("window.__popup && window.__popup.close()").catch(() => undefined);
    cdp.close();
    record("Markdown 导出 PDF（弹窗 + print 调用）", !r.error && r.chars > 0, JSON.stringify(r));
  },

  /** 8.3-3/10 代码运行：monaco 走本地、能运行 */
  async codeRunner() {
    const cdp = await mainPage();
    await cdp.send("Network.enable");
    const requests = [];
    cdp.on("Network.requestWillBeSent", (p) => requests.push(p.request.url));
    await goto(cdp, "/tool/code-runner");
    await waitFor(() => cdp.eval("!!(window.monaco && monaco.editor.getEditors().length)"), {
      label: "monaco 就绪",
      timeout: 60000,
    });
    await cdp.eval(`monaco.editor.getEditors()[0].setValue('console.log("桌面端运行 " + 6 * 7)')`);
    await clickUntil(cdp, "button", "运行代码", () => bodyHas(cdp, "桌面端运行 42"), { tries: 3, gap: 4000 });
    const cdn = requests.filter((u) => u.includes("jsdelivr")).length;
    const local = requests.filter((u) => u.includes("/noprecache/monaco/")).length;
    cdp.close();
    record(
      "代码运行（monaco 本地加载并运行）",
      cdn === 0 && local > 0,
      `输出含「桌面端运行 42」；monaco 本地请求 ${local} 个，jsdelivr 请求 ${cdn} 个`,
    );
  },

  /** 8.3-10 白板：tldraw 资源走本地 */
  async whiteboard() {
    const cdp = await mainPage();
    await cdp.send("Network.enable");
    const requests = [];
    cdp.on("Network.requestWillBeSent", (p) => requests.push(p.request.url));
    await goto(cdp, "/tool/whiteboard");
    await waitFor(() => cdp.eval("!!document.querySelector('.tl-container')"), {
      label: "tldraw 画布",
      timeout: 40000,
    });
    await sleep(3000);
    const icons = await cdp.eval(
      `getComputedStyle(document.querySelector(".tlui-icon") || document.body).maskImage || ""`,
    );
    const cdn = requests.filter((u) => u.includes("tldraw.com")).length;
    const local = requests.filter((u) => u.includes("/noprecache/tldraw/")).length;
    cdp.close();
    record(
      "白板（tldraw 资源本地加载）",
      cdn === 0 && local > 0,
      `本地请求 ${local} 个，cdn.tldraw.com 请求 ${cdn} 个；图标 mask=${String(icons).slice(0, 70)}`,
    );
  },

  /** 8.3-3 ffmpeg：音频剪辑导出 mp3 */
  async audioCutter() {
    await watchDownloads();
    const cdp = await mainPage();
    await goto(cdp, "/tool/audio-cutter");
    await cdp.setFiles('input[type=file][accept^="audio/*,video/*"]', [fixture("tone.wav")]);
    await waitText(cdp, "剪切并导出", 120000);
    await sleep(1500);
    await clickUntil(cdp, "button", "剪切并导出", () => bodyHas(cdp, "导出完成"), { tries: 3, gap: 60000 });
    await clickUntil(cdp, "button", "下载", async () => Boolean(downloads.length), { tries: 2, gap: 5000 }).catch(
      () => undefined,
    );
    const file = await waitDownload((n) => n.endsWith(".mp3"));
    cdp.close();
    record("音频剪辑（ffmpeg）", Boolean(file), file ? `下载 ${file.name}（${file.bytes} 字节）` : "没收到下载事件");
  },

  /** 8.3-3 HEIC 转换，并打包 ZIP（中文文件名） */
  async heic() {
    await watchDownloads();
    const cdp = await mainPage();
    await goto(cdp, "/tool/heic-converter");
    await cdp.setFiles('input[type=file][accept^=".heic"]', [fixture("photo.heic")]);
    await clickUntil(cdp, "button", "开始转换", () => bodyHas(cdp, "已完成 1"), { tries: 3, gap: 30000 });
    const size = await cdp.eval(
      `(() => { const img = document.querySelector('img[alt="photo.heic"]'); return img ? img.naturalWidth + "x" + img.naturalHeight : null; })()`,
    );
    await clickUntil(cdp, "button", "打包下载", async () => Boolean(downloads.find((d) => d.name?.endsWith(".zip"))), {
      tries: 2,
      gap: 8000,
    }).catch(() => undefined);
    const zip = await waitDownload((n) => n.includes("HEIC") && n.endsWith(".zip"));
    cdp.close();
    record("HEIC 转换（heic-to）", Boolean(size), `解码出 ${size}；ZIP：${zip ? zip.name : "没收到下载"}`);
  },

  /** 8.3-3 字体子集（harfbuzz） */
  async fontSubset() {
    await watchDownloads();
    const cdp = await mainPage();
    await goto(cdp, "/tool/font-subset");
    await cdp.setFiles('input[type=file][accept=".ttf,.otf,.ttc"]', [fixture("font.ttf")]);
    await sleep(1000);
    await clickUntil(cdp, "button", "开始子集化", () => bodyHas(cdp, "保留"), { tries: 3, gap: 20000 });
    await clickUntil(
      cdp,
      "button",
      "下载 font-subset",
      async () => Boolean(downloads.find((d) => d.name?.includes("subset"))),
      { tries: 2, gap: 5000 },
    ).catch(() => undefined);
    const file = await waitDownload((n) => n.includes("subset"));
    const summary = await cdp.eval(`document.body.innerText.match(/省 [\\d.]+%/)?.[0] || ""`);
    cdp.close();
    record("字体子集（harfbuzz）", Boolean(summary), `${summary}；下载：${file ? file.name : "没收到下载"}`);
  },

  /** 8.3-3 PDF（pdfjs worker 渲染缩略图） */
  async pdf() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/pdf-split");
    await cdp.setFiles('input[type=file][accept="application/pdf,.pdf"]', [fixture("three-pages.pdf")]);
    const thumb = await waitFor(
      () =>
        cdp.eval(
          `(() => { const img = document.querySelector('img[alt="第 1 页"]'); return img && img.complete && img.naturalWidth > 0 ? img.naturalWidth + "x" + img.naturalHeight : null; })()`,
        ),
      { label: "第 1 页缩略图", timeout: 30000 },
    ).catch(() => null);
    const pages = await cdp.eval(`document.querySelectorAll('img[alt^="第 "]').length`);
    cdp.close();
    record("PDF（pdfjs 渲染）", Boolean(thumb), `第 1 页缩略图 ${thumb}，已渲染 ${pages} 页`);
  },

  /** 8.3-3 SVG 描摹（vtracer wasm） */
  async vtracer() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/svg-png-converter");
    await clickUntil(cdp, '[role="tab"]', "PNG to SVG", () => cdp.eval("!!document.querySelector('#image-upload')"));
    await cdp.setFiles("#image-upload", [fixture("icon.png")]);
    await waitFor(
      () =>
        cdp.eval(`[...document.querySelectorAll("button")].some(b => b.textContent.includes("矢量化") && !b.disabled)`),
      { label: "矢量化按钮可用", timeout: 30000 },
    );
    await clickUntil(
      cdp,
      "button",
      "矢量化",
      () => cdp.eval(`document.querySelectorAll("#output-svg path").length > 0`),
      { tries: 3, gap: 20000 },
    );
    const paths = await cdp.eval(`document.querySelectorAll("#output-svg path").length`);
    cdp.close();
    record("SVG 描摹（vtracer）", paths > 0, `生成 ${paths} 条 path`);
  },

  /** 8.3-4 抠图：首次下载有进度、推理完成，记录后端 */
  async bgRemoval() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/image-bg-removal");
    await cdp.eval(
      "(() => { window.__progress = []; const t = setInterval(() => { const m = document.body.innerText.match(/正在下载模型[^\\n]*/); if (m) window.__progress.push(m[0]); }, 300); window.__stopProgress = () => clearInterval(t); })()",
    );
    const input = await cdp.eval(
      `(() => { const all = document.querySelectorAll('input[type=file]'); all[all.length - 1].id ||= "tm-bg-input"; return "#" + all[all.length - 1].id; })()`,
    );
    await cdp.setFiles(input, [fixture("photo.jpg")]);
    await sleep(1500);
    const started = Date.now();
    await clickUntil(
      cdp,
      "button",
      "开始去背景",
      () => cdp.eval(`document.body.innerText.includes("正在") || document.body.innerText.includes("下载")`),
      { tries: 3, gap: 5000 },
    );
    const done = await waitFor(() => cdp.eval(`!!document.querySelector('img[alt="去背景结果"]')`), {
      label: "去背景结果",
      timeout: 600000,
    }).catch((e) => e);
    const backend = await cdp.eval(`document.body.innerText.match(/当前后端：\\S+/)?.[0] || ""`);
    const progress = await cdp.eval(
      "(window.__stopProgress(), [...new Set(window.__progress)].slice(0, 4).concat(window.__progress.slice(-1)))",
    );
    cdp.close();
    record(
      "抠图（首次下载 + 推理）",
      !(done instanceof Error),
      `${backend}；耗时 ${((Date.now() - started) / 1000).toFixed(0)} 秒；进度样本 ${JSON.stringify(progress)}${done instanceof Error ? `；${done.message}` : ""}`,
    );
  },

  /** 8.3-4 抠图的 WASM 回退：关掉 WebGPU 开关再跑一次（模型已缓存） */
  async bgRemovalWasm() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/image-bg-removal");
    await clickUntil(cdp, "#webgpu", "", () =>
      cdp.eval(`document.querySelector("#webgpu")?.getAttribute("aria-checked") === "false"`),
    );
    const input = await cdp.eval(
      `(() => { const all = document.querySelectorAll('input[type=file]'); all[all.length - 1].id ||= "tm-bg-input"; return "#" + all[all.length - 1].id; })()`,
    );
    await cdp.setFiles(input, [fixture("photo.jpg")]);
    await sleep(1500);
    const started = Date.now();
    await clickUntil(
      cdp,
      "button",
      "开始去背景",
      () => cdp.eval(`document.body.innerText.includes("正在") || !!document.querySelector('img[alt="去背景结果"]')`),
      { tries: 3, gap: 5000 },
    );
    const done = await waitFor(() => cdp.eval(`!!document.querySelector('img[alt="去背景结果"]')`), {
      label: "去背景结果",
      timeout: 600000,
    }).catch((e) => e);
    const backend = await cdp.eval(`document.body.innerText.match(/当前后端：\\S+/)?.[0] || ""`);
    await cdp
      .eval(
        `document.querySelector("#webgpu")?.getAttribute("aria-checked") === "false" && document.querySelector("#webgpu").click()`,
      )
      .catch(() => undefined);
    cdp.close();
    record(
      "抠图 WASM 回退",
      !(done instanceof Error) && backend.includes("WASM"),
      `${backend}；耗时 ${((Date.now() - started) / 1000).toFixed(0)} 秒`,
    );
  },

  /** 8.3-4 去水印：涂抹一笔后修复 */
  async inpaint() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/image-watermark-remover");
    await cdp.setFiles('input[type=file][accept="image/*"]', [fixture("photo.jpg")]);
    const box = await waitFor(
      () =>
        cdp.eval(
          `(() => { const c = document.querySelector("canvas.opacity-40"); if (!c) return null; const r = c.getBoundingClientRect(); return r.width > 50 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; })()`,
        ),
      { label: "涂抹画布", timeout: 30000 },
    );
    const y = box.y + box.h * 0.5;
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + box.w * 0.3, y });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: box.x + box.w * 0.3,
      y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    for (let i = 1; i <= 12; i += 1) {
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: box.x + box.w * (0.3 + i * 0.03),
        y,
        button: "left",
        buttons: 1,
      });
    }
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: box.x + box.w * 0.66,
      y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await sleep(500);
    const started = Date.now();
    await clickUntil(
      cdp,
      "button",
      "修复涂抹区域",
      () =>
        cdp.eval(
          `document.body.innerText.includes("正在") || document.body.innerText.includes("下载") || document.body.innerText.includes("已修复")`,
        ),
      { tries: 3, gap: 5000 },
    );
    const done = await waitFor(() => bodyHas(cdp, "已修复 1 次"), { label: "修复完成", timeout: 600000 }).catch(
      (e) => e,
    );
    cdp.close();
    record(
      "去水印（MI-GAN）",
      !(done instanceof Error),
      `耗时 ${((Date.now() - started) / 1000).toFixed(0)} 秒${done instanceof Error ? `；${done.message}` : ""}`,
    );
  },

  /** 8.3-4 超分：有 WebGPU 走 AI，否则只验证传统重采样路径 */
  async upscale() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/image-upscale");
    await cdp.setFiles('input[type=file][accept="image/*"]', [fixture("icon.png")]);
    await sleep(1500);
    const aiEnabled = await cdp.eval(
      `[...document.querySelectorAll("button")].some(b => b.textContent.includes("AI 超分") && !b.disabled)`,
    );
    const started = Date.now();
    await clickUntil(
      cdp,
      "button",
      "开始放大",
      () => cdp.eval(`document.body.innerText.includes("处理中") || document.body.innerText.includes("已放大")`),
      { tries: 3, gap: 5000 },
    );
    const done = await waitFor(() => cdp.eval(`!!document.querySelector('img[alt="放大后"]')`), {
      label: "放大结果",
      timeout: 900000,
    }).catch((e) => e);
    const backend = await cdp.eval(
      `document.body.innerText.match(/实际使用的后端：\\S+/)?.[0] || document.body.innerText.match(/Lanczos3 重采样/)?.[0] || ""`,
    );
    cdp.close();
    record(
      `超分（${aiEnabled ? "AI 默认" : "无 WebGPU，传统重采样"}）`,
      !(done instanceof Error),
      `${backend}；耗时 ${((Date.now() - started) / 1000).toFixed(0)} 秒${done instanceof Error ? `；${done.message}` : ""}`,
    );
  },

  /** 8.3-5 导出：中文文件名 ZIP */
  async zipChinese() {
    await watchDownloads();
    const cdp = await mainPage();
    await goto(cdp, "/tool/zip-tool");
    await setGeneratedFile(
      cdp,
      "input[type=file][multiple]",
      `async () => new File(["桌面端中文文件名测试"], "中文名-说明.txt", { type: "text/plain" })`,
    );
    await cdp.eval(
      `(() => { const el = document.querySelector("#zip-name"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, "桌面端测试-${stamp}"); el.dispatchEvent(new Event("input", { bubbles: true })); })()`,
    );
    await sleep(500);
    await clickUntil(
      cdp,
      "button",
      "生成 ZIP",
      async () => Boolean(downloads.find((d) => d.name?.startsWith("桌面端测试"))),
      { tries: 2, gap: 8000 },
    ).catch(() => undefined);
    const zip = await waitDownload((n) => n.startsWith("桌面端测试"));
    // 壳在保存完成后注入的提示（DesktopBridge 的 installDownloadNotice）：写明文件名和保存位置
    const notice = await waitFor(
      () =>
        cdp.eval(
          `(() => { const t = [...document.querySelectorAll("[data-sonner-toast]")].map((e) => e.innerText).find((s) => s.includes("已保存") && s.includes("桌面端测试")); return t || null; })()`,
        ),
      { label: "保存位置提示", timeout: 10000 },
    ).catch(() => null);
    cdp.close();
    record(
      "中文文件名 ZIP 导出",
      Boolean(zip),
      zip
        ? `下载 ${zip.name}（${zip.bytes} 字节，内含「中文名-说明.txt」，解压校验见 Downloads 检查）`
        : "没收到下载事件",
    );
    record(
      "下载完成提示（文件名 + 保存位置）",
      Boolean(notice?.includes("保存位置")),
      notice ? notice.replace(/\s+/g, " ") : "没看到提示",
    );
  },

  /** 8.3-7 持久化（写入）：看板加卡片、笔记新建一篇；重启后用 persistenceVerify 查 */
  async persistenceWrite() {
    const cdp = await mainPage();
    const title = `桌面端持久化-${stamp}`;
    await goto(cdp, "/tool/kanban");
    await clickUntil(cdp, "button", "新建任务", () => cdp.eval("!!document.querySelector('#new-title')"));
    await cdp.eval(
      `(() => { const el = document.querySelector("#new-title"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, ${JSON.stringify(title)}); el.dispatchEvent(new Event("input", { bubbles: true })); })()`,
    );
    await clickUntil(
      cdp,
      "button",
      "添加",
      () =>
        cdp.eval(`[...document.querySelectorAll("h3")].some(h => h.textContent.includes(${JSON.stringify(title)}))`),
      { exact: true },
    );
    await goto(cdp, "/tool/note-list");
    await cdp.eval(
      `(() => { const el = document.querySelector('input[placeholder="新笔记标题..."]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, ${JSON.stringify(title)}); el.dispatchEvent(new Event("input", { bubbles: true })); })()`,
    );
    await clickUntil(cdp, "button", "创建新笔记", () => bodyHas(cdp, title));
    cdp.close();
    writeFileSync(path.join(here, "persistence-title.txt"), title);
    record("持久化：写入看板卡片与笔记", true, title);
  },

  /** 8.3-7 持久化（重启后校验）：直接读 IndexedDB */
  async persistenceVerify() {
    const title = readFileSync(path.join(here, "persistence-title.txt"), "utf8");
    const cdp = await mainPage();
    await goto(cdp, "/tool/kanban");
    const r = await cdp.eval(`(async () => {
      const read = (name, store) => new Promise((resolve) => { const req = indexedDB.open(name); req.onsuccess = () => { const db = req.result; if (!db.objectStoreNames.contains(store)) return resolve([]); const all = db.transaction(store).objectStore(store).getAll(); all.onsuccess = () => { resolve(all.result.map(x => x.title)); db.close(); }; }; req.onerror = () => resolve(null); });
      return { kanban: (await read("kanban-db", "tasks") || []).includes(${JSON.stringify(title)}), note: (await read("noteAppDB", "notes") || []).includes(${JSON.stringify(title)}), ui: document.body.innerText.includes(${JSON.stringify(title)}) };
    })()`);
    cdp.close();
    record("持久化：重启后数据还在", r.kanban && r.note && r.ui, `${title}：${JSON.stringify(r)}`);
  },

  /** 8.3-9 编辑器插图走本地：往 ProseMirror 派发带图片的 paste */
  async editorImage() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/note-list");
    // 编辑器只有选中一篇笔记后才出现：先新建一篇
    await cdp.eval(
      `(() => { const el = document.querySelector('input[placeholder="新笔记标题..."]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, "插图测试-${stamp}"); el.dispatchEvent(new Event("input", { bubbles: true })); })()`,
    );
    await clickUntil(cdp, "button", "创建新笔记", () =>
      cdp.eval(`!!document.querySelector('.ProseMirror[contenteditable="true"]')`),
    );
    await waitFor(() => cdp.eval(`!!document.querySelector('.ProseMirror[contenteditable="true"]')`), {
      label: "笔记编辑器",
      timeout: 20000,
    });
    // 按用户的顺序来：先点进编辑器、等选区稳定，再粘贴（粘贴前临时 focus 会插入选区事务，让 novel 的占位事务失效）
    const at = await cdp.eval(
      `(() => { const r = document.querySelector(".ProseMirror").getBoundingClientRect(); return { x: r.x + 60, y: r.y + 20 }; })()`,
    );
    await cdp.clickAt(at.x, at.y);
    await sleep(800);
    // 全新的空笔记里第一次粘贴图片会被丢掉（web 端既有行为，与桌面无关，见方案第十二节），先写一个字
    await cdp.send("Input.insertText", { text: "插图：" });
    await sleep(800);
    await cdp.eval(`(async () => {
      const c = document.createElement("canvas"); c.width = 40; c.height = 30; const g = c.getContext("2d"); g.fillStyle = "#e11d48"; g.fillRect(0, 0, 40, 30);
      const blob = await new Promise(r => c.toBlob(r, "image/png"));
      const dt = new DataTransfer(); dt.items.add(new File([blob], "插图.png", { type: "image/png" }));
      const pm = document.querySelector('.ProseMirror[contenteditable="true"]');
      pm.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    })()`);
    const img = await waitFor(
      () => cdp.eval(`document.querySelector('.ProseMirror img')?.getAttribute("src")?.slice(0, 22) || null`),
      { label: "编辑器里的图片", timeout: 15000 },
    ).catch(() => null);
    const toastErr = await cdp.eval(
      `[...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].map(t => t.textContent).join("|")`,
    );
    cdp.close();
    record(
      "编辑器插图走本地",
      Boolean(img) && img.startsWith("data:image/"),
      `img src=${img}…；错误提示：${toastErr || "无"}`,
    );
  },

  /** 8.3-9 动图 WebP 转 GIF：全部在前端完成，要保留多帧 */
  async webpToGif() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/webp-converter");
    await cdp.setFiles('input[type=file][accept="image/webp"]', [fixture("anim.webp")]);
    await sleep(1500);
    await clickUntil(
      cdp,
      "button",
      "转换为 GIF",
      () =>
        cdp.eval(
          `document.body.innerText.includes("正在转换") || !!document.querySelector('img[alt="转换后的gif图片"]')`,
        ),
      { tries: 3, gap: 4000 },
    );
    const r = await waitFor(
      () =>
        cdp.eval(`(async () => {
      const img = document.querySelector('img[alt="转换后的gif图片"]');
      if (!img) { const err = [...document.querySelectorAll(".text-red-500, .text-destructive, [class*=red]")].map(e => e.textContent).find(t => t && t.length < 120); return err ? { error: err } : null; }
      const buf = new Uint8Array(await (await fetch(img.src)).arrayBuffer());
      const head = String.fromCharCode(...buf.slice(0, 6));
      let frames = 0; for (let i = 13; i < buf.length - 1; i++) if (buf[i] === 0x21 && buf[i + 1] === 0xf9) frames++;
      return { head, bytes: buf.length, frames, w: img.naturalWidth, h: img.naturalHeight };
    })()`),
      { label: "GIF 结果", timeout: 90000 },
    ).catch((e) => ({ error: e.message }));
    cdp.close();
    record("动图 WebP → GIF", r.head === "GIF89a" && r.frames > 1, JSON.stringify(r));
  },

  /** 8.3-9 本地翻译：WebView2 没有 Translator API 时显示「不支持」 */
  async translator() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/local-translator");
    const r = await cdp.eval(
      `({ api: "Translator" in self, notice: document.body.innerText.includes("当前浏览器不支持内置翻译 API") })`,
    );
    if (!r.api) {
      cdp.close();
      record("本地翻译", r.notice, "没有 Translator API，显示「当前浏览器不支持内置翻译 API」");
      return;
    }
    // API 存在：真的翻一句，看是出结果还是给出友好提示（不能是页面报错）
    const probe = await cdp.eval(
      `Translator.availability({ sourceLanguage: "en", targetLanguage: "zh" }).catch(e => "错误:" + e.message)`,
    );
    await cdp.eval(
      `(() => { const el = document.querySelector("textarea"); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; set.call(el, "Hello world"); el.dispatchEvent(new Event("input", { bubbles: true })); })()`,
    );
    await clickUntil(
      cdp,
      "button",
      "翻译",
      () =>
        cdp.eval(
          `document.body.innerText.includes("翻译中") || [...document.querySelectorAll("textarea")].some((t, i) => i > 0 && t.value) || document.querySelectorAll('[data-sonner-toast]').length > 0`,
        ),
      { exact: true, tries: 3, gap: 4000 },
    ).catch(() => undefined);
    const outcome = await waitFor(
      () =>
        cdp.eval(
          `(() => { const out = [...document.querySelectorAll("textarea")].slice(1).map(t => t.value).find(Boolean); if (out) return { output: out }; const t = [...document.querySelectorAll('[data-sonner-toast]')].map(x => x.textContent).join("|"); return t ? { toast: t } : null; })()`,
        ),
      { label: "翻译结果或提示", timeout: 120000 },
    ).catch((e) => ({ timeout: e.message }));
    cdp.close();
    record(
      "本地翻译（有 API 时实际翻译）",
      Boolean(outcome.output || outcome.toast),
      `availability(en→zh)=${probe}；结果：${JSON.stringify(outcome)}`,
    );
  },

  /** 8.3-9 OCR：联网时可用（tesseract 从 CDN 取资源） */
  async ocr() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/local-ocr");
    await setGeneratedFile(
      cdp,
      'input[type=file][accept^="image/*"]',
      `async () => { const c = document.createElement("canvas"); c.width = 520; c.height = 120; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 520, 120); g.fillStyle = "#000"; g.font = "bold 44px Arial"; g.fillText("Tools Master 2026", 20, 78); const b = await new Promise(r => c.toBlob(r, "image/png")); return new File([b], "ocr.png", { type: "image/png" }); }`,
    );
    await sleep(1000);
    const started = Date.now();
    await clickUntil(
      cdp,
      "button",
      "开始识别文字",
      () => cdp.eval(`document.body.innerText.includes("识别中") || document.body.innerText.includes("置信度")`),
      { tries: 3, gap: 5000 },
    );
    const text = await waitFor(
      () =>
        cdp.eval(
          `(() => { const t = [...document.querySelectorAll("textarea")].map(x => x.value).find(v => v.trim()); return t || null; })()`,
        ),
      { label: "OCR 结果", timeout: 300000 },
    ).catch((e) => e);
    cdp.close();
    record(
      "OCR（联网）",
      !(text instanceof Error) && /Tools|Master|2026/i.test(text),
      text instanceof Error
        ? text.message
        : `识别出「${text.trim()}」，${((Date.now() - started) / 1000).toFixed(0)} 秒`,
    );
  },

  /**
   * 8.3-10 / 8.3-4 离线：用 CDP Fetch 拦截，把所有非 tauri.localhost 的请求都以「断网」失败，
   * 然后跑一遍纯本地工具，并验证模型工具命中 Cache Storage、不再联网。
   */
  async offline() {
    const cdp = await mainPage();
    const blocked = [];
    cdp.on("Fetch.requestPaused", ({ requestId, request }) => {
      if (request.url.startsWith(ORIGIN) || request.url.startsWith("data:") || request.url.startsWith("blob:")) {
        cdp.send("Fetch.continueRequest", { requestId }).catch(() => undefined);
      } else {
        blocked.push(request.url);
        cdp.send("Fetch.failRequest", { requestId, errorReason: "InternetDisconnected" }).catch(() => undefined);
      }
    });
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    const probe = await cdp.eval(
      `fetch("https://huggingface.co/").then(r => "联网:" + r.status, e => "断网:" + e.message)`,
    );
    const items = [];
    // 纯本地工具
    await goto(cdp, "/tool/json-formatter");
    items.push(["JSON 格式化", await cdp.eval("document.querySelector('h1')?.textContent || ''")]);
    await goto(cdp, "/tool/code-runner");
    const monaco = await waitFor(() => cdp.eval("!!(window.monaco && monaco.editor.getEditors().length)"), {
      label: "monaco",
      timeout: 60000,
    }).catch(() => false);
    items.push(["代码运行 monaco", monaco]);
    await goto(cdp, "/tool/whiteboard");
    const tl = await waitFor(() => cdp.eval("!!document.querySelector('.tl-container')"), {
      label: "tldraw",
      timeout: 40000,
    }).catch(() => false);
    items.push(["白板", tl]);
    await goto(cdp, "/tool/heic-converter");
    await cdp.setFiles('input[type=file][accept^=".heic"]', [fixture("photo.heic")]);
    await clickUntil(cdp, "button", "开始转换", () => bodyHas(cdp, "已完成 1"), { tries: 3, gap: 30000 }).catch(
      () => undefined,
    );
    items.push(["HEIC 转换", await bodyHas(cdp, "已完成 1")]);
    // 模型工具：断网后命中缓存
    await goto(cdp, "/tool/image-bg-removal");
    const input = await cdp.eval(
      `(() => { const all = document.querySelectorAll('input[type=file]'); all[all.length - 1].id ||= "tm-bg-input"; return "#" + all[all.length - 1].id; })()`,
    );
    await cdp.setFiles(input, [fixture("photo.jpg")]);
    await sleep(1500);
    await clickUntil(
      cdp,
      "button",
      "开始去背景",
      () => cdp.eval(`document.body.innerText.includes("正在") || !!document.querySelector('img[alt="去背景结果"]')`),
      { tries: 3, gap: 5000 },
    );
    const bg = await waitFor(() => cdp.eval(`!!document.querySelector('img[alt="去背景结果"]')`), {
      label: "去背景结果",
      timeout: 300000,
    }).catch(() => false);
    items.push(["抠图（缓存命中）", bg]);
    await cdp.send("Fetch.disable");
    cdp.close();
    const ok = probe.startsWith("断网") && items.every(([, v]) => Boolean(v));
    const external = [...new Set(blocked.map((u) => new URL(u).host))];
    record(
      "离线：纯本地工具 + 模型缓存",
      ok,
      `外网探测=${probe}；${items.map(([k, v]) => `${k}=${v === true ? "✓" : v}`).join("，")}；被拦下的外网主机：${external.join(" ") || "无"}`,
    );
  },

  /** 截取当前主窗口页面（CDP 截的是渲染结果，看不到原生对话框） */
  async screenshot() {
    const cdp = await mainPage();
    const file = path.join(here, `shot-${Date.now()}.png`);
    await cdp.screenshot(file);
    cdp.close();
    console.log(`截图：${file}`);
  },

  /** 8.3-6 权限：剪贴板读图（授权后功能是否正常；原生授权弹窗需人工确认） */
  async clipboard() {
    const cdp = await mainPage();
    await goto(cdp, "/tool/clipboard-image");
    const perm = await cdp.eval(
      `navigator.permissions.query({ name: "clipboard-read" }).then(p => p.state).catch(e => "查询失败:" + e.message)`,
    );
    cdp.close();
    record(
      "剪贴板读图权限",
      "manual",
      `当前权限状态 ${perm}；原生授权弹窗需在 151 桌面上点一次「从剪贴板读取」人工确认`,
    );
  },

  /**
   * 8.3-11 拖放。CDP 的 Input.dispatchDragEvent 直接交给渲染进程，绕过了系统的 IDropTarget（Tauri 原生拖放
   * 截走的正是这一层），所以「从资源管理器拖进来」只能人工确认；这里验页面和导航策略：整窗拖入、
   * 没有拖放区的地方不跳转（DesktopBridge 守卫）、file: 导航被壳拒绝。
   * 真实拖动时 dragover 约 50ms 一拍，所以要连发几拍再松手，否则 drop 会被渲染进程当成「没人接」丢掉。
   */
  async dragDrop() {
    const cdp = await mainPage();
    const photo = { items: [], files: [fixture("photo.jpg")], dragOperationsMask: 1 | 2 | 16 };
    const dropOn = async (selector) => {
      const { x, y } = await cdp.eval(`(() => {
        const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      })()`);
      await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", x, y, data: photo });
      for (let i = 0; i < 4; i += 1) {
        await sleep(50);
        await cdp.send("Input.dispatchDragEvent", { type: "dragOver", x, y, data: photo });
      }
      await cdp.send("Input.dispatchDragEvent", { type: "drop", x, y, data: photo });
    };

    // 整窗拖入：拖到工程记录水印的标题上（不在预览框里）也能添加
    await goto(cdp, "/tool/construction-watermark");
    await dropOn("h1");
    const added = await waitFor(
      () => cdp.eval(`document.querySelectorAll("button[aria-pressed] > img").length === 1`),
      {
        label: "缩略图",
        timeout: 10000,
      },
    ).catch(() => false);

    // 守卫：没有拖放区的页面上松手，窗口不跳转
    await goto(cdp, "/tool");
    await dropOn("section h2");
    await sleep(1500);
    const guarded = await cdp.eval("location.href");

    // 壳拒绝 file: 导航：直接 Page.navigate 一次；再绕过守卫拖放一次（WebView2 默认会把窗口导航到拖进来的文件）
    const requested = [];
    cdp.on("Page.frameRequestedNavigation", (p) => requested.push(p.url));
    await cdp
      .send("Page.navigate", { url: `file:///${fixture("photo.jpg").replace(/\\/g, "/")}` })
      .catch(() => undefined);
    await sleep(1500);
    const afterNavigate = await cdp.eval("location.href");
    await cdp.eval(
      `["dragover", "drop"].forEach((t) => window.addEventListener(t, (e) => e.stopImmediatePropagation(), true)), true`,
    );
    await dropOn("section h2");
    await sleep(2000);
    const afterBypass = await cdp.eval("location.href");
    cdp.close();

    record("拖放：整窗拖入", Boolean(added), "照片拖到工程记录水印的标题上（预览框外）");
    record("拖放：无拖放区不跳转", guarded === `${ORIGIN}/tool`, `松手后 ${guarded}`);
    record(
      "拖放：壳拒绝 file: 导航",
      afterNavigate.startsWith(ORIGIN) && afterBypass.startsWith(ORIGIN),
      `Page.navigate 后 ${afterNavigate}；绕过守卫拖放后 ${afterBypass}；页面发起的导航请求：${requested.join(" ") || "无"}`,
    );
    record(
      "拖放：从资源管理器拖入",
      "manual",
      "CDP 绕过了系统拖放层：在 Windows 桌面上从资源管理器把照片拖进工程记录水印任意位置、拖一次 css-effects 的阴影层排序，人工确认",
    );
  },
};

const wanted = process.argv.slice(2);
const unknown = wanted.filter((name) => !checks[name]);
if (unknown.length) throw new Error(`没有这些检查：${unknown.join("、")}`);
for (const [name, check] of Object.entries(checks)) {
  if (wanted.length && !wanted.includes(name)) continue;
  try {
    await check();
  } catch (error) {
    record(name, false, `异常：${error.message}`);
  }
}
if (downloads.length) console.log(`\n下载事件：${JSON.stringify(downloads)}`);
browser?.close();
writeFileSync(path.join(here, `results-${Date.now()}.json`), JSON.stringify({ results, downloads }, null, 2));
process.exit(0);
