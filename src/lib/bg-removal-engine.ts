// 抠图引擎：管住 Worker 生命周期、模型下载与会话复用，向 UI 暴露「准备 → 推理」两步。
//
// 同一时刻只跑一次推理（UI 上按钮会禁用），所以用一个 pending 回调就够，不需要请求队列。

import {
  BG_MODELS,
  type BgBackend,
  type BgModelId,
  type DownloadProgress,
  ORT_RUNTIME_URL,
  ORT_WASM_BASE,
  fetchModel,
  supportsWebGpu,
} from "./bg-removal";
import { MattingRuntime, toRuntimeMessage } from "./bg-removal-runtime";

/** 推理 Worker 的地址（手写 ESM，见 public/bg-removal-worker.mjs）。 */
const WORKER_URL = "/bg-removal-worker.mjs";

type BgWorkerRequest =
  | { type: "init"; runtimeUrl: string; wasmBase: string; backend: BgBackend; model: ArrayBuffer }
  | { type: "run"; tensor: Float32Array; size: number };

type BgWorkerResponse =
  | { type: "ready"; backend: BgBackend }
  | { type: "result"; mask: Float32Array; size: number; elapsedMs: number }
  | { type: "error"; message: string };

export interface MattingResult {
  mask: Float32Array;
  size: number;
  elapsedMs: number;
}

export interface PrepareProgress {
  stage: "download" | "init";
  loaded?: number;
  total?: number;
}

export class BgRemover {
  private worker: Worker | null = null;
  private fallback: MattingRuntime | null = null;
  /** 已就绪的会话标识 `${modelId}:${backend}`，用于避免重复建会话 */
  private readyKey: string | null = null;
  private backend: BgBackend = "wasm";
  private pending: { resolve: (value: never) => void; reject: (error: Error) => void } | null = null;

  /** 实际生效的后端（WebGPU 建会话失败会被回退成 wasm）。 */
  get activeBackend(): BgBackend {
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
      worker.onmessage = (event: MessageEvent<BgWorkerResponse>) => {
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
      this.fallback = new MattingRuntime();
      return null;
    }
  }

  private send<T extends BgWorkerResponse>(
    worker: Worker,
    message: BgWorkerRequest,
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
   * 确保指定模型的会话就绪：按需下载权重（带进度）→ 建会话。
   * 同一模型 + 后端重复调用会直接返回，不会重复下载或重建。
   */
  async prepare(
    modelId: BgModelId,
    preferWebGpu: boolean,
    onProgress?: (progress: PrepareProgress) => void,
  ): Promise<BgBackend> {
    const requested: BgBackend = preferWebGpu && supportsWebGpu() ? "webgpu" : "wasm";
    const key = `${modelId}:${requested}`;
    if (this.readyKey === key) return this.backend;

    const spec = BG_MODELS[modelId];
    const loadModel = () =>
      fetchModel(spec, (progress: DownloadProgress) =>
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
        const ready = await this.send<Extract<BgWorkerResponse, { type: "ready" }>>(
          worker,
          { type: "init", runtimeUrl, wasmBase, backend: requested, model },
          [model],
          120_000,
          "初始化推理引擎",
        );
        this.backend = ready.backend;
        this.readyKey = key;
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

    this.fallback ??= new MattingRuntime();
    try {
      this.backend = await this.fallback.init(runtimeUrl, wasmBase, requested, model);
    } catch (error) {
      this.readyKey = null;
      throw new Error(toRuntimeMessage(error));
    }
    this.readyKey = key;
    return this.backend;
  }

  /** 跑一次推理。tensor 会被转移给 Worker，调用方不要再复用。 */
  async matte(tensor: Float32Array, size: number): Promise<MattingResult> {
    if (!this.readyKey) throw new Error("推理会话尚未就绪");
    if (this.worker) {
      const result = await this.send<Extract<BgWorkerResponse, { type: "result" }>>(
        this.worker,
        { type: "run", tensor, size },
        [tensor.buffer],
        600_000,
        "推理",
      );
      return { mask: result.mask, size: result.size, elapsedMs: result.elapsedMs };
    }
    if (!this.fallback) throw new Error("推理会话尚未就绪");
    return this.fallback.run(tensor, size);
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
