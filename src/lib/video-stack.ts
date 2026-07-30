import { VIDEO_QUALITY_PROFILES, type VideoQuality } from "@/lib/media-video";

/** 视频排列方向：横向为并排（hstack），纵向为上下叠放（vstack）。 */
export type StackLayout = "horizontal" | "vertical";

/** 合成输出的音频来源。 */
export type StackAudioMode = "none" | "mix" | "single";

export interface StackAudioOption {
  mode: StackAudioMode;
  /** mode 为 single 时使用的视频序号（从 0 起） */
  index: number;
}

/** 单个输入在 FFmpeg 虚拟文件系统中的位置与音轨情况。 */
export interface StackClipInput {
  path: string;
  /** 是否含音轨，由运行时先探测得到；用错会让 filter_complex 直接失败 */
  hasAudio: boolean;
}

/** 浏览器侧读到的视频尺寸；不可解码的视频读不到，按未知处理。 */
export interface StackClipSize {
  width?: number;
  height?: number;
}

export interface VideoStackOptions {
  layout: StackLayout;
  quality: VideoQuality;
  /** 归一化后的每格尺寸：横向排列指高度，纵向排列指宽度，必须为偶数 */
  cellSize: number;
  fps: number;
  audio: StackAudioOption;
}

export const STACK_CELL_LIMITS = [360, 480, 720, 1080] as const;
export type StackCellLimit = (typeof STACK_CELL_LIMITS)[number];

export const STACK_FPS_OPTIONS = [24, 30, 60] as const;

/** 上限：更多格子在对比场景下每格已过小，且 WASM 编码耗时随像素数线性增长。 */
export const MAX_STACK_CLIPS = 4;
export const MIN_STACK_CLIPS = 2;

/** yuv420p 要求宽高均为偶数，向下取偶避免放大。 */
function toEven(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

/**
 * 计算归一化的每格尺寸。
 * hstack 要求所有输入等高、vstack 要求等宽，因此取「各源该边的最小值」与用户上限中的较小者，
 * 既满足 stack 的约束，也不会把小视频放大到虚假清晰度。尺寸完全未知时退回上限值。
 */
export function resolveCellSize(sizes: StackClipSize[], layout: StackLayout, cellLimit: number): number {
  const edges = sizes
    .map((size) => (layout === "horizontal" ? size.height : size.width))
    .filter((edge): edge is number => Number.isFinite(edge) && (edge ?? 0) > 0);
  const smallest = edges.length ? Math.min(...edges) : cellLimit;
  return toEven(Math.min(cellLimit, smallest));
}

/**
 * 估算合成后的画面尺寸，供界面在开始编码前提示。
 * 尺寸未知的输入按 16:9 估算，因此结果是近似值，仅用于展示。
 */
export function estimateStackSize(
  sizes: StackClipSize[],
  layout: StackLayout,
  cellSize: number,
): { width: number; height: number } {
  const ratios = sizes.map((size) => {
    const width = size.width ?? 0;
    const height = size.height ?? 0;
    return width > 0 && height > 0 ? width / height : 16 / 9;
  });

  if (layout === "horizontal") {
    const width = ratios.reduce((total, ratio) => total + toEven(cellSize * ratio), 0);
    return { width: toEven(width), height: cellSize };
  }
  const height = ratios.reduce((total, ratio) => total + toEven(cellSize / ratio), 0);
  return { width: cellSize, height: toEven(height) };
}

/** 实际参与混音的输入序号；无音轨的输入不能出现在 amix 里。 */
export function resolveAudioSources(clips: StackClipInput[], audio: StackAudioOption): number[] {
  if (audio.mode === "none") return [];
  if (audio.mode === "single") {
    const clip = clips[audio.index];
    return clip?.hasAudio ? [audio.index] : [];
  }
  return clips.reduce<number[]>((indexes, clip, index) => {
    if (clip.hasAudio) indexes.push(index);
    return indexes;
  }, []);
}

/**
 * 构造多路视频拼接的 FFmpeg 参数。
 *
 * - 每路先统一帧率再缩放到同一条边（横向等高、纵向等宽），`setsar=1` 消除非方形像素带来的错位；
 * - hstack/vstack 的 framesync 默认在某一路结束后重复其最后一帧，因此短视频会停在末帧，
 *   总时长等于最长的那一路，不会把长视频截断；
 * - 音频按需混流：`normalize=0` 保留各路原始音量（更贴近单独播放时的听感），
 *   `aresample=async=1` 吸收各路音频起点与采样率差异。
 */
export function buildVideoStackArgs(clips: StackClipInput[], outputPath: string, options: VideoStackOptions): string[] {
  if (clips.length < MIN_STACK_CLIPS) throw new Error("至少需要两个视频才能合成");

  const { layout, cellSize, fps } = options;
  const scale = layout === "horizontal" ? `scale=w=-2:h=${cellSize}` : `scale=w=${cellSize}:h=-2`;
  const filters = clips.map((_, index) => `[${index}:v]fps=${fps},${scale}:flags=bicubic,setsar=1[v${index}]`);

  const stackInputs = clips.map((_, index) => `[v${index}]`).join("");
  const stackFilter = layout === "horizontal" ? "hstack" : "vstack";
  filters.push(`${stackInputs}${stackFilter}=inputs=${clips.length}[vout]`);

  const audioSources = resolveAudioSources(clips, options.audio);
  if (audioSources.length === 1) {
    filters.push(`[${audioSources[0]}:a]aresample=async=1[aout]`);
  } else if (audioSources.length > 1) {
    const labels = audioSources.map((index) => `[${index}:a]`).join("");
    filters.push(
      `${labels}amix=inputs=${audioSources.length}:duration=longest:dropout_transition=0:normalize=0,aresample=async=1[aout]`,
    );
  }

  const args = clips.flatMap((clip) => ["-i", clip.path]);
  args.push("-filter_complex", filters.join(";"), "-map", "[vout]");
  if (audioSources.length) args.push("-map", "[aout]");
  else args.push("-an");

  args.push(
    "-c:v",
    "libx264",
    // WASM 单线程编码的瓶颈在 x264，拼接后像素数是单路的数倍，固定用最快预设。
    "-preset",
    "ultrafast",
    "-crf",
    String(VIDEO_QUALITY_PROFILES[options.quality].crf),
    "-pix_fmt",
    "yuv420p",
  );
  if (audioSources.length) args.push("-c:a", "aac", "-b:a", "160k");
  args.push("-map_metadata", "-1", "-movflags", "+faststart", outputPath);

  return args;
}

/** 从 `ffmpeg -i <file>` 的日志判断输入是否含音轨。 */
export function hasAudioStream(logs: string[]): boolean {
  return logs.some((line) => /Stream #\d+:\d+[^\n]*:\s*Audio:/i.test(line));
}

export function createStackOutputName(fileNames: string[], layout: StackLayout): string {
  const baseName = (fileNames[0] ?? "视频").replace(/\.[^.]+$/, "") || "视频";
  const direction = layout === "horizontal" ? "横向" : "纵向";
  const suffix = fileNames.length > 1 ? `等${fileNames.length}个` : "";
  return `${baseName}${suffix}-${direction}对比.mp4`;
}

/** 进度条与时间标签用的 m:ss.s 时间码（对比时需要看到零点几秒的差异）。 */
export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00.0";
  const totalTenths = Math.round(seconds * 10);
  const minutes = Math.floor(totalTenths / 600);
  const rest = (totalTenths % 600) / 10;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

/** 把时间点约束在某一路的可定位范围内。 */
export function clampTime(time: number, duration: number): number {
  if (!Number.isFinite(time) || time < 0) return 0;
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  // 贴到末尾会让部分浏览器立刻触发 ended，留一点余量便于停在最后一帧。
  return Math.min(time, Math.max(0, duration - 0.03));
}
