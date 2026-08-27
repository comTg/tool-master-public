// 音频播放 / 剪切的纯逻辑：区间模型与增删改、均分、静音日志解析、
// 变速变调滤镜链构造、FFmpeg 参数构造、输出格式档案、文件命名与体积估算。
// 不引入 React，也不直接依赖 FFmpeg 实例，便于单独推理与测试。

import { formatClock } from "./timecode";

/* ==================== 区间模型 ==================== */

/**
 * 一切分段动作（拖选、切一刀、均分、静音检测）产出的都是这一种结构，
 * UI 与导出只认这个模型；「单段截取」就是列表里只有一个区间的特例。
 */
export interface AudioRegion {
  id: string;
  /** 秒 */
  start: number;
  /** 秒，恒 > start */
  end: number;
  /** 默认「片段 1」，可改，参与文件命名 */
  label: string;
  selected: boolean;
}

/** 区间最短长度。短于这个值时无损切割的帧粒度会直接把片段吃掉，导出也没意义。 */
export const MIN_REGION_SECONDS = 0.05;

let regionSeq = 0;

export function createRegion(start: number, end: number, label?: string): AudioRegion {
  regionSeq += 1;
  const a = Math.min(start, end);
  const b = Math.max(start, end);
  return {
    id: `region-${regionSeq}-${Math.random().toString(36).slice(2, 7)}`,
    start: a,
    end: Math.max(a + MIN_REGION_SECONDS, b),
    label: label ?? `片段 ${regionSeq}`,
    selected: true,
  };
}

export function sortRegions(regions: AudioRegion[]): AudioRegion[] {
  return [...regions].sort((a, b) => a.start - b.start || a.end - b.end);
}

/** 把区间钳到 [0, duration] 并保证最短长度；越界或退化的区间返回 null 由调用方丢弃。 */
export function clampRegion(region: AudioRegion, duration: number): AudioRegion | null {
  const max = duration > 0 ? duration : region.end;
  const start = Math.min(Math.max(0, region.start), Math.max(0, max - MIN_REGION_SECONDS));
  const end = Math.min(Math.max(start + MIN_REGION_SECONDS, region.end), max);
  if (!(end > start)) return null;
  return { ...region, start, end };
}

/** 重新编号默认名（「片段 N」形式的自动名），用户改过名的保持不动。 */
export function renumberRegions(regions: AudioRegion[]): AudioRegion[] {
  return regions.map((region, index) =>
    /^片段 \d+$/.test(region.label) ? { ...region, label: `片段 ${index + 1}` } : region,
  );
}

export function findRegionAt(regions: AudioRegion[], time: number): AudioRegion | undefined {
  return regions.find((region) => time >= region.start && time <= region.end);
}

export function totalRegionSeconds(regions: AudioRegion[]): number {
  return regions.reduce((sum, region) => sum + (region.end - region.start), 0);
}

/**
 * 在播放头切一刀：
 * - 播放头落在某个区间内 → 把它拆成前后两段（两段都太短就原样返回）；
 * - 落在空档里 → 从播放头到下一个区间起点（或音频结束）新建一段。
 */
export function splitAtTime(regions: AudioRegion[], time: number, duration: number): AudioRegion[] {
  const hit = findRegionAt(regions, time);
  if (hit) {
    if (time - hit.start < MIN_REGION_SECONDS || hit.end - time < MIN_REGION_SECONDS) return regions;
    const left = { ...hit, end: time };
    const right = createRegion(time, hit.end, `${hit.label} (2)`);
    return sortRegions(regions.flatMap((region) => (region.id === hit.id ? [left, right] : [region])));
  }

  const nextStart = regions
    .filter((region) => region.start > time)
    .reduce((min, region) => Math.min(min, region.start), duration);
  if (nextStart - time < MIN_REGION_SECONDS) return regions;
  return sortRegions([...regions, createRegion(time, nextStart)]);
}

export type SplitEvenlyMode = { type: "count"; count: number } | { type: "duration"; seconds: number };

/**
 * 把 `[start, end)` 均分成若干段。按份数分时最后一段吃掉除不尽的余数；
 * 按时长分时最后一段可能短于设定值，短于最短长度则并入前一段。
 */
export function splitEvenly(start: number, end: number, mode: SplitEvenlyMode): AudioRegion[] {
  const span = end - start;
  if (!(span > 0)) return [];

  const pieces =
    mode.type === "count"
      ? Math.max(1, Math.min(500, Math.floor(mode.count)))
      : Math.max(1, Math.min(500, Math.ceil(span / Math.max(0.1, mode.seconds))));
  const step = mode.type === "count" ? span / pieces : Math.max(0.1, mode.seconds);

  const out: AudioRegion[] = [];
  for (let i = 0; i < pieces; i++) {
    const a = start + i * step;
    const b = i === pieces - 1 ? end : Math.min(end, start + (i + 1) * step);
    if (b - a < MIN_REGION_SECONDS) {
      // 尾巴太短就并进上一段，避免产出没法导出的碎片。
      const last = out.at(-1);
      if (last) last.end = end;
      break;
    }
    out.push(createRegion(a, b, `片段 ${i + 1}`));
  }
  return out;
}

/* ==================== 静音自动分段 ==================== */

export interface SilenceInterval {
  start: number;
  end: number;
}

export interface SilenceSplitOptions {
  /** 静音阈值，负分贝，如 -30 */
  noiseDb: number;
  /** 最短静音时长（秒），短于它的停顿不算断点 */
  minSilenceSeconds: number;
  /** 最短片段时长（秒），用于过滤碎片 */
  minRegionSeconds: number;
}

export const DEFAULT_SILENCE_OPTIONS: SilenceSplitOptions = {
  noiseDb: -30,
  minSilenceSeconds: 0.6,
  minRegionSeconds: 1,
};

/**
 * 解析 silencedetect 的日志行：
 *   [silencedetect @ 0x..] silence_start: 12.345
 *   [silencedetect @ 0x..] silence_end: 15.678 | silence_duration: 3.333
 * 结尾若只有 silence_start 没有 silence_end，视为一直静音到文件末尾。
 */
export function parseSilenceLog(logs: string[], duration: number): SilenceInterval[] {
  const out: SilenceInterval[] = [];
  let pending: number | null = null;

  for (const line of logs) {
    const startMatch = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (startMatch) {
      pending = Math.max(0, Number(startMatch[1]));
      continue;
    }
    const endMatch = line.match(/silence_end:\s*(-?[\d.]+)/);
    if (endMatch && pending !== null) {
      const end = Math.max(pending, Number(endMatch[1]));
      out.push({ start: pending, end });
      pending = null;
    }
  }
  if (pending !== null && duration > pending) out.push({ start: pending, end: duration });
  return out;
}

/** 静音区间取补集 = 有声区间；再按最短片段时长过滤碎片。 */
export function silenceToRegions(
  silences: SilenceInterval[],
  duration: number,
  minRegionSeconds: number,
): AudioRegion[] {
  const sorted = [...silences].sort((a, b) => a.start - b.start);
  const out: AudioRegion[] = [];
  let cursor = 0;
  let index = 0;

  const push = (start: number, end: number) => {
    if (end - start < Math.max(MIN_REGION_SECONDS, minRegionSeconds)) return;
    index += 1;
    out.push(createRegion(start, end, `片段 ${index}`));
  };

  for (const silence of sorted) {
    if (silence.start > cursor) push(cursor, Math.min(silence.start, duration));
    cursor = Math.max(cursor, silence.end);
  }
  if (duration > cursor) push(cursor, duration);
  return out;
}

/* ==================== 变速 / 变调 ==================== */

export type SpeedMode = "tempo" | "pitch" | "resample";

export interface SpeedOptions {
  mode: SpeedMode;
  /** tempo / resample 模式的倍率，0.25 ~ 4 */
  rate: number;
  /** pitch 模式的半音数，-12 ~ +12 */
  semitones: number;
}

export const DEFAULT_SPEED: SpeedOptions = { mode: "tempo", rate: 1, semitones: 0 };

export const SPEED_MODE_PROFILES: Record<SpeedMode, { label: string; hint: string }> = {
  tempo: { label: "变速不变调", hint: "1.5× 听播客，音高保持不变（atempo）" },
  pitch: { label: "变调不变速", hint: "升降调不改时长，±12 半音（asetrate + aresample + atempo）" },
  resample: { label: "整体变速", hint: "磁带快放 / 慢放，音高跟着一起变（asetrate + aresample）" },
};

export const SPEED_RATE_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];
export const MIN_SPEED_RATE = 0.25;
export const MAX_SPEED_RATE = 4;

function trimNumber(value: number): string {
  return String(Number(value.toFixed(6)));
}

/**
 * `atempo` 单次只接受 0.5~2.0，超出必须链式拆：4× → `atempo=2.0,atempo=2.0`。
 * 返回滤镜片段数组（倍率为 1 时返回空数组）。
 */
export function buildAtempoChain(rate: number): string[] {
  const target = Math.min(16, Math.max(1 / 16, rate));
  if (!Number.isFinite(target) || Math.abs(target - 1) < 1e-6) return [];

  const out: string[] = [];
  let remaining = target;
  while (remaining > 2 + 1e-9) {
    out.push("atempo=2.0");
    remaining /= 2;
  }
  while (remaining < 0.5 - 1e-9) {
    out.push("atempo=0.5");
    remaining *= 2;
  }
  if (Math.abs(remaining - 1) > 1e-6) out.push(`atempo=${trimNumber(remaining)}`);
  return out;
}

/** 半音 → 频率比 k = 2^(半音/12)。 */
export function semitonesToRatio(semitones: number): number {
  return 2 ** (semitones / 12);
}

/**
 * 构造变速 / 变调滤镜链。三种模式都要用到源采样率：
 * `asetrate` 会改流的采样率，后面必须跟 `aresample=<源采样率>` 拉回来，
 * 否则输出容器里写的是错的采样率，部分播放器会按它再变速一次。
 */
export function buildSpeedFilters(options: SpeedOptions, sourceSampleRate: number): string[] {
  const sr = Math.round(sourceSampleRate > 0 ? sourceSampleRate : 44_100);

  if (options.mode === "pitch") {
    if (Math.abs(options.semitones) < 1e-6) return [];
    const k = semitonesToRatio(options.semitones);
    const shifted = Math.max(1, Math.round(sr * k));
    // asetrate 只能给整数采样率，四舍五入后真实比值会略有偏差，
    // 用真实比值反推 atempo，保证「变调不变速」的时长确实不变。
    const applied = shifted / sr;
    return [`asetrate=${shifted}`, `aresample=${sr}`, ...buildAtempoChain(1 / applied)];
  }

  const rate = options.rate;
  if (!Number.isFinite(rate) || Math.abs(rate - 1) < 1e-6) return [];
  if (options.mode === "resample") {
    const shifted = Math.max(1, Math.round(sr * rate));
    return [`asetrate=${shifted}`, `aresample=${sr}`];
  }
  return buildAtempoChain(rate);
}

/** 输出时长 = 原时长 ÷ 这个值。变调不变速恒为 1。 */
export function getEffectiveRate(options: SpeedOptions): number {
  if (options.mode === "pitch") return 1;
  const rate = options.rate;
  return Number.isFinite(rate) && rate > 0 ? rate : 1;
}

export function isSpeedActive(options: SpeedOptions): boolean {
  if (options.mode === "pitch") return Math.abs(options.semitones) > 1e-6;
  return Math.abs(options.rate - 1) > 1e-6;
}

/** atempo 是 WSOLA 时域算法，超出 0.5~2.0 会有金属音与回声；提示但不禁用。 */
export function getSpeedWarning(options: SpeedOptions): string | null {
  if (options.mode === "resample") return null;
  const rate = options.mode === "pitch" ? 1 / semitonesToRatio(options.semitones) : options.rate;
  if (rate > 2.001) return "倍率超过 2×，atempo 会拆成多级处理，可能出现轻微金属音与回声——算法限制，不是故障。";
  if (rate < 0.499) return "倍率低于 0.5×，atempo 会拆成多级处理，慢放时可能出现回声感——算法限制，不是故障。";
  return null;
}

/* ==================== 输出格式 ==================== */

export type OutputFormat = "copy" | "mp3" | "m4a" | "wav" | "flac" | "ogg";

export interface OutputProfile {
  label: string;
  extension: string;
  mimeType: string;
  /** 有损格式才需要比特率 */
  lossy: boolean;
}

export const OUTPUT_PROFILES: Record<Exclude<OutputFormat, "copy">, OutputProfile> = {
  mp3: { label: "MP3", extension: "mp3", mimeType: "audio/mpeg", lossy: true },
  m4a: { label: "M4A", extension: "m4a", mimeType: "audio/mp4", lossy: true },
  wav: { label: "WAV", extension: "wav", mimeType: "audio/wav", lossy: false },
  flac: { label: "FLAC", extension: "flac", mimeType: "audio/flac", lossy: false },
  ogg: { label: "OGG", extension: "ogg", mimeType: "audio/ogg", lossy: true },
};

export const BITRATE_PRESETS = [128, 192, 256, 320];

/** 这些容器在 wasm 版 FFmpeg 里有可靠的 muxer，流复制时可以原样保留扩展名。 */
const COPY_SAFE_EXTENSIONS = new Set([
  "mp3",
  "m4a",
  "aac",
  "wav",
  "flac",
  "ogg",
  "oga",
  "opus",
  "aiff",
  "aif",
  "ac3",
  "mka",
  "wv",
  "amr",
  "au",
]);

const COPY_MIME: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  aiff: "audio/aiff",
  aif: "audio/aiff",
  ac3: "audio/ac3",
  mka: "audio/x-matroska",
  wv: "audio/x-wavpack",
  amr: "audio/amr",
  au: "audio/basic",
};

export function getExtension(fileName: string): string {
  const match = fileName.match(/\.([^.]+)$/);
  return match ? match[1].toLowerCase() : "";
}

/** 无损切割的输出容器：源扩展名可靠就沿用，否则落到 MKA（能装下几乎任何音频编码）。 */
export function getCopyProfile(sourceName: string): OutputProfile {
  const ext = getExtension(sourceName);
  if (COPY_SAFE_EXTENSIONS.has(ext)) {
    return { label: "跟随源", extension: ext, mimeType: COPY_MIME[ext] ?? "audio/mpeg", lossy: false };
  }
  return { label: "跟随源", extension: "mka", mimeType: "audio/x-matroska", lossy: false };
}

export function getOutputProfile(format: OutputFormat, sourceName: string): OutputProfile {
  return format === "copy" ? getCopyProfile(sourceName) : OUTPUT_PROFILES[format];
}

/** 无损切割的切点粒度：落在编码帧边界上，WAV / FLAC 才是精确的。 */
export function getCopyFrameHint(sourceName: string): string {
  const ext = getExtension(sourceName);
  if (ext === "wav" || ext === "flac" || ext === "aiff" || ext === "aif") return "切点精确到采样";
  if (ext === "mp3") return "切点约 26 ms 粒度";
  if (ext === "m4a" || ext === "aac" || ext === "mp4") return "切点约 23 ms 粒度";
  return "切点落在编码帧边界上";
}

/* ==================== 导出设置 ==================== */

export type ExportMode = "separate" | "merge";
export type NamingRule = "index-label" | "index" | "range";

export interface ExportSettings {
  mode: ExportMode;
  format: OutputFormat;
  bitrateKbps: number;
  /** WAV 位深 */
  bitDepth: 16 | 24;
  sampleRate: number | "source";
  channels: number | "source";
  speed: SpeedOptions;
  /** 淡入淡出时长（秒），0 表示关闭 */
  fadeSeconds: number;
  naming: NamingRule;
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  mode: "separate",
  format: "mp3",
  bitrateKbps: 192,
  bitDepth: 16,
  sampleRate: "source",
  channels: "source",
  speed: DEFAULT_SPEED,
  fadeSeconds: 0,
  naming: "index-label",
};

export interface AudioSourceInfo {
  codec: string;
  sampleRate: number;
  channels: number;
  duration: number;
  bitRate?: number;
}

/**
 * 无损切割（-c:a copy）的可用条件。任何需要动到采样点的设置都会让它失效，
 * UI 据此自动灰掉选项并把原因显示出来。
 */
export function checkCopyAvailability(settings: ExportSettings, sourceName: string): { ok: boolean; reason: string } {
  if (settings.mode === "merge") {
    return { ok: false, reason: "合并为一个文件需要重新编码拼接，无法流复制" };
  }
  if (isSpeedActive(settings.speed)) {
    return { ok: false, reason: "变速 / 变调必须重新编码" };
  }
  if (settings.fadeSeconds > 0) {
    return { ok: false, reason: "淡入淡出必须重新编码" };
  }
  if (settings.sampleRate !== "source" || settings.channels !== "source") {
    return { ok: false, reason: "改采样率或声道必须重新编码" };
  }
  const ext = getExtension(sourceName);
  if (!COPY_SAFE_EXTENSIONS.has(ext)) {
    // WMA / APE 这类编码没有通用容器能直接承载，只能重编码。
    return { ok: false, reason: "源编码没有能直接承载它的通用容器，必须重新编码" };
  }
  return { ok: true, reason: getCopyFrameHint(sourceName) };
}

/* ==================== FFmpeg 参数构造 ==================== */

/** 峰值 PCM 与 MP3 预览合并成一条多输出命令，不可播格式只需解码一趟。 */
export function buildDecodeArgs(
  inputPath: string,
  peaksPath: string,
  peakSampleRate: number,
  previewPath?: string,
): string[] {
  const args = [
    "-hide_banner",
    "-i",
    inputPath,
    // 峰值输出：单声道 + 低采样率裸 PCM
    "-map",
    "0:a:0",
    "-vn",
    "-sn",
    "-dn",
    "-ac",
    "1",
    "-ar",
    String(Math.round(peakSampleRate)),
    "-f",
    "s16le",
    peaksPath,
  ];
  if (previewPath) {
    // 预览输出：128k MP3，体积小、seek 快；只用于试听，导出一律回原文件重切
    args.push("-map", "0:a:0", "-vn", "-sn", "-dn", "-c:a", "libmp3lame", "-b:a", "128k", previewPath);
  }
  return args;
}

/** 只分析不产出文件，靠日志反推非静音区间。 */
export function buildSilenceDetectArgs(inputPath: string, options: SilenceSplitOptions): string[] {
  const noise = `${Math.round(options.noiseDb)}dB`;
  const gap = trimNumber(Math.max(0.05, options.minSilenceSeconds));
  return [
    "-hide_banner",
    "-i",
    inputPath,
    "-map",
    "0:a:0",
    "-vn",
    "-af",
    `silencedetect=noise=${noise}:d=${gap}`,
    "-f",
    "null",
    "-",
  ];
}

/** 输出编码参数（不含滤镜与输入）。copy 走流复制，其余按档案选编码器。 */
function buildEncodeArgs(settings: ExportSettings, allowCopy: boolean): string[] {
  if (settings.format === "copy" && allowCopy) return ["-c:a", "copy"];

  const args: string[] = [];
  switch (settings.format) {
    case "mp3":
      args.push("-c:a", "libmp3lame", "-b:a", `${settings.bitrateKbps}k`);
      break;
    case "m4a":
      args.push("-c:a", "aac", "-b:a", `${settings.bitrateKbps}k`);
      break;
    case "ogg":
      args.push("-c:a", "libvorbis", "-b:a", `${settings.bitrateKbps}k`);
      break;
    case "wav":
      args.push("-c:a", settings.bitDepth === 24 ? "pcm_s24le" : "pcm_s16le");
      break;
    case "flac":
      args.push("-c:a", "flac", "-compression_level", "5");
      break;
    default:
      // format=copy 但条件不满足时兜底成 MP3，避免产出空文件。
      args.push("-c:a", "libmp3lame", "-b:a", `${settings.bitrateKbps}k`);
      break;
  }
  if (settings.sampleRate !== "source") args.push("-ar", String(settings.sampleRate));
  if (settings.channels !== "source") args.push("-ac", String(settings.channels));
  return args;
}

/**
 * 淡入淡出滤镜。必须排在变速之后，且淡出起点要用**变速后**的时长，
 * 否则倍率一开，淡出就跑到片段中间去了。
 */
function buildFadeFilters(outputSeconds: number, fadeSeconds: number): string[] {
  if (!(fadeSeconds > 0) || !(outputSeconds > 0)) return [];
  // 片段太短时把淡化时长压到一半，避免淡入淡出重叠成整体渐弱。
  const fade = Math.min(fadeSeconds, outputSeconds / 2);
  if (fade < 0.001) return [];
  const out = [`afade=t=in:st=0:d=${trimNumber(fade)}`];
  out.push(`afade=t=out:st=${trimNumber(Math.max(0, outputSeconds - fade))}:d=${trimNumber(fade)}`);
  return out;
}

/**
 * 单段导出参数。滤镜链顺序固定：asetpts → [变速变调] → afade。
 * `-ss` 放在 `-i` 之前做快速 seek（音频解码后丢帧，起点仍然准），配 `-t` 给时长。
 */
export function buildRegionExportArgs(
  inputPath: string,
  outputPath: string,
  region: { start: number; end: number },
  settings: ExportSettings,
  source: AudioSourceInfo,
  allowCopy: boolean,
): string[] {
  const start = Math.max(0, region.start);
  const length = Math.max(MIN_REGION_SECONDS, region.end - start);
  // `-ss` 与 `-t` 都放在 `-i` 之前：它们限制的是「从输入读多少」。
  // 放到 `-i` 之后 `-t` 会变成输出时长上限，慢放（倍率 < 1）时输出会被拦腰截断。
  const args = ["-hide_banner", "-ss", trimNumber(start), "-t", trimNumber(length), "-i", inputPath];
  args.push("-map", "0:a:0", "-vn", "-sn", "-dn");

  const useCopy = settings.format === "copy" && allowCopy;
  if (useCopy) {
    args.push("-c:a", "copy", "-avoid_negative_ts", "make_zero", outputPath);
    return args;
  }

  const speed = buildSpeedFilters(settings.speed, source.sampleRate);
  const outputSeconds = length / getEffectiveRate(settings.speed);
  const chain = ["asetpts=PTS-STARTPTS", ...speed, ...buildFadeFilters(outputSeconds, settings.fadeSeconds)];
  args.push("-af", chain.join(","));
  args.push(...buildEncodeArgs(settings, false), outputPath);
  return args;
}

/** 合并导出时一条 filter_complex 能带的最大段数；再多就分批落盘后二次拼接。 */
export const MERGE_CHUNK_SIZE = 40;

/**
 * 合并导出：`atrim` + `asetpts=PTS-STARTPTS` + `concat`，变速统一放在 concat 之后
 * （v1 只支持全局统一速率，链更短也更符合「整体调速」的语义）。
 */
export function buildMergeArgs(
  inputPath: string,
  outputPath: string,
  regions: { start: number; end: number }[],
  settings: ExportSettings,
  source: AudioSourceInfo,
  options: { intermediate?: boolean } = {},
): string[] {
  const parts: string[] = [];
  regions.forEach((region, index) => {
    parts.push(
      `[0:a]atrim=${trimNumber(Math.max(0, region.start))}:${trimNumber(region.end)},asetpts=PTS-STARTPTS[a${index}]`,
    );
  });
  const inputs = regions.map((_, index) => `[a${index}]`).join("");
  parts.push(`${inputs}concat=n=${regions.length}:v=0:a=1[c]`);

  // 中间产物只负责把段落接起来，变速与淡化留到最后一趟统一做。
  const tailFilters = options.intermediate
    ? []
    : (() => {
        const totalSeconds = regions.reduce((sum, region) => sum + (region.end - region.start), 0);
        const speed = buildSpeedFilters(settings.speed, source.sampleRate);
        const outputSeconds = totalSeconds / getEffectiveRate(settings.speed);
        return [...speed, ...buildFadeFilters(outputSeconds, settings.fadeSeconds)];
      })();

  const label = tailFilters.length > 0 ? "[out]" : "[c]";
  if (tailFilters.length > 0) parts.push(`[c]${tailFilters.join(",")}[out]`);

  const args = [
    "-hide_banner",
    "-i",
    inputPath,
    "-filter_complex",
    parts.join(";"),
    "-map",
    label,
    "-vn",
    "-sn",
    "-dn",
  ];
  if (options.intermediate) args.push("-c:a", "pcm_s16le");
  else args.push(...buildEncodeArgs(settings, false));
  args.push(outputPath);
  return args;
}

/** 把若干中间 WAV 顺序拼成最终文件（段数超过 MERGE_CHUNK_SIZE 时的第二趟）。 */
export function buildConcatPartsArgs(
  partPaths: string[],
  outputPath: string,
  settings: ExportSettings,
  source: AudioSourceInfo,
  totalSourceSeconds: number,
): string[] {
  const args: string[] = ["-hide_banner"];
  for (const path of partPaths) args.push("-i", path);

  const inputs = partPaths.map((_, index) => `[${index}:a]`).join("");
  const parts = [`${inputs}concat=n=${partPaths.length}:v=0:a=1[c]`];
  const speed = buildSpeedFilters(settings.speed, source.sampleRate);
  const outputSeconds = totalSourceSeconds / getEffectiveRate(settings.speed);
  const tail = [...speed, ...buildFadeFilters(outputSeconds, settings.fadeSeconds)];
  const label = tail.length > 0 ? "[out]" : "[c]";
  if (tail.length > 0) parts.push(`[c]${tail.join(",")}[out]`);

  args.push("-filter_complex", parts.join(";"), "-map", label, "-vn", "-sn", "-dn");
  args.push(...buildEncodeArgs(settings, false), outputPath);
  return args;
}

/** 变调不变速浏览器放不出来，用本地引擎只渲染片段开头若干秒供试听。 */
export function buildSpeedPreviewArgs(
  inputPath: string,
  outputPath: string,
  region: { start: number; end: number },
  settings: ExportSettings,
  source: AudioSourceInfo,
  seconds = 10,
): string[] {
  const start = Math.max(0, region.start);
  const available = Math.max(MIN_REGION_SECONDS, region.end - start);
  // 想听到的是「变速后的 10 秒」，所以按倍率反推要读多少源音频。
  const length = Math.min(available, seconds * getEffectiveRate(settings.speed));
  const speed = buildSpeedFilters(settings.speed, source.sampleRate);
  const chain = ["asetpts=PTS-STARTPTS", ...speed];
  return [
    "-hide_banner",
    "-ss",
    trimNumber(start),
    "-t",
    trimNumber(length),
    "-i",
    inputPath,
    "-map",
    "0:a:0",
    "-vn",
    "-sn",
    "-dn",
    "-af",
    chain.join(","),
    "-c:a",
    "libmp3lame",
    "-b:a",
    "128k",
    outputPath,
  ];
}

/* ==================== 命名与估算 ==================== */

const ILLEGAL_NAME_CHARS = new Set([...'\\/:*?"<>|']);

/** Windows / macOS 都不接受的字符，统一换成下划线，避免 ZIP 解压失败。 */
export function sanitizeFileName(name: string): string {
  const cleaned = [...name]
    .map((ch) => ((ch.codePointAt(0) ?? 0) < 0x20 || ILLEGAL_NAME_CHARS.has(ch) ? "_" : ch))
    .join("");
  return cleaned.replace(/\s+/g, " ").trim().slice(0, 80) || "片段";
}

export function getBaseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "") || "音频";
}

export function createRegionFileName(
  sourceName: string,
  region: AudioRegion,
  index: number,
  rule: NamingRule,
  extension: string,
): string {
  const base = sanitizeFileName(getBaseName(sourceName));
  const seq = String(index + 1).padStart(2, "0");
  if (rule === "index") return `${base}-${seq}.${extension}`;
  if (rule === "range") {
    const stamp = `${formatClock(region.start, false)}-${formatClock(region.end, false)}`.replace(/:/g, "");
    return `${base}-${stamp}.${extension}`;
  }
  return `${base}-${seq}-${sanitizeFileName(region.label)}.${extension}`;
}

export function createMergedFileName(sourceName: string, extension: string): string {
  return `${sanitizeFileName(getBaseName(sourceName))}-合并.${extension}`;
}

export function createZipFileName(sourceName: string): string {
  return `${sanitizeFileName(getBaseName(sourceName))}-片段.zip`;
}

/**
 * 估算输出体积。有损按目标码率算；WAV / FLAC 按采样点算；
 * 流复制按源文件平均码率折算。只给量级参考，不追求准确。
 */
export function estimateOutputBytes(
  outputSeconds: number,
  settings: ExportSettings,
  source: AudioSourceInfo,
  sourceSize: number,
  allowCopy: boolean,
): number | null {
  if (!(outputSeconds > 0)) return null;

  if (settings.format === "copy" && allowCopy) {
    if (!(source.duration > 0) || !(sourceSize > 0)) return null;
    return Math.round((sourceSize * outputSeconds) / source.duration);
  }

  const profile = OUTPUT_PROFILES[settings.format === "copy" ? "mp3" : settings.format];
  if (profile.lossy) return Math.round((settings.bitrateKbps * 1000 * outputSeconds) / 8);

  const rate = settings.sampleRate === "source" ? source.sampleRate || 44_100 : settings.sampleRate;
  const channels = settings.channels === "source" ? source.channels || 2 : settings.channels;
  const bytesPerSample = settings.format === "wav" && settings.bitDepth === 24 ? 3 : 2;
  const raw = rate * channels * bytesPerSample * outputSeconds;
  // FLAC 对语音 / 音乐大致能压到 55%~65%，取中间值。
  return Math.round(settings.format === "flac" ? raw * 0.6 : raw);
}

/* ==================== 输入判定 ==================== */

const AUDIO_EXTENSIONS =
  /\.(3ga|aac|ac3|aif|aiff|amr|ape|au|caf|dts|eac3|flac|m4a|m4b|mka|mp2|mp3|oga|ogg|opus|ra|shn|spx|tta|w64|wav|wma|wv)$/i;
const VIDEO_EXTENSIONS = /\.(3gp|asf|avi|flv|m2ts|m4v|mkv|mov|mp4|mpeg|mpg|mts|ogv|rm|rmvb|ts|vob|webm|wmv)$/i;

/** 音频为主，也允许直接丢视频进来（自动只取音轨），省一次「先抽音轨」的往返。 */
export function isAudioLikeFile(file: File): boolean {
  return (
    file.type.startsWith("audio/") ||
    file.type.startsWith("video/") ||
    AUDIO_EXTENSIONS.test(file.name) ||
    VIDEO_EXTENSIONS.test(file.name)
  );
}

export const AUDIO_FILE_ACCEPT =
  "audio/*,video/*,.3ga,.aac,.ac3,.aif,.aiff,.amr,.ape,.au,.caf,.dts,.eac3,.flac,.m4a,.m4b,.mka,.mp2,.mp3,.oga,.ogg,.opus,.ra,.shn,.spx,.tta,.w64,.wav,.wma,.wv";

/** 声道数 → 中文说明。 */
export function describeChannels(channels?: number): string {
  if (!channels) return "";
  if (channels === 1) return "单声道";
  if (channels === 2) return "立体声";
  return `${channels} 声道`;
}

/** 文件条上的「编码 · 采样率 · 声道」一行。 */
export function describeSource(source: AudioSourceInfo | null): string {
  if (!source) return "";
  const parts: string[] = [];
  if (source.codec && source.codec !== "unknown") parts.push(source.codec);
  if (source.sampleRate > 0) parts.push(`${(source.sampleRate / 1000).toFixed(1).replace(/\.0$/, "")} kHz`);
  const channels = describeChannels(source.channels);
  if (channels) parts.push(channels);
  return parts.join(" · ");
}
