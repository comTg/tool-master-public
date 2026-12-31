import type { Args, AssetProgress, OpName, Response, Result } from "./protocol";

/** 引擎 Worker 的类型化 RPC 封装。调用按发出顺序执行。 */
export class Kernel {
  private worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "pdf-editor" });
  private seq = 0;
  private waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  private listeners = new Set<(a: AssetProgress) => void>();

  constructor() {
    this.worker.onmessage = (e: MessageEvent<Response | { asset: AssetProgress }>) => {
      const m = e.data;
      if ("asset" in m) {
        for (const l of this.listeners) l(m.asset);
        return;
      }
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      if (m.ok) w.resolve(m.result as never);
      else w.reject(new Error(m.error));
    };
    this.worker.onerror = (e) => {
      const err = new Error(e.message || "引擎 Worker 启动失败");
      for (const w of this.waiting.values()) w.reject(err);
      this.waiting.clear();
    };
  }

  call<K extends OpName>(op: K, args: Args<K>): Promise<Result<K>> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as never, reject });
      this.worker.postMessage({ id, op, args });
    });
  }

  /** 字体这类大资源的下载进度；返回取消订阅的函数 */
  onAsset(fn: (a: AssetProgress) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** 收掉 Worker；还在路上的调用不会再有结果 */
  dispose() {
    this.worker.terminate();
    this.waiting.clear();
    this.listeners.clear();
  }
}
