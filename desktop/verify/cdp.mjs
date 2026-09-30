// 零依赖 CDP 客户端（Node 22 自带 WebSocket），经 SSH 隧道驱动 151 上 WebView2 的远程调试端口。
// 坑见 memory「tool-master 验证与 e2e 测试要点」：合成点击要带 buttons 位掩码、先 mouseMoved；
// 水合抢跑要「点完回读状态，没反应再点」。

export const PORT = Number(process.env.CDP_PORT ?? 19222);

export async function listTargets() {
  const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return response.json();
}

export async function browserWsUrl() {
  const response = await fetch(`http://127.0.0.1:${PORT}/json/version`);
  return (await response.json()).webSocketDebuggerUrl;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitFor(check, { timeout = 30000, interval = 250, label = "条件" } = {}) {
  const started = Date.now();
  let last;
  for (;;) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    if (Date.now() - started > timeout)
      throw new Error(`等待 ${label} 超时（${timeout}ms），最后结果：${last?.message ?? JSON.stringify(last)}`);
    await sleep(interval);
  }
}

export class Cdp {
  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.onopen = () => resolve(new Cdp(ws));
      ws.onerror = (event) => reject(new Error(`CDP 连接失败：${event.message ?? url}`));
    });
  }

  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (!pending) return;
        if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
        else pending.resolve(message.result);
        return;
      }
      for (const listener of this.listeners.get(message.method) ?? []) listener(message.params, message.sessionId);
    };
  }

  send(method, params, sessionId) {
    const id = ++this.seq;
    const payload = { id, method, params: params ?? {} };
    this.ws.send(JSON.stringify(sessionId ? { ...payload, sessionId } : payload));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(listener);
  }

  async eval(expression, { awaitPromise = true } = {}) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  }

  /** 点击元素中心：先 mouseMoved，再带 buttons:1 的按下/抬起，否则 Chrome 不合成 click */
  async clickAt(x, y) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
  }

  /** 按选择器（或按文本）找到元素并点击其中心；返回是否找到 */
  async click(selector, { text, exact = false } = {}) {
    const match = exact
      ? `n.textContent.trim() === ${JSON.stringify(text)}`
      : `n.textContent.includes(${JSON.stringify(text)})`;
    const box = await this.eval(`(() => {
      const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const el = ${text ? `nodes.find((n) => ${match})` : "nodes[0]"};
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    if (!box) return false;
    await this.clickAt(box.x, box.y);
    return true;
  }

  async setFiles(selector, files) {
    const { root } = await this.send("DOM.getDocument", { depth: 1 });
    const { nodeId } = await this.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    if (!nodeId) throw new Error(`没找到 ${selector}`);
    await this.send("DOM.setFileInputFiles", { nodeId, files });
    // 水合抢跑时 onChange 可能还没挂上：补派发一次 change（input.files 已由 CDP 填好）
    // 有的页面选完文件就把文件框卸掉了，这时不用补
    await this.eval(
      `document.querySelector(${JSON.stringify(selector)})?.dispatchEvent(new Event("change", { bubbles: true }))`,
    );
  }

  async screenshot(file) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    const { writeFileSync } = await import("node:fs");
    writeFileSync(file, Buffer.from(data, "base64"));
  }

  close() {
    this.ws.close();
  }
}

/** 连上 URL 满足条件的第一个页面 target */
export async function connectPage(match = () => true, { timeout = 30000 } = {}) {
  const target = await waitFor(async () => (await listTargets()).find((t) => t.type === "page" && match(t.url)), {
    timeout,
    label: "页面 target",
  });
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  return { cdp, target };
}
