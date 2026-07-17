export type VideoQuality = "compact" | "balanced" | "high";

export interface VideoTranscodeOptions {
  quality: VideoQuality;
}

export interface VideoQualityProfile {
  crf: number;
  label: string;
  hint: string;
}

export const VIDEO_QUALITY_PROFILES: Record<VideoQuality, VideoQualityProfile> = {
  compact: { crf: 28, label: "节省空间", hint: "文件更小，画面细节较少" },
  balanced: { crf: 23, label: "推荐平衡", hint: "兼顾文件大小与清晰度" },
  high: { crf: 20, label: "较高画质", hint: "文件更大，处理时间更长" },
};

/**
 * 构造面向浏览器播放的 MP4 转码参数。
 * H.264 + AAC + yuv420p 是桌面与移动浏览器最广泛支持的组合；源文件的容器或编码
 * 即使不能被 <video> 解码，也可由 FFmpeg 直接从本地 File 读取后转换。
 */
export function buildVideoTranscodeArgs(
  inputPath: string,
  outputPath: string,
  options: VideoTranscodeOptions,
): string[] {
  const profile = VIDEO_QUALITY_PROFILES[options.quality];

  return [
    "-i",
    inputPath,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-map_metadata",
    "-1",
    "-c:v",
    "libx264",
    // WASM 单线程转码的主要瓶颈是编码速度，优先使用较快预设以降低长视频等待时间。
    "-preset",
    "ultrafast",
    "-crf",
    String(profile.crf),
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-sn",
    "-dn",
    // 将 MP4 索引前置，使生成的 Blob 可在下载完成前更快开始播放。
    "-movflags",
    "+faststart",
    outputPath,
  ];
}

export function createVideoOutputName(inputName: string): string {
  const baseName = inputName.replace(/\.[^.]+$/, "") || "视频";
  return `${baseName}-可播放.mp4`;
}
