// 拖拽时间的帧率实测（方案 §9：2560×1440 下不低于 50fps、无超过 32ms 的长帧）。
//
// 为什么必须单独测这一项：拖天体/拖时间胶囊会让整片地表重新上色，而体素场景的
// 光栅面积在 2K/4K 上是满屏的。这不是动画开销，是**重绘**开销，帧率图表里看不出来，
// 只能真的拖一遍数帧。
//
// 用法（先起 dev server 或 next start）：
//   node scripts/sky-perf.mjs --base http://127.0.0.1:3100 --scene ocean --viewport 2560x1440
//
// 手法：CDP 直接派发 pointer 事件拖动右下角的时间胶囊（role="slider"），
// 页内用 rAF 记录每一帧的间隔。用真实手势而不是直接调 scrubTo，是因为要连
// React 状态更新、CSS 变量下发、浏览器重绘一起算进去。

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[argv[i].slice(2)] = "1";
    else {
      out[argv[i].slice(2)] = next;
      i++;
    }
  }
  return out;
}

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

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === undefined) return;
      const slot = this.pending.get(msg.id);
      if (!slot) return;
      this.pending.delete(msg.id);
      if (msg.error) slot.reject(new Error(msg.error.message));
      else slot.resolve(msg.result);
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((ok, fail) => {
      ws.addEventListener("open", ok, { once: true });
      ws.addEventListener("error", () => fail(new Error("CDP 连接失败")), { once: true });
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
  close() {
    this.ws.close();
  }
}

/** 页内帧计时器。挂在 window 上，拖完再取回来 */
const FRAME_RECORDER = `(() => {
  window.__skyFrames = [];
  let last = performance.now();
  const tick = (now) => {
    window.__skyFrames.push(now - last);
    last = now;
    window.__skyRaf = requestAnimationFrame(tick);
  };
  window.__skyRaf = requestAnimationFrame(tick);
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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const base = (args.base ?? "http://127.0.0.1:3100").replace(/\/$/, "");
  const scene = args.scene ?? "ocean";
  const [w, h] = (args.viewport ?? "2560x1440").split("x").map(Number);
  const steps = Number(args.steps ?? 90);

  const port = await freePort();
  // 独立 profile：不给的话 headless 会去抢用户日常 Chrome 已锁住的默认 profile，
  // 进程起得来但 Target.createTarget 永不返回（与 sky-shot.mjs 同一个坑）
  const profileDir = await mkdtemp(join(tmpdir(), "sky-perf-profile-"));
  const child = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--remote-allow-origins=*",
      "--hide-scrollbars",
      "--no-first-run",
      // 不加这三条，headless 的 rAF 会被挂起，帧数直接是 0
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
      "about:blank",
    ],
    { env: { ...process.env, TZ: args.tz ?? "Asia/Shanghai" }, stdio: "ignore" },
  );

  let cdp;
  try {
    const deadline = Date.now() + 20_000;
    let version;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (res.ok) {
          version = await res.json();
          break;
        }
      } catch {
        // 还没起来
      }
      await sleep(150);
    }
    if (!version) throw new Error("Chrome 启动超时");

    cdp = await Cdp.connect(version.webSocketDebuggerUrl);
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: `try { localStorage.setItem("pwaPromptClosed", "true"); } catch {}` },
      sessionId,
    );
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width: w, height: h, deviceScaleFactor: 1, mobile: false },
      sessionId,
    );

    await cdp.send("Page.navigate", { url: `${base}/?scene=${scene}` }, sessionId);

    // 等场景挂上
    const ready = Date.now() + 20_000;
    let box = null;
    while (Date.now() < ready) {
      box = await evaluate(
        cdp,
        sessionId,
        `(() => {
          const el = document.querySelector('[role="slider"][aria-valuetext]');
          if (!el || !document.querySelector('[data-scene-root]')) return null;
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`,
      );
      if (box) break;
      await sleep(150);
    }
    if (!box) throw new Error("时间胶囊没出现，场景可能没挂载");

    await evaluate(cdp, sessionId, FRAME_RECORDER);
    await sleep(400);
    await evaluate(cdp, sessionId, "window.__skyFrames.length = 0");

    // 按住胶囊，来回横拖：一次完整拖拽会走遍全天的光照，最吃重绘
    const press = (type, x, y) =>
      cdp.send(
        "Input.dispatchMouseEvent",
        { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 },
        sessionId,
      );

    await press("mousePressed", box.x, box.y);
    for (let i = 0; i < steps; i++) {
      const dx = Math.sin((i / steps) * Math.PI * 2) * 260;
      await press("mouseMoved", box.x + dx, box.y);
      await sleep(16);
    }
    await press("mouseReleased", box.x, box.y);
    await sleep(200);

    const frames = await evaluate(cdp, sessionId, "window.__skyFrames.slice()");
    await evaluate(cdp, sessionId, "cancelAnimationFrame(window.__skyRaf)");

    if (!frames?.length) throw new Error("没采到帧，检查 headless 的 rAF 是否被挂起");

    const sorted = [...frames].sort((a, b) => a - b);
    const avg = frames.reduce((s, v) => s + v, 0) / frames.length;
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const worst = sorted[sorted.length - 1];
    const long = frames.filter((v) => v > 32).length;

    console.log(`视口 ${w}×${h} · 场景 ${scene} · 采样 ${frames.length} 帧`);
    console.log(`  平均 ${(1000 / avg).toFixed(1)} fps（${avg.toFixed(1)} ms）`);
    console.log(`  p95  ${p95.toFixed(1)} ms`);
    console.log(`  最长 ${worst.toFixed(1)} ms`);
    console.log(`  >32ms 长帧 ${long} 帧（${((long / frames.length) * 100).toFixed(1)}%）`);
    // 长帧出现在**哪一帧**往往直接指认原因：落在开头是着色器编译，
    // 落在结尾是松手那一下的结算，散落在中间才是真的渲染吃不消
    if (long) {
      const where = frames
        .map((v, i) => (v > 32 ? `#${i}/${frames.length}(${v.toFixed(0)}ms)` : null))
        .filter(Boolean)
        .slice(0, 6)
        .join(" ");
      console.log(`  长帧位置 ${where}`);
    }

    const pass = 1000 / avg >= 50 && long === 0;
    console.log(pass ? "\n✓ 达标（§9：≥50fps 且无 >32ms 长帧）" : "\n✗ 未达标（§9：≥50fps 且无 >32ms 长帧）");
    if (!pass) process.exitCode = 1;
  } finally {
    cdp?.close();
    child.kill("SIGKILL");
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(`✗ ${err.message}`);
  process.exit(1);
});
