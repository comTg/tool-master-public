// 去水印（inpainting）ORT 会话的薄封装：加载运行时 → 建会话 → 跑推理。
// 不碰任何 DOM，因此主线程与 Worker 都能用（Worker 失败时主线程可原地回退）。
//
// 与 bg-removal-runtime.ts 的差异：MI-GAN pipeline 是双输入（image + mask）、uint8、动态宽高，
// 输出也是 uint8 的原尺寸整图；预处理 / 后处理都在模型图内，这里不做任何归一化。

import type { InferenceSession, env as OrtEnv, Tensor } from "onnxruntime-web";
import { INPAINT_MODEL, type InpaintBackend } from "./inpaint";

interface OrtModule {
  env: typeof OrtEnv;
  InferenceSession: {
    create(model: ArrayBufferLike, options?: InferenceSession.SessionOptions): Promise<InferenceSession>;
  };
  Tensor: new (type: "uint8", data: Uint8Array, dims: readonly number[]) => Tensor;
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

export interface InpaintRunResult {
  image: Uint8Array;
  width: number;
  height: number;
  elapsedMs: number;
}

export class InpaintRuntime {
  private ort: OrtModule | null = null;
  private session: InferenceSession | null = null;

  /**
   * 建会话。请求 webgpu 但建不起来时（无适配器、算子不支持等）自动回退 wasm，
   * 返回值是**实际生效**的后端，界面要如实展示。
   */
  async init(
    runtimeUrl: string,
    wasmBase: string,
    backend: InpaintBackend,
    model: ArrayBufferLike,
  ): Promise<InpaintBackend> {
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

  async run(image: Uint8Array, mask: Uint8Array, width: number, height: number): Promise<InpaintRunResult> {
    if (!this.ort || !this.session) throw new Error("推理会话尚未就绪");
    const names = this.session.inputNames;
    // 优先按登记的名字喂；模型换版导致名字对不上时按序回退（0 = image，1 = mask，与官方导出一致）
    const imageName = names.includes(INPAINT_MODEL.inputNames.image) ? INPAINT_MODEL.inputNames.image : names[0];
    const maskName = names.includes(INPAINT_MODEL.inputNames.mask) ? INPAINT_MODEL.inputNames.mask : names[1];
    const feeds = {
      [imageName]: new this.ort.Tensor("uint8", image, [1, 3, height, width]),
      [maskName]: new this.ort.Tensor("uint8", mask, [1, 1, height, width]),
    };
    const started = performance.now();
    const output = await this.session.run(feeds);
    const elapsedMs = performance.now() - started;
    const first = output[this.session.outputNames[0]];
    const data =
      first.data instanceof Uint8Array ? first.data : Uint8Array.from(first.data as unknown as ArrayLike<number>);
    // 宽高信输出不信输入（dims = [1, 3, H, W]）
    return {
      image: data,
      width: Number(first.dims[3]),
      height: Number(first.dims[2]),
      elapsedMs,
    };
  }

  dispose(): void {
    this.session?.release?.();
    this.session = null;
  }
}
