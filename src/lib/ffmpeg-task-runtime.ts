// 通用 FFmpeg 任务运行时：把「加载 core → 挂载输入 → 按顺序跑若干趟命令 → 读回输出 → 清理」
// 这套固定流程抽出来，供视频裁剪、视频转 GIF 等新工具复用，避免每个工具再抄一份加载逻辑。
//
// 与 ffmpeg-video-runtime.ts（只做单趟转码）的区别：
//   1. 支持多趟命令（GIF 的 palettegen / paletteuse 两趟）；
//   2. 输入以只读 WORKERFS 挂载，不把源文件复制进 WASM 内存；
//   3. 提供一个可写工作目录，供中间产物（调色板 PNG 等）落地。
// 全程在浏览器 Worker 内运行，文件不上传。

type FFmpegModule = typeof import("@ffmpeg/ffmpeg");
type FFmpegInstance = InstanceType<FFmpegModule["FFmpeg"]>;

export type FFmpegTaskPhase = "loading" | "probing" | "running" | "reading";

export interface FFmpegTaskCallbacks {
  onPhase?: (phase: FFmpegTaskPhase) => void;
  /** 0~1 的整体进度（已按各趟权重折算） */
  onProgress?: (progress: number) => void;
  /** 多趟任务时用于提示「第 n / m 步」 */
  onPass?: (passIndex: number, passTotal: number, label?: string) => void;
}

export interface FFmpegPassSpec {
  args: string[];
  /** 展示用的步骤名，如「生成调色板」 */
  label?: string;
  /** 该趟在总进度中的权重，默认 1。耗时明显更长的趟给更大值即可 */
  weight?: number;
}

export interface FFmpegOutputSpec {
  /** 要读回的文件绝对路径（应位于 workDir 内） */
  path: string;
  /** 输出 Blob 的 MIME 类型 */
  mimeType: string;
  /** 展示与下载用的文件名 */
  name: string;
}

export interface FFmpegTaskSpec {
  /** 按顺序执行的命令序列，至少一趟 */
  passes: FFmpegPassSpec[];
  /** 需要读回的最终输出文件绝对路径（应位于 workDir 内） */
  outputPath?: string;
  /** 输出 Blob 的 MIME 类型 */
  mimeType?: string;
  /**
   * 一趟命令产出多个文件时用这个（FFmpeg 原生支持一个输入多个输出）。
   * 与 outputPath / mimeType 二选一；两者都给时以 outputs 为准。
   */
  outputs?: FFmpegOutputSpec[];
}

export interface FFmpegTaskFile {
  name: string;
  blob: Blob;
}

export interface FFmpegTaskResult {
  /** 第一个输出，保持与单输出时代的调用方兼容 */
  blob: Blob;
  /** 全部输出，按 spec 中声明的顺序 */
  files: FFmpegTaskFile[];
  /** FFmpeg 最后若干行日志，出错排查与音轨判断都用得上 */
  logs: string[];
}

export interface FFmpegAnalyzeSpec {
  args: string[];
  label?: string;
}

export class FFmpegTaskCancelledError extends Error {
  constructor() {
    super("任务已取消");
    this.name = "FFmpegTaskCancelledError";
  }
}

const CORE_BASE_URL = "/noprecache/ffmpeg/0.12.10";

/** core + wasm 的大致体积，用于界面提示首次加载成本 */
export const FFMPEG_CORE_SIZE_HINT = "约 31 MB";

export class FFmpegTaskRuntime {
  private ffmpeg: FFmpegInstance | null = null;
  private module: FFmpegModule | null = null;
  private running = false;
  private cancelled = false;
  private logs: string[] = [];
  private logLimit = 200;
  private passProgress: ((progress: number) => void) | null = null;

  /**
   * @param logLimit 保留的日志行数上限。默认 200 够排查报错；
   *   silencedetect 这类要靠日志取结果的场景需要调大（长音频能刷出上千行）。
   */
  constructor(logLimit = 200) {
    this.logLimit = Math.max(20, logLimit);
  }

  get busy(): boolean {
    return this.running;
  }

  /**
   * 执行一个任务。`build` 在输入挂载完成后调用，拿到挂载后的输入路径与可写工作目录，
   * 返回要跑的命令序列与输出路径——这样参数构造可以留在各工具的纯逻辑文件里。
   */
  async run(
    files: File[],
    build: (inputPaths: string[], workDir: string) => FFmpegTaskSpec,
    callbacks: FFmpegTaskCallbacks = {},
  ): Promise<FFmpegTaskResult> {
    if (this.running) throw new Error("已有媒体任务正在运行");
    if (files.length === 0) throw new Error("缺少输入文件");
    this.running = true;
    this.cancelled = false;
    this.logs = [];

    const mounted: string[] = [];
    const taskId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const workDir = `/work-${taskId}`;
    let workDirCreated = false;

    try {
      callbacks.onPhase?.("loading");
      const ffmpeg = await this.load();
      this.assertNotCancelled();
      const ffmpegModule = this.module;
      if (!ffmpegModule) throw new Error("FFmpeg 模块初始化失败");

      const inputPaths: string[] = [];
      for (const [index, file] of files.entries()) {
        const mountPoint = `/input-${taskId}-${index}`;
        await ffmpeg.createDir(mountPoint);
        await ffmpeg.mount(ffmpegModule.FFFSType.WORKERFS, { files: [file] }, mountPoint);
        mounted.push(mountPoint);
        inputPaths.push(`${mountPoint}/${file.name}`);
      }
      await ffmpeg.createDir(workDir);
      workDirCreated = true;
      this.assertNotCancelled();

      const spec = build(inputPaths, workDir);
      if (spec.passes.length === 0) throw new Error("缺少要执行的处理步骤");

      const weights = spec.passes.map((pass) => Math.max(0.01, pass.weight ?? 1));
      const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
      let doneWeight = 0;

      callbacks.onPhase?.("running");
      callbacks.onProgress?.(0);

      for (const [index, pass] of spec.passes.entries()) {
        callbacks.onPass?.(index, spec.passes.length, pass.label);
        const passWeight = weights[index];
        const baseRatio = doneWeight / totalWeight;
        this.passProgress = (value) => {
          callbacks.onProgress?.(Math.min(0.99, baseRatio + (value * passWeight) / totalWeight));
        };
        this.logs = [];
        const exitCode = await ffmpeg.exec(pass.args);
        this.passProgress = null;
        this.assertSuccessful(exitCode, pass.label ? `${pass.label}失败` : "处理失败");
        doneWeight += passWeight;
        callbacks.onProgress?.(Math.min(0.99, doneWeight / totalWeight));
      }

      callbacks.onPhase?.("reading");
      const outputs: FFmpegOutputSpec[] =
        spec.outputs ??
        (spec.outputPath
          ? [{ path: spec.outputPath, mimeType: spec.mimeType ?? "application/octet-stream", name: spec.outputPath }]
          : []);
      if (outputs.length === 0) throw new Error("缺少要读回的输出文件");

      const results: FFmpegTaskFile[] = [];
      for (const output of outputs) {
        const data = await ffmpeg.readFile(output.path);
        if (typeof data === "string") throw new Error("输出格式异常");
        const bytes = new Uint8Array(data.byteLength);
        bytes.set(data);
        if (bytes.byteLength === 0) throw new Error("输出为空，请调整参数后重试");
        results.push({ name: output.name, blob: new Blob([bytes.buffer], { type: output.mimeType }) });
        // 内容已经进了 Blob（浏览器可落盘），MEMFS 里那份立刻删掉，
        // 否则多段导出时 wasm 堆里会同时压着所有片段。
        await ffmpeg.deleteFile(output.path).catch(() => undefined);
      }
      callbacks.onProgress?.(1);

      return { blob: results[0].blob, files: results, logs: [...this.logs] };
    } catch (error) {
      if (this.cancelled) throw new FFmpegTaskCancelledError();
      if (error instanceof Error && error.message) throw error;
      throw new Error("处理失败，请重试");
    } finally {
      this.passProgress = null;
      const ffmpeg = this.ffmpeg;
      if (ffmpeg?.loaded && !this.cancelled) {
        if (workDirCreated) await this.clearDir(ffmpeg, workDir);
        for (const mountPoint of mounted) {
          await ffmpeg.unmount(mountPoint).catch(() => undefined);
          await ffmpeg.deleteDir(mountPoint).catch(() => undefined);
        }
      }
      this.running = false;
    }
  }

  /**
   * 只给 `-i` 不给输出，FFmpeg 会在报「缺少输出文件」前把媒体信息打印到日志里。
   * 用于在正式处理前读时长/分辨率，浏览器无法解码的容器也能拿到。
   */
  async probe(file: File, callbacks: FFmpegTaskCallbacks = {}): Promise<string[]> {
    if (this.running) throw new Error("已有媒体任务正在运行");
    this.running = true;
    this.cancelled = false;
    this.logs = [];

    const taskId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const mountPoint = `/probe-${taskId}`;
    let mounted = false;

    try {
      callbacks.onPhase?.("loading");
      const ffmpeg = await this.load();
      this.assertNotCancelled();
      const ffmpegModule = this.module;
      if (!ffmpegModule) throw new Error("FFmpeg 模块初始化失败");

      await ffmpeg.createDir(mountPoint);
      await ffmpeg.mount(ffmpegModule.FFFSType.WORKERFS, { files: [file] }, mountPoint);
      mounted = true;

      callbacks.onPhase?.("probing");
      this.logs = [];
      // 缺少输出文件必然返回非 0，这里只要日志，不校验退出码。
      await ffmpeg.exec(["-hide_banner", "-i", `${mountPoint}/${file.name}`]).catch(() => undefined);
      return [...this.logs];
    } finally {
      const ffmpeg = this.ffmpeg;
      if (ffmpeg?.loaded && !this.cancelled && mounted) {
        await ffmpeg.unmount(mountPoint).catch(() => undefined);
        await ffmpeg.deleteDir(mountPoint).catch(() => undefined);
      }
      this.running = false;
    }
  }

  /**
   * 跑一条不产出文件的分析命令（如 `-af silencedetect ... -f null -`）并返回全部日志。
   * 不能复用 run()：run() 每趟前会清空 logs，且读不到输出文件就直接报错。
   * 分析命令用 `-f null -` 时退出码为 0，非 0 才当作失败。
   */
  async analyze(
    files: File[],
    build: (inputPaths: string[]) => FFmpegAnalyzeSpec,
    callbacks: FFmpegTaskCallbacks = {},
  ): Promise<string[]> {
    if (this.running) throw new Error("已有媒体任务正在运行");
    if (files.length === 0) throw new Error("缺少输入文件");
    this.running = true;
    this.cancelled = false;
    this.logs = [];

    const mounted: string[] = [];
    const taskId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      callbacks.onPhase?.("loading");
      const ffmpeg = await this.load();
      this.assertNotCancelled();
      const ffmpegModule = this.module;
      if (!ffmpegModule) throw new Error("FFmpeg 模块初始化失败");

      const inputPaths: string[] = [];
      for (const [index, file] of files.entries()) {
        const mountPoint = `/analyze-${taskId}-${index}`;
        await ffmpeg.createDir(mountPoint);
        await ffmpeg.mount(ffmpegModule.FFFSType.WORKERFS, { files: [file] }, mountPoint);
        mounted.push(mountPoint);
        inputPaths.push(`${mountPoint}/${file.name}`);
      }
      this.assertNotCancelled();

      const spec = build(inputPaths);
      callbacks.onPhase?.("running");
      callbacks.onPass?.(0, 1, spec.label);
      callbacks.onProgress?.(0);
      this.passProgress = (value) => callbacks.onProgress?.(Math.min(0.99, value));
      this.logs = [];
      const exitCode = await ffmpeg.exec(spec.args);
      this.passProgress = null;
      this.assertSuccessful(exitCode, spec.label ? `${spec.label}失败` : "分析失败");
      callbacks.onProgress?.(1);
      return [...this.logs];
    } catch (error) {
      if (this.cancelled) throw new FFmpegTaskCancelledError();
      if (error instanceof Error && error.message) throw error;
      throw new Error("分析失败，请重试");
    } finally {
      this.passProgress = null;
      const ffmpeg = this.ffmpeg;
      if (ffmpeg?.loaded && !this.cancelled) {
        for (const mountPoint of mounted) {
          await ffmpeg.unmount(mountPoint).catch(() => undefined);
          await ffmpeg.deleteDir(mountPoint).catch(() => undefined);
        }
      }
      this.running = false;
    }
  }

  cancel() {
    if (!this.running) return;
    this.cancelled = true;
    this.ffmpeg?.terminate();
    this.ffmpeg = null;
  }

  dispose() {
    this.cancelled = true;
    this.ffmpeg?.terminate();
    this.ffmpeg = null;
    this.running = false;
  }

  /** 工作目录里可能有中间产物（调色板、分段文件），逐个删掉再删目录。 */
  private async clearDir(ffmpeg: FFmpegInstance, dir: string) {
    try {
      const entries = await ffmpeg.listDir(dir);
      for (const entry of entries) {
        if (entry.isDir || entry.name === "." || entry.name === "..") continue;
        await ffmpeg.deleteFile(`${dir}/${entry.name}`).catch(() => undefined);
      }
    } catch {
      // 目录已不存在时无需清理
    }
    await ffmpeg.deleteDir(dir).catch(() => undefined);
  }

  private async load(): Promise<FFmpegInstance> {
    if (this.ffmpeg?.loaded) return this.ffmpeg;

    this.module ??= await import("@ffmpeg/ffmpeg");
    this.assertNotCancelled();
    const ffmpeg = new this.module.FFmpeg();
    ffmpeg.on("progress", ({ progress }) => {
      if (Number.isFinite(progress)) this.passProgress?.(Math.min(1, Math.max(0, progress)));
    });
    ffmpeg.on("log", ({ message }) => {
      if (!message.trim()) return;
      this.logs.push(message.trim());
      if (this.logs.length > this.logLimit) this.logs.shift();
    });
    this.ffmpeg = ffmpeg;

    try {
      await ffmpeg.load({
        coreURL: `${CORE_BASE_URL}/ffmpeg-core.js`,
        wasmURL: `${CORE_BASE_URL}/ffmpeg-core.wasm`,
      });
      return ffmpeg;
    } catch (error) {
      ffmpeg.terminate();
      this.ffmpeg = null;
      throw error;
    }
  }

  private assertNotCancelled() {
    if (this.cancelled) throw new FFmpegTaskCancelledError();
  }

  private assertSuccessful(exitCode: number, fallback: string) {
    this.assertNotCancelled();
    if (exitCode === 0) return;
    const detail = this.logs.at(-1);
    throw new Error(detail ? `${fallback}：${detail}` : fallback);
  }
}

/** 从 FFmpeg 日志里解析 `Duration: 00:01:23.45` 得到秒数，解析不到返回 null。 */
export function parseDurationFromLogs(logs: string[]): number | null {
  for (const line of logs) {
    const match = line.match(/Duration:\s*(\d+):(\d{2}):(\d{2})\.(\d+)/);
    if (!match) continue;
    const [, h, m, s, frac] = match;
    return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(`0.${frac}`);
  }
  return null;
}

/** 从 FFmpeg 日志里解析视频流分辨率，解析不到返回 null。 */
export function parseResolutionFromLogs(logs: string[]): { width: number; height: number } | null {
  for (const line of logs) {
    if (!line.includes("Stream") || !line.includes("Video:")) continue;
    const match = line.match(/,\s(\d{2,5})x(\d{2,5})[\s,]/);
    if (match) return { width: Number(match[1]), height: Number(match[2]) };
  }
  return null;
}
