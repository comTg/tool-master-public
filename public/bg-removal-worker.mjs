// 抠图推理 Worker（ES Module，浏览器直接加载，不经 webpack）。
//
// 为什么是 public/ 下的手写 .mjs 而不是 src/lib/*.worker.ts：
//   Next 的 webpack 配置没开 `experiments.outputModule`，`new Worker(new URL(...), { type: "module" })`
//   会被编译成 `{ type: undefined }`——也就是**经典 Worker**。而本文件必须用
//   `import(ortUrl)` 在运行时加载 onnxruntime-web（21MB，不能进打包产物），
//   动态 import 在经典 Worker 里并非所有浏览器都支持。所以直接以模块 Worker 形式静态托管。
//
// 与 src/lib/bg-removal-runtime.ts 的逻辑一一对应：那份是 Worker 不可用时的主线程回退路径，
// 改动其一时请同步另一处。
//
// 协议（与 src/lib/bg-removal-engine.ts 对应）：
//   ← { type: "init", runtimeUrl, wasmBase, backend, model }   → { type: "ready", backend }
//   ← { type: "run", tensor, size }                            → { type: "result", mask, size, elapsedMs }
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
      const input = new ort.Tensor("float32", data.tensor, [1, 3, data.size, data.size]);
      const started = performance.now();
      const output = await session.run({ [session.inputNames[0]]: input });
      const elapsedMs = performance.now() - started;
      // U²-Net 系模型有多个输出，第一个是融合后的主输出
      const first = output[session.outputNames[0]];
      const mask = first.data instanceof Float32Array ? first.data : Float32Array.from(first.data);
      const size = Number(first.dims[first.dims.length - 1]);
      self.postMessage({ type: "result", mask, size, elapsedMs }, [mask.buffer]);
    }
  } catch (error) {
    self.postMessage({ type: "error", message: toMessage(error) });
  }
};
