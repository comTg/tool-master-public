// 视频转 GIF 的纯逻辑：抽帧 / 调色板参数构造、帧数与体积估算、阈值拦截。
//
// 走 FFmpeg 的两趟 palettegen / paletteuse 方案：
//   第一趟统计整段画面生成 256 色以内的最优调色板，第二趟按调色板量化并抖动。
//   相比逐帧 canvas 编码，色彩过渡明显更干净（不会出现大片撕裂与色带）。
// 也因此本工具不再走 gif-assembler.ts 的 gif.js 路线，避免两套编码并存。

export type GifDither = "sierra2_4a" | "bayer" | "none";

export interface GifDitherProfile {
  label: string;
  hint: string;
  /** paletteuse 的 dither 参数值 */
  value: string;
}

export const GIF_DITHER_PROFILES: Record<GifDither, GifDitherProfile> = {
  sierra2_4a: { label: "细腻（推荐）", hint: "误差扩散抖动，渐变最平滑，体积略大", value: "sierra2_4a" },
  bayer: { label: "有序抖动", hint: "规则网点，体积更小，适合大色块画面", value: "bayer:bayer_scale=3" },
  none: { label: "不抖动", hint: "体积最小，渐变处可能出现色带", value: "none" },
};

export interface GifOptions {
  /** 起点，秒 */
  start: number;
  /** 终点，秒 */
  end: number;
  /** 输出帧率 */
  fps: number;
  /** 输出宽度（像素），高度按比例自适应 */
  width: number;
  /** 最大颜色数，2~256 */
  maxColors: number;
  dither: GifDither;
  /** 循环次数：0 表示无限循环，1~n 表示播放 n 次 */
  loop: number;
}

export const GIF_FPS_OPTIONS = [5, 8, 10, 12, 15, 20, 24];
export const GIF_WIDTH_OPTIONS = [240, 320, 480, 640, 800];

/** 单次转换允许的最大帧数：再往上 WASM 内存与耗时都会失控 */
export const GIF_MAX_FRAMES = 900;
/** 单次转换允许的最大总像素数（帧数 × 面积），约束「短但超清」的情况 */
export const GIF_MAX_PIXELS = 900 * 480 * 270;

export interface GifEstimate {
  /** 片段时长，秒 */
  seconds: number;
  frames: number;
  /** 输出高度（按源宽高比推算，未知时为 null） */
  height: number | null;
  totalPixels: number | null;
  /** 粗略体积估算，字节；无法推算高度时为 null */
  bytes: number | null;
  /** 超过阈值时的拦截原因，null 表示可以开始转换 */
  blockedReason: string | null;
}

/**
 * 估算帧数与体积。GIF 体积对帧率与分辨率极度敏感，必须在开始前拦截，
 * 否则长视频 × 高帧率会瞬间吃满内存导致标签页崩溃。
 *
 * 体积按「每像素约 0.28 字节」的经验值折算（256 色 + LZW 后的常见量级），
 * 只用于给一个数量级参考，实际值受画面复杂度影响很大。
 */
export function estimateGif(options: GifOptions, sourceAspect: number | null): GifEstimate {
  const seconds = Math.max(0, options.end - options.start);
  const frames = Math.max(1, Math.round(seconds * options.fps));
  const height = sourceAspect && sourceAspect > 0 ? Math.max(2, Math.round(options.width / sourceAspect)) : null;
  const totalPixels = height ? frames * options.width * height : null;
  const bytes = totalPixels ? Math.round(totalPixels * 0.28) : null;

  let blockedReason: string | null = null;
  if (seconds <= 0) {
    blockedReason = "请先选择一段时长大于 0 的片段";
  } else if (frames > GIF_MAX_FRAMES) {
    blockedReason = `预计 ${frames} 帧，超过单次上限 ${GIF_MAX_FRAMES} 帧，请缩短片段或降低帧率`;
  } else if (totalPixels && totalPixels > GIF_MAX_PIXELS) {
    blockedReason = "预计数据量过大，请降低输出宽度或帧率";
  }

  return { seconds, frames, height, totalPixels, bytes, blockedReason };
}

/** 抽帧与缩放滤镜链，两趟必须完全一致，否则调色板与画面对不上。 */
function buildFilterChain(options: GifOptions): string {
  // lanczos 缩放在缩小时锐度最好；width 为奇数也无妨，GIF 不要求偶数边长。
  return `fps=${options.fps},scale=${options.width}:-1:flags=lanczos`;
}

/** 第一趟：统计整段画面生成调色板。 */
export function buildPaletteArgs(inputPath: string, palettePath: string, options: GifOptions): string[] {
  const colors = Math.min(256, Math.max(2, Math.round(options.maxColors)));
  return [
    "-ss",
    String(Math.max(0, options.start).toFixed(3)),
    "-t",
    String(Math.max(0.04, options.end - options.start).toFixed(3)),
    "-i",
    inputPath,
    "-vf",
    // stats_mode=diff 只统计帧间变化区域，动态画面的调色板更贴合运动主体。
    `${buildFilterChain(options)},palettegen=max_colors=${colors}:stats_mode=diff`,
    "-y",
    palettePath,
  ];
}

/** 第二趟：套用调色板输出 GIF。 */
export function buildGifArgs(
  inputPath: string,
  palettePath: string,
  outputPath: string,
  options: GifOptions,
): string[] {
  const dither = GIF_DITHER_PROFILES[options.dither].value;
  return [
    "-ss",
    String(Math.max(0, options.start).toFixed(3)),
    "-t",
    String(Math.max(0.04, options.end - options.start).toFixed(3)),
    "-i",
    inputPath,
    "-i",
    palettePath,
    "-lavfi",
    `${buildFilterChain(options)}[x];[x][1:v]paletteuse=dither=${dither}:diff_mode=rectangle`,
    // GIF 复用器：-loop 0 为无限循环，n≥1 表示额外再播放 n 次。
    "-loop",
    String(options.loop === 0 ? 0 : Math.max(1, options.loop)),
    "-an",
    "-y",
    outputPath,
  ];
}

export function createGifOutputName(inputName: string, options: GifOptions): string {
  const base = inputName.replace(/\.[^.]+$/, "") || "视频";
  return `${base}-${options.width}px-${options.fps}fps.gif`;
}
