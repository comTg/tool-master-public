import {
  type StackClipInput,
  type VideoStackOptions,
  buildVideoStackArgs,
  createStackOutputName,
  hasAudioStream,
} from "@/lib/video-stack";

type FFmpegModule = typeof import("@ffmpeg/ffmpeg");
type FFmpegInstance = InstanceType<FFmpegModule["FFmpeg"]>;

export type VideoStackPhase = "loading" | "probing" | "stacking" | "reading";

export interface VideoStackCallbacks {
  onPhase?: (phase: VideoStackPhase) => void;
  onProgress?: (progress: number) => void;
}

export interface VideoStackResult {
  blob: Blob;
  fileName: string;
  /** 各输入是否含音轨的探测结果，便于界面提示「某个视频没有声音」 */
  hasAudio: boolean[];
}

export class VideoStackCancelledError extends Error {
  constructor() {
    super("任务已取消");
    this.name = "VideoStackCancelledError";
  }
}

const CORE_BASE_URL = "/noprecache/ffmpeg/0.12.10";

/**
 * 浏览器端多路视频拼接运行时。
 * 每个输入单独挂一个只读 WORKERFS 目录：既不用把源视频复制进 WASM 内存，
 * 也避免多个同名文件（例如都叫 output.mp4）挂到同一目录时互相覆盖。
 */
export class FFmpegVideoStackRuntime {
  private ffmpeg: FFmpegInstance | null = null;
  private module: FFmpegModule | null = null;
  private running = false;
  private cancelled = false;
  private progressCallback?: (progress: number) => void;
  private logs: string[] = [];

  async stack(files: File[], options: VideoStackOptions, callbacks: VideoStackCallbacks = {}) {
    if (this.running) throw new Error("已有媒体任务正在运行");
    this.running = true;
    this.cancelled = false;
    this.logs = [];

    const mounted: string[] = [];
    let outputPath: string | null = null;
    const taskId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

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
      this.assertNotCancelled();

      // 先探测音轨：filter_complex 里引用不存在的音频流会直接让整条命令失败，
      // 因此宁可多跑一次只读头部的解析。
      callbacks.onPhase?.("probing");
      const clips: StackClipInput[] = [];
      for (const path of inputPaths) {
        clips.push({ path, hasAudio: await this.probeHasAudio(ffmpeg, path) });
        this.assertNotCancelled();
      }

      outputPath = `/output-${taskId}.mp4`;
      this.progressCallback = (progress) => callbacks.onProgress?.(progress);
      callbacks.onPhase?.("stacking");
      callbacks.onProgress?.(0);

      this.logs = [];
      const exitCode = await ffmpeg.exec(buildVideoStackArgs(clips, outputPath, options));
      this.assertSuccessful(exitCode, "视频合成失败");
      this.assertNotCancelled();

      callbacks.onPhase?.("reading");
      const output = await ffmpeg.readFile(outputPath);
      if (typeof output === "string") throw new Error("视频输出格式异常");
      const bytes = new Uint8Array(output.byteLength);
      bytes.set(output);
      callbacks.onProgress?.(1);

      return {
        blob: new Blob([bytes.buffer], { type: "video/mp4" }),
        fileName: createStackOutputName(
          files.map((file) => file.name),
          options.layout,
        ),
        hasAudio: clips.map((clip) => clip.hasAudio),
      } satisfies VideoStackResult;
    } catch (error) {
      if (this.cancelled) throw new VideoStackCancelledError();
      if (error instanceof Error && error.message) throw error;
      throw new Error("视频合成失败，请重试");
    } finally {
      this.progressCallback = undefined;
      const ffmpeg = this.ffmpeg;
      if (ffmpeg?.loaded && !this.cancelled) {
        if (outputPath) await ffmpeg.deleteFile(outputPath).catch(() => undefined);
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

  /**
   * 只给 `-i` 不给输出，FFmpeg 会在报「缺少输出文件」前把各输入流打印到日志里。
   * 解析失败时按「无音轨」处理：少一条音轨只是没声音，多引用一条会让合成整体失败。
   */
  private async probeHasAudio(ffmpeg: FFmpegInstance, path: string): Promise<boolean> {
    this.logs = [];
    try {
      await ffmpeg.exec(["-hide_banner", "-i", path]);
    } catch {
      return false;
    }
    return hasAudioStream(this.logs);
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
    if (this.cancelled) throw new VideoStackCancelledError();
  }

  private assertSuccessful(exitCode: number, fallback: string) {
    this.assertNotCancelled();
    if (exitCode === 0) return;
    const detail = this.logs.at(-1);
    throw new Error(detail ? `${fallback}：${detail}` : fallback);
  }
}
