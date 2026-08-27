// 首页天空场景的验收截图工具（方案阶段 0 · VOX-00）。
//
// 用系统 Chrome + 原生 CDP，零依赖（Node 22 自带 WebSocket）。之所以不用
// puppeteer/playwright：本仓库不该为了美术验收多背一个几百 MB 的浏览器下载。
//
// 用法：
//   node scripts/sky-shot.mjs --group baseline
//   node scripts/sky-shot.mjs --group A,E --out docs/assets/voxel-shots/vox02
//   node scripts/sky-shot.mjs --scenes ocean --times 13:53,18:17,00:00 --viewport 2048x1029@1
//   node scripts/sky-shot.mjs --group A --no-webgl        # 验 §5.4 的 SVG 回落
//   node scripts/sky-shot.mjs --scenes ocean --motion no-preference   # 显式模拟常规动效模式
//
// 前提：先起 dev server（`npx next dev -p 3100`，绕开 pnpm dev 的资产脚本）。
//
// headless Chrome 的三个已知坑都在这里处理掉了：
//   1. 默认 document.hidden=true，rAF 与定时器全挂起 → 加 --disable-*-backgrounding 三件套；
//      否则依赖 rAF 的首帧淡入会停在兜底渐变上，拍到的是一张纯渐变。
//   2. 首页底部的 PWA「安装应用」横幅会盖住右下角 → 预置 localStorage 关掉它。
//   3. 同一 target 只允许一个 debugger，脚本结束必须关掉 WS 并杀掉浏览器进程，
//      否则下次连接会一直挂着。
//
// 另一条不是坑但必须知道：**headless Chrome 默认就报 prefers-reduced-motion: reduce**。
// 因此这里拍到的 WebGL 场景一律是静帧（海浪不动），这正是逐像素可重现所需要的，
// 但不要据此判断"动效没实现"——要验动效得显式模拟 no-preference。

import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// ---------------------------------------------------------------------------
// 验收矩阵（方案 §11.1）
// ---------------------------------------------------------------------------

const ALL_SCENES = ["ocean", "snow", "glacier", "grassland", "desert", "forest", "city", "cloudsea"];

/**
 * 日期必须钉死。月相按日期变，夜间截图不锁日期，两周后重跑得到的是另一轮月亮，
 * 阶段 6 的前后对比就废了。
 */
const PINNED_DATE = "2026-08-25";

const VIEWPORTS = {
  2048: { width: 2048, height: 1029, dpr: 1, mobile: false },
  2560: { width: 2560, height: 1440, dpr: 1, mobile: false },
  3840: { width: 3840, height: 2160, dpr: 1, mobile: false },
  3440: { width: 3440, height: 1440, dpr: 1, mobile: false },
  1440: { width: 1440, height: 720, dpr: 1, mobile: false },
  390: { width: 390, height: 844, dpr: 3, mobile: true },
  414: { width: 414, height: 896, dpr: 3, mobile: true },
};

const GROUPS = {
  A: { scenes: ALL_SCENES, times: ["13:53"], viewport: "2048" },
  B: { scenes: ["ocean", "snow", "forest", "city"], times: ["18:17"], viewport: "2048" },
  C: { scenes: ["ocean", "glacier", "grassland", "city"], times: ["00:00"], viewport: "2048" },
  D: { scenes: ["ocean", "cloudsea"], times: ["05:30"], viewport: "2048" },
  E: { scenes: ["ocean", "snow", "forest", "city"], times: ["13:53", "18:17"], viewport: "390" },
  F: { scenes: ["ocean", "city"], times: ["00:00"], viewport: "390" },
  G: { scenes: ALL_SCENES, times: ["13:53"], viewport: "2560" },
  H: { scenes: ["ocean", "snow", "city"], times: ["13:53", "00:00"], viewport: "3840" },
  I: { scenes: ["ocean", "cloudsea"], times: ["13:53"], viewport: "3440" },
  // 阶段 0 的基线：八个场景 × 四个时刻 × 桌面基准视口
  baseline: { scenes: ALL_SCENES, times: ["13:53", "18:17", "00:00", "05:30"], viewport: "2048" },
  // 阶段 2 大海金标准的自查集：桌面 + 移动 × 正午/黄昏/夜间
  vox02: { scenes: ["ocean"], times: ["13:53", "18:17", "00:00", "05:30"], viewport: "2048" },
  "vox02-mobile": { scenes: ["ocean"], times: ["13:53", "18:17", "00:00"], viewport: "390" },
  "vox02-4k": { scenes: ["ocean"], times: ["13:53", "00:00"], viewport: "3840" },
  "vox02-ultrawide": { scenes: ["ocean"], times: ["13:53"], viewport: "3440" },
};

const CHROME = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// ---------------------------------------------------------------------------
// 参数
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      out[key.slice(2)] = "1";
    } else {
      out[key.slice(2)] = next;
      i++;
    }
  }
  return out;
}

/** "2048x1029@2" → 视口描述；也接受 VIEWPORTS 里的预设 key */
function resolveViewport(spec) {
  if (VIEWPORTS[spec]) return VIEWPORTS[spec];
  const m = /^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?$/.exec(spec);
  if (!m) throw new Error(`无法识别的视口：${spec}`);
  const [, w, h, dpr] = m;
  return { width: Number(w), height: Number(h), dpr: Number(dpr ?? 1), mobile: Number(w) < 768 };
}

function buildShots(args) {
  const shots = [];
  const push = (label, scene, time, viewport) => {
    shots.push({ label, scene, time, viewport: resolveViewport(viewport) });
  };

  if (args.scenes || args.times || args.viewport) {
    const scenes = (args.scenes ?? ALL_SCENES.join(",")).split(",");
    const times = (args.times ?? "13:53").split(",");
    const viewport = args.viewport ?? "2048";
    for (const scene of scenes) for (const time of times) push("custom", scene, time, viewport);
    return shots;
  }

  for (const name of (args.group ?? "baseline").split(",")) {
    const group = GROUPS[name];
    if (!group) throw new Error(`未知分组：${name}（可用：${Object.keys(GROUPS).join(", ")}）`);
    for (const scene of group.scenes) for (const time of group.times) push(name, scene, time, group.viewport);
  }
  return shots;
}

// ---------------------------------------------------------------------------
// 极简 CDP 客户端
// ---------------------------------------------------------------------------

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== undefined) {
        const slot = this.pending.get(msg.id);
        if (!slot) return;
        this.pending.delete(msg.id);
        if (msg.error) slot.reject(new Error(`${msg.error.message} (${JSON.stringify(msg.error.data ?? null)})`));
        else slot.resolve(msg.result);
        return;
      }
      for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params);
    });
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((ok, fail) => {
      ws.addEventListener("open", ok, { once: true });
      ws.addEventListener("error", () => fail(new Error(`CDP 连接失败：${url}`)), { once: true });
    });
    return new Cdp(ws);
  }

  send(method, params, sessionId) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params ?? {}, sessionId }));
    });
  }

  on(method, fn) {
    const list = this.listeners.get(method) ?? [];
    list.push(fn);
    this.listeners.set(method, list);
    return () =>
      this.listeners.set(
        method,
        (this.listeners.get(method) ?? []).filter((f) => f !== fn),
      );
  }

  once(method, predicate = () => true) {
    return new Promise((resolve) => {
      const off = this.on(method, (params) => {
        if (!predicate(params)) return;
        off();
        resolve(params);
      });
    });
  }

  close() {
    this.ws.close();
  }
}

// ---------------------------------------------------------------------------
// 浏览器
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  return new Promise((ok, fail) => {
    const srv = createServer();
    srv.on("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => ok(port));
    });
  });
}

async function launchChrome(port, timezone, { noWebgl = false } = {}) {
  // 坑 ④：必须给独立的 user-data-dir。不给的话 headless 会去开默认 profile，
  // 而用户日常那个 Chrome 正开着、profile 被锁——进程起得来、/json/version 也通，
  // 但 Target.createTarget 永远不返回，表现为脚本静默挂死。
  const profileDir = await mkdtemp(join(tmpdir(), "sky-shot-profile-"));
  const child = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--remote-allow-origins=*",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      // 坑 ①：不加这三条，headless 页面的 document.hidden 恒为 true，
      // rAF 与定时器全挂起，依赖它们的天体位置与首帧淡入永远不会走完
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
      // §11.2 的回落验收：关掉 WebGL 后场景必须仍能出图
      ...(noWebgl ? ["--disable-3d-apis"] : []),
      "about:blank",
    ],
    { env: { ...process.env, TZ: timezone }, stdio: ["ignore", "ignore", "pipe"] },
  );

  let stderr = "";
  child.stderr.on("data", (b) => {
    stderr += b.toString();
  });

  // 等 /json/version 就绪
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return { child, profileDir, version: await res.json() };
    } catch {
      // 还没起来
    }
    await sleep(150);
  }
  child.kill("SIGKILL");
  throw new Error(`Chrome 启动超时。stderr:\n${stderr.slice(-800)}`);
}

// ---------------------------------------------------------------------------
// 页内探针
// ---------------------------------------------------------------------------

/**
 * document-start 注入。两件事都必须赶在页面自己动起来之前：
 *
 * 1. 坑 ②：PWA「安装应用」横幅会盖住右下角的场景切换器与时间胶囊。
 *    预置它的关闭标记，页面根本不会渲染出来，比截图后再删节点稳。
 *
 * 2. 相位冻结。`?freeze=1` 走的是 React effect，落地时间在水合之后，而 SSR 出来的
 *    元素（比如 Hero 底部那枚 animate-bounce 箭头）在解析完就开始动了——
 *    等 effect 再暂停，暂停到的是一个随机相位，两次截图会差几十个像素。
 *    这条规则在 documentElement 一出现就挂上，所有动画都被钉在第 0 帧。
 *    产品侧的 data-sky-freeze 保留给「人手打开这个 URL 看一眼」的场景。
 */
const BOOT_SCRIPT = `(() => {
  try { localStorage.setItem("pwaPromptClosed", "true"); } catch {}
  const css = "*,*::before,*::after{animation-play-state:paused!important;transition:none!important}";
  const install = () => {
    if (!document.documentElement) return false;
    const style = document.createElement("style");
    style.setAttribute("data-sky-shot-freeze", "1");
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
    return true;
  };
  if (!install()) {
    const obs = new MutationObserver(() => { if (install()) obs.disconnect(); });
    obs.observe(document, { childList: true, subtree: true });
  }
})()`;

/**
 * 在页面里等场景真正落位。
 *
 * 只等 DOM 出现是不够的：挂载后会先闪过一帧「实时时刻」，随后 effect 才把
 * 预览时刻写进去，早按一帧快门拍到的是当前真实天色。因此这里比对 data-sky-clock。
 */
const READY_PROBE = (expectedClock) => `(() => {
  const root = document.querySelector("[data-sky-scene]");
  if (!root) return { ok: false, why: "no-root" };
  const clock = root.dataset.skyClock;
  if (clock !== ${JSON.stringify(expectedClock)}) return { ok: false, why: "clock:" + clock };
  const stage = root.querySelector("[data-scene-root]");
  if (!stage) return { ok: false, why: "no-stage" };
  return { ok: true, scene: root.dataset.skyScene, phase: root.dataset.skyPhase };
})()`;

const METRICS_PROBE = `(() => {
  const root = document.querySelector("[data-sky-scene]");
  const stage = root && root.querySelector("[data-scene-root]");
  const doc = document.documentElement;
  // WebGL 场景的预算读数（§9）。SVG 场景没有这个全局，取到 null 即可
  const b = window.__voxelBudget;
  return {
    drawCalls: b ? b.drawCalls : null,
    instances: b ? b.instances : null,
    scene: root ? root.dataset.skyScene : null,
    phase: root ? root.dataset.skyPhase : null,
    clock: root ? root.dataset.skyClock : null,
    stageKind: stage ? stage.dataset.sceneRoot : null,
    nodes: stage ? stage.querySelectorAll("*").length : null,
    scrollWidth: doc.scrollWidth,
    clientWidth: doc.clientWidth,
    overflow: doc.scrollWidth > doc.clientWidth,
  };
})()`;

async function evaluate(cdp, session, expression) {
  const { result, exceptionDetails } = await cdp.send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    session,
  );
  if (exceptionDetails) throw new Error(exceptionDetails.text ?? "页内求值失败");
  return result.value;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const base = (args.base ?? "http://127.0.0.1:3100").replace(/\/$/, "");
  const date = args.date ?? PINNED_DATE;
  const timezone = args.tz ?? "Asia/Shanghai";
  const outDir = resolve(process.cwd(), args.out ?? "docs/assets/voxel-shots/baseline");
  const shots = buildShots(args);

  // dev server 探活。少了这一步失败信息会变成一堆 CDP 超时，看不出真正原因
  try {
    const res = await fetch(base, { method: "HEAD" });
    if (!res.ok) throw new Error(String(res.status));
  } catch (err) {
    throw new Error(`连不上 ${base}（${err.message}）。先起 dev server：npx next dev -p 3100`);
  }

  await mkdir(outDir, { recursive: true });
  console.log(`▸ ${shots.length} 张截图 → ${outDir}`);

  // 先落在系统临时目录，整批跑完再搬进 outDir。
  //
  // 这不是洁癖：outDir 通常在项目里，而 next dev 监听整个项目根目录。边截图边写文件
  // 会触发 HMR，页面在轮询到一半时被重载，React 树连同 data-sky-scene 一起消失，
  // 表现为「场景未就绪(no-root)」——第一版就是这么在第 4 张稳定翻车的。
  const stageDir = await mkdtemp(join(tmpdir(), "sky-shot-"));

  const port = await freePort();
  const { child, profileDir } = await launchChrome(port, timezone, { noWebgl: args["no-webgl"] === "1" });
  let cdp;
  const metrics = [];

  try {
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    cdp = await Cdp.connect(webSocketDebuggerUrl);

    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });

    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: BOOT_SCRIPT }, sessionId);

    for (const [i, shot] of shots.entries()) {
      const { scene, time, viewport } = shot;
      const url = `${base}/?skyTime=${encodeURIComponent(`${date}T${time}`)}&scene=${scene}&freeze=1`;

      /**
       * §11.2 的动效验收：**headless Chrome 默认就报 prefers-reduced-motion: reduce**，
       * 不模拟的话"常规模式"那一趟测的其实还是减少动效。
       *
       * 必须走 CDP 的 setEmulatedMedia，而且要在导航**之前**设好。
       * 命令行那个 `--force-prefers-reduced-motion` 开关试过——Chrome 静默忽略，
       * 两趟都报 reduce，于是"动效没在跑"会被误判成通过。
       */
      if (args.motion) {
        await cdp.send(
          "Emulation.setEmulatedMedia",
          { features: [{ name: "prefers-reduced-motion", value: args.motion }] },
          sessionId,
        );
      }

      await cdp.send(
        "Emulation.setDeviceMetricsOverride",
        {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: viewport.dpr,
          mobile: viewport.mobile,
        },
        sessionId,
      );

      const loaded = cdp.once("Page.loadEventFired");
      await cdp.send("Page.navigate", { url }, sessionId);
      await loaded;

      // 等时刻落位
      const deadline = Date.now() + 15_000;
      let ready = null;
      while (Date.now() < deadline) {
        ready = await evaluate(cdp, sessionId, READY_PROBE(time));
        if (ready?.ok) break;
        await sleep(120);
      }
      if (!ready?.ok) throw new Error(`${scene}@${time} 场景未就绪（${ready?.why ?? "unknown"}）`);

      // 冻结后仍要给合成器一点时间把这一帧画完
      await sleep(250);

      const measured = await evaluate(cdp, sessionId, METRICS_PROBE);
      const name = `${shot.label}_${scene}_${time.replace(":", "")}_${viewport.width}x${viewport.height}@${viewport.dpr}x`;
      const { data } = await cdp.send(
        "Page.captureScreenshot",
        { format: "png", captureBeyondViewport: false },
        sessionId,
      );
      await writeFile(join(stageDir, `${name}.png`), Buffer.from(data, "base64"));

      metrics.push({ name, scene, time, viewport, ...measured });
      const flag = measured.overflow ? " ⚠ 横向溢出" : "";
      const budgetNote = measured.drawCalls != null ? `  draw ${measured.drawCalls} · 实例 ${measured.instances}` : "";
      console.log(
        `  [${i + 1}/${shots.length}] ${name}  节点 ${measured.nodes ?? "?"} (${measured.stageKind ?? "-"})${budgetNote}${flag}`,
      );
    }

    await writeFile(join(stageDir, "metrics.json"), `${JSON.stringify({ date, timezone, base, metrics }, null, 2)}\n`);
  } finally {
    // 坑 ③：不显式关 WS 并杀进程，后续连接会全部挂起
    cdp?.close();
    child.kill("SIGKILL");
    // 清 profile 必须吞异常：SIGKILL 之后 Chrome 的子进程还可能在往里写，
    // 此时 rmdir 会 ENOTEMPTY。为了一个临时目录把整批截图判失败不值得
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }

  // copyFile 而不是 rename：临时目录在系统盘，项目可能在另一块卷上，跨设备 rename 会 EXDEV
  for (const file of await readdir(stageDir)) {
    await copyFile(join(stageDir, file), resolve(outDir, file));
  }
  await rm(stageDir, { recursive: true, force: true });

  const overflowing = metrics.filter((m) => m.overflow);
  const budget = metrics.filter((m) => (m.nodes ?? 0) > 1200);
  const overDraw = metrics.filter((m) => (m.drawCalls ?? 0) > 8);
  const overInst = metrics.filter((m) => (m.instances ?? 0) > 60000);
  console.log(`\n✓ 完成。metrics.json 已写入 ${outDir}`);
  if (overflowing.length)
    console.log(`⚠ 横向溢出 ${overflowing.length} 项：${overflowing.map((m) => m.name).join(", ")}`);
  if (budget.length)
    console.log(`⚠ 节点超 1200 的 ${budget.length} 项：${budget.map((m) => `${m.name}=${m.nodes}`).join(", ")}`);
  if (overDraw.length)
    console.log(
      `⚠ draw call 超 8 的 ${overDraw.length} 项：${overDraw.map((m) => `${m.name}=${m.drawCalls}`).join(", ")}`,
    );
  if (overInst.length)
    console.log(
      `⚠ 实例超 60000 的 ${overInst.length} 项：${overInst.map((m) => `${m.name}=${m.instances}`).join(", ")}`,
    );
}

main().catch((err) => {
  console.error(`✗ ${err.message}`);
  process.exit(1);
});
