// ORT 会话的薄封装：加载运行时 → 建会话 → 跑推理。
// 不碰任何 DOM，因此主线程与 Worker 都能用（Worker 失败时主线程可原地回退）。

import type { InferenceSession, env as OrtEnv, Tensor } from "onnxruntime-web";

export type BgBackendName = "webgpu" | "wasm";

interface OrtModule {
  env: typeof OrtEnv;
  InferenceSession: {
    create(model: ArrayBufferLike, options?: InferenceSession.SessionOptions): Promise<InferenceSession>;
  };
  Tensor: new (type: "float32", data: Float32Array, dims: readonly number[]) => Tensor;
}

let ortPromise: Promise<OrtModule> | null = null;

/** 加载 ORT（幂等）。失败时清掉缓存的 Promise，让用户可以重试。 */
async function loadOrt(runtimeUrl: string, wasmBase: string): Promise<OrtModule> {
  ortPromise ??= (async () => {
    const loaded = (await import(/* webpackIgnore: true */ runtimeUrl)) as unknown as OrtModule;
    loaded.env.wasm.wasmPaths = wasmBase;
    // 站点未开启跨源隔离（COOP/COEP），拿不到 SharedArrayBuffer；显式锁单线程，避免 ORT 白试一轮。
    loaded.env.wasm.numThreads = 1;
    loaded.env.logLevel = "error";
    return loaded;
  })().catch((error) => {
    ortPromise = null;
    throw error;
  });
  return ortPromise;
}

/** ORT 的 wasm 层有时抛出纯数字（内部错误码）而不是 Error，统一成可读文案。 */
export function toRuntimeMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "number") return `推理运行时错误（代码 ${error}）`;
  return String(error);
}

export class MattingRuntime {
  private ort: OrtModule | null = null;
  private session: InferenceSession | null = null;

  /**
   * 建会话。请求 webgpu 但建不起来时（无适配器、算子不支持等）自动回退 wasm，
   * 返回值是**实际生效**的后端，界面要如实展示。
   */
  async init(
    runtimeUrl: string,
    wasmBase: string,
    backend: BgBackendName,
    model: ArrayBufferLike,
  ): Promise<BgBackendName> {
    const ort = await loadOrt(runtimeUrl, wasmBase);
    this.ort = ort;
    this.dispose();
    try {
      this.session = await ort.InferenceSession.create(model, {
        executionProviders: [backend],
        graphOptimizationLevel: "all",
      });
      return backend;
    } catch (error) {
      if (backend !== "webgpu") throw error;
      this.session = await ort.InferenceSession.create(model, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
      return "wasm";
    }
  }

  async run(tensor: Float32Array, size: number): Promise<{ mask: Float32Array; size: number; elapsedMs: number }> {
    if (!this.ort || !this.session) throw new Error("推理会话尚未就绪");
    const input = new this.ort.Tensor("float32", tensor, [1, 3, size, size]);
    const started = performance.now();
    const output = await this.session.run({ [this.session.inputNames[0]]: input });
    const elapsedMs = performance.now() - started;
    // U²-Net 系模型有多个输出，第一个是融合后的主输出
    const first = output[this.session.outputNames[0]];
    const mask =
      first.data instanceof Float32Array ? first.data : Float32Array.from(first.data as unknown as ArrayLike<number>);
    return { mask, size: Number(first.dims[first.dims.length - 1]), elapsedMs };
  }

  dispose(): void {
    this.session?.release?.();
    this.session = null;
  }
}
