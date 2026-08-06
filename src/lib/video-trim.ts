// 视频裁剪 / 截取的纯逻辑：时间码解析与格式化、FFmpeg 参数构造、输出命名。
// 不引入 React，也不直接依赖 FFmpeg 实例，便于单独推理与复用。

export type TrimMode = "copy" | "precise";

export interface TrimOptions {
  /** 起点，秒 */
  start: number;
  /** 终点，秒（必须大于 start） */
  end: number;
  mode: TrimMode;
  /** 精确模式的重编码画质（CRF），仅 precise 生效 */
  crf?: number;
  /** 精确模式下是否丢弃音轨 */
  dropAudio?: boolean;
}

export interface TrimModeProfile {
  label: string;
  hint: string;
  warning?: string;
}

export const TRIM_MODE_PROFILES: Record<TrimMode, TrimModeProfile> = {
  copy: {
    label: "无损切片（快）",
    hint: "直接复制原始码流，不重新编码，几秒完成、画质无损",
    warning: "只能切到最近的关键帧，实际起点可能比设定值稍早；少数音视频时长不一致的源文件可能出现音画不同步",
  },
  precise: {
    label: "精确到帧（慢）",
    hint: "重新编码，起止点精确到帧，同时可修复音画不同步",
    warning: "需要逐帧编码，耗时取决于片段长度、分辨率与设备性能",
  },
};

/** 可以安全承载「流复制」输出的容器扩展名；其余一律落到 mkv（兼容性最好）。 */
const COPY_SAFE_EXTENSIONS = new Set(["mp4", "m4v", "mov", "mkv", "webm", "ts", "flv", "avi", "ogv"]);

export function getExtension(fileName: string): string {
  const match = fileName.match(/\.([^.]+)$/);
  return match ? match[1].toLowerCase() : "";
}

/** 秒 → `HH:MM:SS.mmm`。用于填充输入框与 FFmpeg 参数。 */
export function formatTimecode(seconds: number, withMillis = true): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMillis = Math.round(safe * 1000);
  const h = Math.floor(totalMillis / 3_600_000);
  const m = Math.floor((totalMillis % 3_600_000) / 60_000);
  const s = Math.floor((totalMillis % 60_000) / 1000);
  const ms = totalMillis % 1000;
  const base = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return withMillis ? `${base}.${String(ms).padStart(3, "0")}` : base;
}

/**
 * 解析时间码，支持 `SS`、`MM:SS`、`HH:MM:SS`，毫秒用 `.` 或 `,` 分隔。
 * 解析失败返回 null（调用方据此保留旧值并提示），不抛异常。
 */
export function parseTimecode(input: string): number | null {
  const text = input.trim().replace(",", ".");
  if (!text) return null;
  if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(text)) return null;

  const parts = text.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return null;

  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  return seconds;
}

/** 把选区钳制到 [0, duration] 且保证至少 0.1 秒，返回规范化后的起止点。 */
export function normalizeRange(start: number, end: number, duration: number): { start: number; end: number } {
  const max = duration > 0 ? duration : Math.max(start, end, 0.1);
  const safeStart = Math.min(Math.max(0, start), Math.max(0, max - 0.1));
  const safeEnd = Math.min(Math.max(safeStart + 0.1, end), max);
  return { start: safeStart, end: safeEnd };
}

/**
 * 构造裁剪参数。
 * - 无损模式：`-ss` 放在 `-i` 之前做快速 seek，配合 `-c copy` 秒级完成；
 *   输入 seek 会把时间戳平移到 0，因此输出用 `-t <时长>` 而不是 `-to <终点>`。
 * - 精确模式：`-ss` 放在 `-i` 之后（解码后再丢帧），起点精确到帧，然后重编码。
 */
export function buildTrimArgs(inputPath: string, outputPath: string, options: TrimOptions): string[] {
  const start = Math.max(0, options.start);
  const duration = Math.max(0.04, options.end - start);
  const startText = formatTimecode(start);
  const durationText = duration.toFixed(3);
  const isMp4 = /\.(mp4|m4v|mov)$/i.test(outputPath);

  if (options.mode === "copy") {
    return [
      "-ss",
      startText,
      "-i",
      inputPath,
      "-t",
      durationText,
      "-c",
      "copy",
      // 输入 seek 后首帧时间戳可能为负，归零避免部分播放器开头卡顿。
      "-avoid_negative_ts",
      "make_zero",
      "-map",
      "0",
      // 字幕/数据流在流复制到 mp4 时容易报不兼容，直接剔除。
      "-map",
      "-0:s?",
      "-map",
      "-0:d?",
      ...(isMp4 ? ["-movflags", "+faststart"] : []),
      outputPath,
    ];
  }

  return [
    "-i",
    inputPath,
    "-ss",
    startText,
    "-t",
    durationText,
    "-map",
    "0:v:0",
    ...(options.dropAudio ? ["-an"] : ["-map", "0:a:0?"]),
    "-c:v",
    "libx264",
    // WASM 单线程编码的瓶颈在编码速度，沿用与转码工具一致的 ultrafast 预设。
    "-preset",
    "ultrafast",
    "-crf",
    String(options.crf ?? 23),
    "-pix_fmt",
    "yuv420p",
    ...(options.dropAudio ? [] : ["-c:a", "aac", "-b:a", "128k"]),
    "-sn",
    "-dn",
    "-movflags",
    "+faststart",
    outputPath,
  ];
}

/** 无损模式沿用源容器（不安全的扩展名落到 mkv），精确模式统一输出 mp4。 */
export function getTrimOutputExtension(inputName: string, mode: TrimMode): string {
  if (mode === "precise") return "mp4";
  const ext = getExtension(inputName);
  return COPY_SAFE_EXTENSIONS.has(ext) ? ext : "mkv";
}

export function createTrimOutputName(inputName: string, options: TrimOptions): string {
  const base = inputName.replace(/\.[^.]+$/, "") || "视频";
  const stamp = `${formatTimecode(options.start, false)}-${formatTimecode(options.end, false)}`.replace(/:/g, "");
  return `${base}-片段${stamp}.${getTrimOutputExtension(inputName, options.mode)}`;
}

/** 估算输出体积：按源文件平均码率 × 片段时长，仅用于给用户一个量级参考。 */
export function estimateTrimSize(sourceSize: number, sourceDuration: number, options: TrimOptions): number | null {
  if (!(sourceDuration > 0) || !(sourceSize > 0)) return null;
  const ratio = Math.min(1, Math.max(0, (options.end - options.start) / sourceDuration));
  return Math.round(sourceSize * ratio);
}
