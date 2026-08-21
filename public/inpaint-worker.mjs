// 去水印（inpainting）推理 Worker（ES Module，浏览器直接加载，不经 webpack）。
//
// 为什么是 public/ 下的手写 .mjs 而不是 src/lib/*.worker.ts：
//   Next 的 webpack 配置没开 `experiments.outputModule`，`new Worker(new URL(...), { type: "module" })`
//   会被编译成 `{ type: undefined }`——也就是**经典 Worker**。而本文件必须用
//   `import(ortUrl)` 在运行时加载 onnxruntime-web（21MB，不能进打包产物），
//   动态 import 在经典 Worker 里并非所有浏览器都支持。所以直接以模块 Worker 形式静态托管。
//   （与 bg-removal-worker.mjs 同一套约定。）
//
// 与 src/lib/inpaint-runtime.ts 的逻辑一一对应：那份是 Worker 不可用时的主线程回退路径，
// 改动其一时请同步另一处。
//
// 协议（与 src/lib/inpaint-engine.ts 对应）：
//   ← { type: "init", runtimeUrl, wasmBase, backend, model }      → { type: "ready", backend }
//   ← { type: "run", image, mask, width, height }                 → { type: "result", image, width, height, elapsedMs }
//   出错一律回 { type: "error", message }

let ort = null;
let session = null;

async function loadOrt(runtimeUrl, wasmBase) {
  if (ort) return ort;
  const loaded = await import(runtimeUrl);
  loaded.env.wasm.wasmPaths = wasmBase;
  // 站点未开启跨源隔离（COOP/COEP），拿不到 SharedArrayBuffer；显式锁单线程，避免 ORT 白试一轮。
  loaded.env.wasm.numThreads = 1;
  loaded.env.logLevel = "error";
  ort = loaded;
  return loaded;
}

// ORT 的 wasm 层有时抛出纯数字（内部错误码）而不是 Error，统一成可读文案。
function toMessage(error) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "number") return `推理运行时错误（代码 ${error}）`;
  return String(error);
}

self.onmessage = async (event) => {
  const data = event.data;
  try {
    if (data.type === "init") {
      const runtime = await loadOrt(data.runtimeUrl, data.wasmBase);
      session?.release?.();
      session = null;
      const options = { graphOptimizationLevel: "all" };
      try {
        session = await runtime.InferenceSession.create(data.model, {
          ...options,
          executionProviders: [data.backend],
        });
        self.postMessage({ type: "ready", backend: data.backend });
      } catch (error) {
        // WebGPU 建会话失败（无适配器、算子不支持等）时回退 WASM，而不是让整个工具挂掉
        if (data.backend !== "webgpu") throw error;
        session = await runtime.InferenceSession.create(data.model, {
          ...options,
          executionProviders: ["wasm"],
        });
        self.postMessage({ type: "ready", backend: "wasm" });
      }
      return;
    }

    if (data.type === "run") {
      if (!ort || !session) throw new Error("推理会话尚未就绪");
      // 输入名与 src/lib/inpaint.ts 的 INPAINT_MODEL.inputNames 同步；名字对不上按序回退（0=image，1=mask）
      const names = session.inputNames;
      const imageName = names.includes("image") ? "image" : names[0];
      const maskName = names.includes("mask") ? "mask" : names[1];
      const feeds = {
        [imageName]: new ort.Tensor("uint8", data.image, [1, 3, data.height, data.width]),
        [maskName]: new ort.Tensor("uint8", data.mask, [1, 1, data.height, data.width]),
      };
      const started = performance.now();
      const output = await session.run(feeds);
      const elapsedMs = performance.now() - started;
      const first = output[session.outputNames[0]];
      const image = first.data instanceof Uint8Array ? first.data : Uint8Array.from(first.data);
      // 宽高信输出不信输入（dims = [1, 3, H, W]）
      self.postMessage(
        { type: "result", image, width: Number(first.dims[3]), height: Number(first.dims[2]), elapsedMs },
        [image.buffer],
      );
    }
  } catch (error) {
    self.postMessage({ type: "error", message: toMessage(error) });
  }
};
