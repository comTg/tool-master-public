// 去水印引擎：管住 Worker 生命周期、模型下载与会话复用，向 UI 暴露「准备 → 修复」两步。
//
// 同一时刻只跑一次修复（UI 上按钮会禁用），所以用一个 pending 回调就够，不需要请求队列。
// 结构与 bg-removal-engine.ts 逐行对应；差异只在单模型（无 modelId）与双输入张量的 transfer。

import {
  type DownloadProgress,
  type InpaintBackend,
  ORT_RUNTIME_URL,
  ORT_WASM_BASE,
  fetchInpaintModel,
  supportsWebGpu,
} from "./inpaint";
import { InpaintRuntime, toRuntimeMessage } from "./inpaint-runtime";

/** 推理 Worker 的地址（手写 ESM，见 public/inpaint-worker.mjs）。 */
const WORKER_URL = "/inpaint-worker.mjs";

type InpaintWorkerRequest =
  | { type: "init"; runtimeUrl: string; wasmBase: string; backend: InpaintBackend; model: ArrayBuffer }
  | { type: "run"; image: Uint8Array; mask: Uint8Array; width: number; height: number };

type InpaintWorkerResponse =
  | { type: "ready"; backend: InpaintBackend }
  | { type: "result"; image: Uint8Array; width: number; height: number; elapsedMs: number }
  | { type: "error"; message: string };

export interface InpaintResult {
  image: Uint8Array;
  width: number;
  height: number;
  elapsedMs: number;
}

export interface PrepareProgress {
  stage: "download" | "init";
  loaded?: number;
  total?: number;
}

export class Inpainter {
  private worker: Worker | null = null;
  private fallback: InpaintRuntime | null = null;
  /** 已就绪的会话后端（单模型，会话标识退化为后端名），用于避免重复建会话 */
  private readyKey: InpaintBackend | null = null;
  private backend: InpaintBackend = "wasm";
  private pending: { resolve: (value: never) => void; reject: (error: Error) => void } | null = null;

  /** 实际生效的后端（WebGPU 建会话失败会被回退成 wasm）。 */
  get activeBackend(): InpaintBackend {
    return this.backend;
  }

  /** 推理是否跑在 Worker 里（false 表示回退到主线程，处理期间页面会卡顿）。 */
  get inWorker(): boolean {
    return this.worker !== null;
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (this.fallback) return null; // 已经确认过 Worker 不可用
    try {
      const worker = new Worker(WORKER_URL, { type: "module" });
      worker.onmessage = (event: MessageEvent<InpaintWorkerResponse>) => {
        const pending = this.pending;
        this.pending = null;
        if (!pending) return;
        if (event.data.type === "error") pending.reject(new Error(event.data.message));
        else pending.resolve(event.data as never);
      };
      worker.onerror = (event) => {
        const pending = this.pending;
        this.pending = null;
        pending?.reject(new Error(event.message || "推理线程异常退出"));
      };
      this.worker = worker;
      return worker;
    } catch {
      // 不支持 module worker 的浏览器：退回主线程执行
      this.fallback = new InpaintRuntime();
      return null;
    }
  }

  private send<T extends InpaintWorkerResponse>(
    worker: Worker,
    message: InpaintWorkerRequest,
    transfer: Transferable[],
    timeoutMs: number,
    label: string,
  ) {
    return new Promise<T>((resolve, reject) => {
      // ORT 在个别失败场景（例如运行时资源 404）既不 reject 也不回消息，
      // 不加超时就会表现为界面一直转圈。宁可报错让用户重试。
      const timer = setTimeout(() => {
        this.pending = null;
        reject(new Error(`${label}超时，请重试或关闭 WebGPU 后再试`));
      }, timeoutMs);
      this.pending = {
        resolve: ((value: never) => {
          clearTimeout(timer);
          resolve(value);
        }) as (value: never) => void,
        reject: (error: Error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      worker.postMessage(message, transfer);
    });
  }

  /**
   * 确保会话就绪：按需下载权重（带进度）→ 建会话。
   * 同一后端重复调用会直接返回，不会重复下载或重建。
   */
  async prepare(preferWebGpu: boolean, onProgress?: (progress: PrepareProgress) => void): Promise<InpaintBackend> {
    const requested: InpaintBackend = preferWebGpu && supportsWebGpu() ? "webgpu" : "wasm";
    if (this.readyKey === requested) return this.backend;

    const loadModel = () =>
      fetchInpaintModel((progress: DownloadProgress) =>
        onProgress?.({ stage: "download", loaded: progress.loaded, total: progress.total }),
      );
    // Worker 路径要用的绝对地址（Worker 里 import() 相对路径的基准是 Worker 自身，绝对化最省心）
    const runtimeUrl = new URL(ORT_RUNTIME_URL, location.href).href;
    const wasmBase = new URL(ORT_WASM_BASE, location.href).href;

    let model = await loadModel();
    onProgress?.({ stage: "init" });

    const worker = this.ensureWorker();
    if (worker) {
      try {
        const ready = await this.send<Extract<InpaintWorkerResponse, { type: "ready" }>>(
          worker,
          { type: "init", runtimeUrl, wasmBase, backend: requested, model },
          [model],
          120_000,
          "初始化推理引擎",
        );
        this.backend = ready.backend;
        this.readyKey = requested;
        return this.backend;
      } catch {
        // Worker 起不来（脚本 404、浏览器不支持模块 Worker 等）就退回主线程，
        // 代价是处理期间页面会卡顿，但总比工具直接不可用强。
        worker.terminate();
        this.worker = null;
        this.pending = null;
        model = await loadModel(); // 上一份 ArrayBuffer 已经被 transfer 掉了
      }
    }

    this.fallback ??= new InpaintRuntime();
    try {
      this.backend = await this.fallback.init(runtimeUrl, wasmBase, requested, model);
    } catch (error) {
      this.readyKey = null;
      throw new Error(toRuntimeMessage(error));
    }
    this.readyKey = requested;
    return this.backend;
  }

  /** 跑一次修复。image / mask 都会被转移给 Worker，调用方不要再复用这两个入参。 */
  async inpaint(image: Uint8Array, mask: Uint8Array, width: number, height: number): Promise<InpaintResult> {
    if (!this.readyKey) throw new Error("推理会话尚未就绪");
    if (this.worker) {
      const result = await this.send<Extract<InpaintWorkerResponse, { type: "result" }>>(
        this.worker,
        { type: "run", image, mask, width, height },
        [image.buffer, mask.buffer],
        600_000,
        "修复",
      );
      return { image: result.image, width: result.width, height: result.height, elapsedMs: result.elapsedMs };
    }
    if (!this.fallback) throw new Error("推理会话尚未就绪");
    return this.fallback.run(image, mask, width, height);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.fallback?.dispose();
    this.fallback = null;
    this.readyKey = null;
    this.pending = null;
  }
}
