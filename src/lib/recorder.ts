// 本地录屏 / 录音的纯逻辑：能力探测、媒体流获取与混音、分片收集。
//
// 三个必须处理的现实问题：
//   1. **能力探测要做成链式回退**：各浏览器支持的 mimeType 差别很大
//      （Chrome 偏好 `video/webm;codecs=vp9`，Safari 只认 `video/mp4`），
//      写死一个 mimeType 在别的浏览器上会直接 start 失败。
//   2. **getDisplayMedia 需要 HTTPS 或 localhost**，且移动端浏览器普遍不支持，
//      因此要能降级成「仅录音」而不是白屏。
//   3. **系统音 + 麦克风要混流**：MediaRecorder 只接受一条音轨，
//      两路音频必须先用 AudioContext 混成一路，否则只会录到其中一个。
//
// 录制数据全程留在本地内存并直接下载，不经过任何服务器。

export type RecordMode = "screen" | "audioOnly";

/** 候选容器/编码，按优先级排列，逐个用 isTypeSupported 试。 */
const VIDEO_MIME_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=h264,opus",
  "video/webm",
  "video/mp4;codecs=h264,aac",
  "video/mp4",
];

const AUDIO_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];

/** 在候选列表里挑第一个当前浏览器支持的 mimeType；都不支持返回 null。 */
export function pickSupportedMimeType(candidates: string[]): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return null;
}

export interface RecorderCapabilities {
  /** MediaRecorder 是否可用 */
  mediaRecorder: boolean;
  /** 屏幕采集是否可用（移动端普遍为 false） */
  displayMedia: boolean;
  /** 麦克风采集是否可用 */
  userMedia: boolean;
  /** 是否处于安全上下文（HTTPS / localhost）——不满足时上面两项一定不可用 */
  secureContext: boolean;
  videoMimeType: string | null;
  audioMimeType: string | null;
}

export function detectCapabilities(): RecorderCapabilities {
  const secureContext = typeof window !== "undefined" && window.isSecureContext;
  const devices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
  return {
    mediaRecorder: typeof MediaRecorder !== "undefined",
    displayMedia: Boolean(devices && "getDisplayMedia" in devices),
    userMedia: Boolean(devices && "getUserMedia" in devices),
    secureContext,
    videoMimeType: pickSupportedMimeType(VIDEO_MIME_CANDIDATES),
    audioMimeType: pickSupportedMimeType(AUDIO_MIME_CANDIDATES),
  };
}

export interface RecordOptions {
  mode: RecordMode;
  /** 采集系统 / 标签页音频（最终是否有声取决于用户在系统弹窗里是否勾选「共享音频」） */
  systemAudio: boolean;
  /** 采集麦克风 */
  microphone: boolean;
  /** 帧率上限 */
  frameRate: number;
  /** 视频码率（bps），0 表示交给浏览器决定 */
  videoBitsPerSecond: number;
}

export const DEFAULT_RECORD_OPTIONS: RecordOptions = {
  mode: "screen",
  systemAudio: true,
  microphone: false,
  frameRate: 30,
  videoBitsPerSecond: 0,
};

export interface RecordResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  hasVideo: boolean;
}

export type RecorderState = "idle" | "recording" | "paused" | "stopping";

export interface RecorderCallbacks {
  onStateChange?: (state: RecorderState) => void;
  /** 已收集的字节数，用于提示「录太久了」 */
  onSize?: (bytes: number) => void;
  /** 用户点了浏览器原生的「停止共享」，或轨道意外结束 */
  onSourceEnded?: () => void;
  onError?: (error: Error) => void;
}

/**
 * 一次录制会话。
 * 刻意不做成单例：页面卸载时必须 dispose 释放摄像头/屏幕采集，
 * 否则浏览器地址栏的「正在共享」会一直挂着。
 */
export class ScreenRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private bytes = 0;
  /** 需要逐个 stop 的原始流（屏幕流、麦克风流） */
  private sources: MediaStream[] = [];
  /** 交给 MediaRecorder 的合成流 */
  private mixed: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private startedAt = 0;
  private pausedTotal = 0;
  private pausedAt = 0;
  private state: RecorderState = "idle";
  private callbacks: RecorderCallbacks = {};
  private hasVideo = false;
  private mimeType = "";

  get currentState(): RecorderState {
    return this.state;
  }

  /** 已录制时长（毫秒），已扣除暂停时间。 */
  get elapsedMs(): number {
    if (this.state === "idle") return 0;
    const pausedNow = this.state === "paused" ? Date.now() - this.pausedAt : 0;
    return Date.now() - this.startedAt - this.pausedTotal - pausedNow;
  }

  async start(options: RecordOptions, callbacks: RecorderCallbacks = {}): Promise<void> {
    if (this.state !== "idle") throw new Error("已有录制正在进行");
    this.callbacks = callbacks;
    this.chunks = [];
    this.bytes = 0;
    this.pausedTotal = 0;

    const capabilities = detectCapabilities();
    if (!capabilities.mediaRecorder) throw new Error("当前浏览器不支持 MediaRecorder，无法录制");
    if (!capabilities.secureContext) {
      throw new Error("录制需要 HTTPS（或 localhost）环境，当前页面不是安全上下文");
    }

    try {
      const audioTracks: MediaStreamTrack[] = [];
      let videoTrack: MediaStreamTrack | null = null;

      if (options.mode === "screen") {
        if (!capabilities.displayMedia) throw new Error("当前浏览器不支持屏幕采集，请改用「仅录音」");
        const display = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: options.frameRate, max: options.frameRate } },
          // 勾选与否由用户在系统弹窗里决定，这里只表达「我要」
          audio: options.systemAudio,
        });
        this.sources.push(display);
        videoTrack = display.getVideoTracks()[0] ?? null;
        audioTracks.push(...display.getAudioTracks());
      }

      if (options.microphone || options.mode === "audioOnly") {
        if (!capabilities.userMedia) throw new Error("当前浏览器不支持麦克风采集");
        const mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        this.sources.push(mic);
        audioTracks.push(...mic.getAudioTracks());
      }

      if (!videoTrack && audioTracks.length === 0) throw new Error("没有可录制的音视频轨道");

      // 两路以上音频必须先混成一路：MediaRecorder 只会录第一条音轨
      const finalAudio = audioTracks.length > 1 ? this.mixAudio(audioTracks) : audioTracks[0];
      this.mixed = new MediaStream([...(videoTrack ? [videoTrack] : []), ...(finalAudio ? [finalAudio] : [])]);
      this.hasVideo = Boolean(videoTrack);

      const mimeType = videoTrack ? capabilities.videoMimeType : capabilities.audioMimeType;
      if (!mimeType) throw new Error("当前浏览器没有可用的录制编码格式");
      this.mimeType = mimeType;

      const recorder = new MediaRecorder(this.mixed, {
        mimeType,
        ...(videoTrack && options.videoBitsPerSecond > 0 ? { videoBitsPerSecond: options.videoBitsPerSecond } : {}),
      });
      this.recorder = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size === 0) return;
        this.chunks.push(event.data);
        this.bytes += event.data.size;
        this.callbacks.onSize?.(this.bytes);
      };
      recorder.onerror = () => this.callbacks.onError?.(new Error("录制过程中出错，已保留已录制的片段"));

      // 用户点浏览器原生的「停止共享」时，轨道会 ended，需要同步收尾
      if (videoTrack) videoTrack.addEventListener("ended", () => this.callbacks.onSourceEnded?.());
      for (const track of audioTracks) {
        track.addEventListener("ended", () => {
          if (!this.hasVideo) this.callbacks.onSourceEnded?.();
        });
      }

      // 每秒切一片：长时间录制时数据以分片形式累积，避免单个超大 Blob 反复扩容
      recorder.start(1000);
      this.startedAt = Date.now();
      this.setState("recording");
    } catch (error) {
      this.releaseStreams();
      throw normalizeMediaError(error);
    }
  }

  pause() {
    if (this.state !== "recording" || !this.recorder) return;
    this.recorder.pause();
    this.pausedAt = Date.now();
    this.setState("paused");
  }

  resume() {
    if (this.state !== "paused" || !this.recorder) return;
    this.recorder.resume();
    this.pausedTotal += Date.now() - this.pausedAt;
    this.setState("recording");
  }

  /** 停止并拿到结果。已录制的片段即使中途出错也会尽量拼出来。 */
  async stop(): Promise<RecordResult> {
    const recorder = this.recorder;
    if (!recorder || this.state === "idle") throw new Error("当前没有进行中的录制");
    if (this.state === "paused") this.pausedTotal += Date.now() - this.pausedAt;
    const durationMs = Math.max(0, Date.now() - this.startedAt - this.pausedTotal);
    this.setState("stopping");

    await new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
      if (recorder.state === "inactive") resolve();
      else recorder.stop();
    });

    this.releaseStreams();
    const blob = new Blob(this.chunks, { type: this.mimeType });
    const result: RecordResult = { blob, mimeType: this.mimeType, durationMs, hasVideo: this.hasVideo };
    this.recorder = null;
    this.chunks = [];
    this.setState("idle");
    return result;
  }

  /** 页面卸载或组件销毁时调用，确保释放采集权限。 */
  dispose() {
    if (this.recorder && this.recorder.state !== "inactive") {
      try {
        this.recorder.stop();
      } catch {
        // 已经停了就不管
      }
    }
    this.recorder = null;
    this.chunks = [];
    this.releaseStreams();
    this.state = "idle";
  }

  /** 用 AudioContext 把多路音频混成一路。 */
  private mixAudio(tracks: MediaStreamTrack[]): MediaStreamTrack {
    const context = new AudioContext();
    this.audioContext = context;
    const destination = context.createMediaStreamDestination();
    for (const track of tracks) {
      const source = context.createMediaStreamSource(new MediaStream([track]));
      source.connect(destination);
    }
    return destination.stream.getAudioTracks()[0];
  }

  private releaseStreams() {
    for (const stream of this.sources) {
      for (const track of stream.getTracks()) track.stop();
    }
    this.sources = [];
    for (const track of this.mixed?.getTracks() ?? []) track.stop();
    this.mixed = null;
    void this.audioContext?.close().catch(() => undefined);
    this.audioContext = null;
  }

  private setState(state: RecorderState) {
    this.state = state;
    this.callbacks.onStateChange?.(state);
  }
}

/** 把浏览器抛出的媒体错误翻译成可操作的中文提示。 */
export function normalizeMediaError(error: unknown): Error {
  if (!(error instanceof Error)) return new Error("录制启动失败");
  switch (error.name) {
    case "NotAllowedError":
      return new Error("已取消共享或权限被拒绝；如是被拒绝，请在地址栏权限设置中允许屏幕/麦克风");
    case "NotFoundError":
      return new Error("找不到可用的采集设备（麦克风未连接？）");
    case "NotReadableError":
    case "AbortError":
      return new Error("采集设备被其他程序占用，请关闭占用后重试");
    case "NotSupportedError":
      return new Error("当前浏览器或环境不支持该采集方式");
    default:
      return error;
  }
}

/** 根据 mimeType 推断下载用的扩展名。 */
export function recordingExtension(mimeType: string, hasVideo: boolean): string {
  if (mimeType.includes("mp4")) return hasVideo ? "mp4" : "m4a";
  if (mimeType.includes("ogg")) return "ogg";
  return hasVideo ? "webm" : "weba";
}

/** 生成带时间戳的文件名。 */
export function recordingFileName(mimeType: string, hasVideo: boolean, at: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(
    at.getMinutes(),
  )}${pad(at.getSeconds())}`;
  return `${hasVideo ? "录屏" : "录音"}-${stamp}.${recordingExtension(mimeType, hasVideo)}`;
}

/** 毫秒 → mm:ss / hh:mm:ss。 */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** 码率预设（bps），给不熟悉参数的用户一个可选项。 */
export const BITRATE_PRESETS: { value: number; label: string; hint: string }[] = [
  { value: 0, label: "自动", hint: "交给浏览器决定，通常够用" },
  { value: 2_500_000, label: "2.5 Mbps", hint: "适合 1080p 文档演示，体积小" },
  { value: 6_000_000, label: "6 Mbps", hint: "适合 1080p 有动态画面的录制" },
  { value: 12_000_000, label: "12 Mbps", hint: "适合 2K/4K 或画面变化剧烈的录制" },
];
