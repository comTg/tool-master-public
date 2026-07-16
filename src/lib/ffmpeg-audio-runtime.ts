import {
  type AudioExtractOptions,
  type MediaProbeInfo,
  buildAudioExtractArgs,
  createAudioOutputName,
  getAudioOutputProfile,
  parseMediaProbeLogs,
} from "@/lib/media-audio";

type FFmpegModule = typeof import("@ffmpeg/ffmpeg");
type FFmpegInstance = InstanceType<FFmpegModule["FFmpeg"]>;

export type AudioExtractPhase = "loading" | "extracting" | "reading";

export interface AudioRuntimeCallbacks {
  onPhase?: (phase: AudioExtractPhase) => void;
  onProgress?: (progress: number) => void;
  onProbe?: (probe: MediaProbeInfo) => void;
}

export interface AudioExtractResult {
  blob: Blob;
  fileName: string;
  probe: MediaProbeInfo;
}

export class MediaTaskCancelledError extends Error {
  constructor() {
    super("任务已取消");
    this.name = "MediaTaskCancelledError";
  }
}

const CORE_BASE_URL = "/noprecache/ffmpeg/0.12.10";

/**
 * 浏览器端 FFmpeg 生命周期封装。运行时只在用户开始处理后动态导入，避免进入服务端渲染路径。
 * 输入通过只读 WORKERFS 挂载，避免先把整段视频复制到 MEMFS。
 */
export class FFmpegAudioRuntime {
  private ffmpeg: FFmpegInstance | null = null;
  private module: FFmpegModule | null = null;
  private running = false;
  private cancelled = false;
  private progressCallback?: (progress: number) => void;
  private logs: string[] = [];

  async extract(file: File, options: AudioExtractOptions, callbacks: AudioRuntimeCallbacks = {}) {
    if (this.running) throw new Error("已有媒体任务正在运行");
    this.running = true;
    this.cancelled = false;
    this.logs = [];

    let mounted = false;
    let outputPath: string | null = null;
    const taskId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const mountPoint = `/input-${taskId}`;

    try {
      callbacks.onPhase?.("loading");
      const ffmpeg = await this.load();
      this.assertNotCancelled();
      const ffmpegModule = this.module;
      if (!ffmpegModule) throw new Error("FFmpeg 模块初始化失败");

      await ffmpeg.createDir(mountPoint);
      await ffmpeg.mount(ffmpegModule.FFFSType.WORKERFS, { files: [file] }, mountPoint);
      mounted = true;
      const inputPath = `${mountPoint}/${file.name}`;

      const profile = getAudioOutputProfile(options.format);
      outputPath = `/output-${taskId}.${profile.extension}`;
      this.progressCallback = (progress) => callbacks.onProgress?.(progress);
      callbacks.onPhase?.("extracting");
      callbacks.onProgress?.(0);

      const exitCode = await ffmpeg.exec(buildAudioExtractArgs(inputPath, outputPath, options));
      this.assertSuccessful(exitCode, "音频提取失败");
      this.assertNotCancelled();
      const probe = parseMediaProbeLogs(this.logs);
      callbacks.onProbe?.(probe);

      callbacks.onPhase?.("reading");
      const output = await ffmpeg.readFile(outputPath);
      if (typeof output === "string") throw new Error("音频输出格式异常");
      const bytes = new Uint8Array(output.byteLength);
      bytes.set(output);
      callbacks.onProgress?.(1);

      return {
        blob: new Blob([bytes.buffer], { type: profile.mimeType }),
        fileName: createAudioOutputName(file.name, profile.extension),
        probe,
      } satisfies AudioExtractResult;
    } catch (error) {
      if (this.cancelled) throw new MediaTaskCancelledError();
      if (error instanceof Error && error.message) throw error;
      throw new Error("音频提取失败，请重试");
    } finally {
      this.progressCallback = undefined;
      const ffmpeg = this.ffmpeg;
      if (ffmpeg?.loaded && !this.cancelled) {
        if (outputPath) await ffmpeg.deleteFile(outputPath).catch(() => undefined);
        if (mounted) await ffmpeg.unmount(mountPoint).catch(() => undefined);
        await ffmpeg.deleteDir(mountPoint).catch(() => undefined);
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

  private async load(): Promise<FFmpegInstance> {
    if (this.ffmpeg?.loaded) return this.ffmpeg;

    this.module ??= await import("@ffmpeg/ffmpeg");
    this.assertNotCancelled();
    const ffmpeg = new this.module.FFmpeg();
    ffmpeg.on("progress", ({ progress }) => {
      if (Number.isFinite(progress)) this.progressCallback?.(Math.min(0.99, Math.max(0, progress)));
    });
    ffmpeg.on("log", ({ message }) => {
      if (!message.trim()) return;
      this.logs.push(message.trim());
      if (this.logs.length > 200) this.logs.shift();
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
    if (this.cancelled) throw new MediaTaskCancelledError();
  }

  private assertSuccessful(exitCode: number, fallback: string) {
    this.assertNotCancelled();
    if (exitCode === 0) return;
    const detail = this.logs.at(-1);
    throw new Error(detail ? `${fallback}：${detail}` : fallback);
  }
}
