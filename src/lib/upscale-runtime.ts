// 超分模型的 ORT 会话封装。分层与 bg-removal-runtime 一致：
// 这一层只管「加载运行时 → 建会话 → 跑一块」，不碰 DOM，也不关心分块策略。
//
// 与抠图最大的不同：**超分对后端极度敏感**。实测（Real-ESRGAN x4，单块）：
//   - WebGPU：128×128 的块不到 1 秒；
//   - WASM（单线程）：128×128 要 17 秒，192×192 要 39 秒。
// 一张 1000×1000 的图要切上百块，WASM 下等于要跑半小时——所以 AI 档必须
// 要求 WebGPU，没有就老老实实用传统重采样，而不是让用户干等。

import type { InferenceSession, env as OrtEnv, Tensor } from "onnxruntime-web"

export type UpscaleBackend = "webgpu" | "wasm"

interface OrtModule {
  env: typeof OrtEnv
  InferenceSession: {
    create(model: ArrayBufferLike, options?: InferenceSession.SessionOptions): Promise<InferenceSession>
  }
  Tensor: new (type: "float32", data: Float32Array, dims: readonly number[]) => Tensor
}

let ortPromise: Promise<OrtModule> | null = null

async function loadOrt(runtimeUrl: string, wasmBase: string): Promise<OrtModule> {
  ortPromise ??= (async () => {
    const loaded = (await import(/* webpackIgnore: true */ runtimeUrl)) as unknown as OrtModule
    loaded.env.wasm.wasmPaths = wasmBase
    // 站点没开跨源隔离（COOP/COEP），拿不到 SharedArrayBuffer，显式锁单线程
    loaded.env.wasm.numThreads = 1
    loaded.env.logLevel = "error"
    return loaded
  })().catch((error) => {
    ortPromise = null
    throw error
  })
  return ortPromise
}

/** ORT 的 wasm 层有时抛纯数字（内部错误码），统一成可读文案。 */
export function toUpscaleRuntimeMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === "number") return `推理运行时错误（代码 ${error}）`
  return String(error)
}

/** 浏览器是否具备跑 AI 超分的条件。没有 WebGPU 就别开这一档。 */
export function hasWebGPU(): boolean {
  return typeof navigator !== "undefined" && "gpu" in navigator
}

export class UpscaleRuntime {
  private ort: OrtModule | null = null
  private session: InferenceSession | null = null

  async init(
    runtimeUrl: string,
    wasmBase: string,
    backend: UpscaleBackend,
    model: ArrayBufferLike,
  ): Promise<UpscaleBackend> {
    const ort = await loadOrt(runtimeUrl, wasmBase)
    this.ort = ort
    this.dispose()
    try {
      this.session = await ort.InferenceSession.create(model, {
        executionProviders: [backend],
        graphOptimizationLevel: "all",
      })
      return backend
    } catch (error) {
      if (backend !== "webgpu") throw error
      // 回退到 wasm 能跑，但慢到不实用——调用方拿到 "wasm" 后应当劝退用户
      this.session = await ort.InferenceSession.create(model, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      })
      return "wasm"
    }
  }

  get ready(): boolean {
    return !!this.session
  }

  /**
   * 跑一块。输入是 CHW 排布、0~1 归一化的 float32。
   * @returns CHW 排布的放大结果与其边长倍数
   */
  async runTile(
    chw: Float32Array,
    width: number,
    height: number,
  ): Promise<{ data: Float32Array; width: number; height: number; elapsedMs: number }> {
    if (!this.ort || !this.session) throw new Error("推理会话尚未就绪")
    const input = new this.ort.Tensor("float32", chw, [1, 3, height, width])
    const started = performance.now()
    const output = await this.session.run({ [this.session.inputNames[0]]: input })
    const elapsedMs = performance.now() - started
    const first = output[this.session.outputNames[0]]
    const dims = first.dims
    const data =
      first.data instanceof Float32Array
        ? first.data
        : Float32Array.from(first.data as unknown as ArrayLike<number>)
    return {
      data,
      width: Number(dims[dims.length - 1]),
      height: Number(dims[dims.length - 2]),
      elapsedMs,
    }
  }

  dispose(): void {
    this.session?.release?.()
    this.session = null
  }
}
