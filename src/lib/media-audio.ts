export type AudioOutputFormat = "copy" | "mp3" | "m4a" | "wav";

export interface AudioStreamInfo {
  codec: string;
  channels?: number;
  sampleRate?: number;
  bitRate?: number;
  duration?: number;
}

export interface MediaProbeInfo {
  duration?: number;
  formatName?: string;
  audio: AudioStreamInfo | null;
}

export interface AudioExtractOptions {
  format: AudioOutputFormat;
  bitRateKbps: number;
}

export interface AudioOutputProfile {
  extension: string;
  mimeType: string;
  label: string;
}

interface RawProbeStream {
  codec_type?: string;
  codec_name?: string;
  channels?: number;
  sample_rate?: string;
  bit_rate?: string;
  duration?: string;
}

interface RawProbeResult {
  streams?: RawProbeStream[];
  format?: {
    duration?: string;
    format_name?: string;
    bit_rate?: string;
  };
}

const TRANSCODE_PROFILES: Record<Exclude<AudioOutputFormat, "copy">, AudioOutputProfile> = {
  mp3: { extension: "mp3", mimeType: "audio/mpeg", label: "MP3" },
  m4a: { extension: "m4a", mimeType: "audio/mp4", label: "M4A / AAC" },
  wav: { extension: "wav", mimeType: "audio/wav", label: "WAV" },
};

const COPY_PROFILES: Record<string, AudioOutputProfile> = {
  aac: { extension: "m4a", mimeType: "audio/mp4", label: "AAC 原音轨" },
  alac: { extension: "m4a", mimeType: "audio/mp4", label: "ALAC 原音轨" },
  mp3: { extension: "mp3", mimeType: "audio/mpeg", label: "MP3 原音轨" },
  opus: { extension: "ogg", mimeType: "audio/ogg", label: "Opus 原音轨" },
  vorbis: { extension: "ogg", mimeType: "audio/ogg", label: "Vorbis 原音轨" },
  flac: { extension: "flac", mimeType: "audio/flac", label: "FLAC 原音轨" },
  ac3: { extension: "ac3", mimeType: "audio/ac3", label: "AC-3 原音轨" },
  eac3: { extension: "eac3", mimeType: "audio/eac3", label: "E-AC-3 原音轨" },
};

function toPositiveNumber(value: unknown): number | undefined {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

/**
 * 解析 ffprobe JSON，只保留抽取音频所需的稳定字段。
 * 某些容器把时长写在 format，某些写在 stream，因此按音轨优先、容器兜底处理。
 */
export function parseMediaProbeJson(json: string): MediaProbeInfo {
  let raw: RawProbeResult;
  try {
    raw = JSON.parse(json) as RawProbeResult;
  } catch {
    throw new Error("无法解析媒体信息");
  }

  const stream = raw.streams?.find((item) => item.codec_type === "audio");
  const formatDuration = toPositiveNumber(raw.format?.duration);
  if (!stream) {
    return {
      duration: formatDuration,
      formatName: raw.format?.format_name,
      audio: null,
    };
  }

  const streamDuration = toPositiveNumber(stream.duration);
  return {
    duration: streamDuration ?? formatDuration,
    formatName: raw.format?.format_name,
    audio: {
      codec: stream.codec_name?.toLowerCase() || "unknown",
      channels: toPositiveNumber(stream.channels),
      sampleRate: toPositiveNumber(stream.sample_rate),
      bitRate: toPositiveNumber(stream.bit_rate) ?? toPositiveNumber(raw.format?.bit_rate),
      duration: streamDuration ?? formatDuration,
    },
  };
}

/**
 * 从 FFmpeg 执行日志中提取输入媒体的基础信息。
 * 仅解析稳定的 Duration / Audio 字段；解析不到时不阻塞实际转码结果。
 */
export function parseMediaProbeLogs(logs: string[]): MediaProbeInfo {
  const durationMatch = logs.join("\n").match(/Duration:\s*(\d+):(\d+):([\d.]+)/i);
  const audioLine = logs.find((line) => /Stream #\d+:[^\n]*Audio:/i.test(line));
  const audioMatch = audioLine?.match(/Audio:\s*([^,\s]+)/i);
  const sampleRateMatch = audioLine?.match(/,\s*(\d+)\s*Hz/i);
  const channelsMatch = audioLine?.match(/,\s*(mono|stereo|\d+\s*channels?)/i);
  const duration = durationMatch
    ? Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])
    : undefined;

  let channels: number | undefined;
  const channelText = channelsMatch?.[1]?.toLowerCase();
  if (channelText === "mono") channels = 1;
  else if (channelText === "stereo") channels = 2;
  else if (channelText) channels = toPositiveNumber(channelText.match(/\d+/)?.[0]);

  return {
    duration,
    audio: audioMatch
      ? {
          codec: audioMatch[1].toLowerCase(),
          channels,
          sampleRate: toPositiveNumber(sampleRateMatch?.[1]),
          duration,
        }
      : null,
  };
}

/** 根据源编码展示推荐容器；实际抽取前未知编码时落到兼容面较广的 MKA。 */
export function getAudioOutputProfile(format: AudioOutputFormat, codec?: string): AudioOutputProfile {
  if (format !== "copy") return TRANSCODE_PROFILES[format];
  if (codec?.startsWith("pcm_")) {
    return { extension: "wav", mimeType: "audio/wav", label: "PCM 原音轨" };
  }
  return (
    COPY_PROFILES[codec?.toLowerCase() || ""] ?? {
      extension: "mka",
      mimeType: "audio/x-matroska",
      label: `${codec && codec !== "unknown" ? codec.toUpperCase() : "未知编码"}原音轨`,
    }
  );
}

/**
 * 生成参数数组而不是命令字符串，文件名无需 shell 转义，也避免用户文件名注入额外参数。
 */
export function buildAudioExtractArgs(inputPath: string, outputPath: string, options: AudioExtractOptions): string[] {
  const args = ["-i", inputPath, "-map", "0:a:0", "-vn", "-sn", "-dn"];

  if (options.format === "copy") {
    args.push("-c:a", "copy");
  } else if (options.format === "mp3") {
    args.push("-c:a", "libmp3lame", "-b:a", `${options.bitRateKbps}k`);
  } else if (options.format === "m4a") {
    args.push("-c:a", "aac", "-b:a", `${options.bitRateKbps}k`);
  } else {
    args.push("-c:a", "pcm_s16le");
  }

  args.push(outputPath);
  return args;
}

export function createAudioOutputName(inputName: string, extension: string): string {
  const baseName = inputName.replace(/\.[^.]+$/, "") || "音频";
  return `${baseName}-音频.${extension}`;
}

export function formatMediaDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return "未知";
  const totalSeconds = Math.max(0, Math.round(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const rest = totalSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
    : `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** 16-bit PCM 估算值，用于在生成大体积 WAV 前提醒用户。 */
export function estimateWavBytes(duration?: number, sampleRate = 48_000, channels = 2): number | undefined {
  if (!duration) return undefined;
  return Math.ceil(duration * sampleRate * channels * 2);
}
