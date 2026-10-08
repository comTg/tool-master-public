// 工程记录水印（施工信息卡）的纯逻辑：排版、绘制、整图导出与拍摄时间读取。
// 与 React 无关，只依赖 Canvas 2D 与 exifr；预览和导出共用同一套绘制代码，只差画布尺寸。
//
// 版式从参考样张逐像素量出来（1706×1279 横图，蓝色标题栏 + 白色信息区 + 蓝色底栏的施工记录卡），
// 全部折算成 em，1em = 一个汉字的步进宽度（样张上约 44.2px）：
//   - 卡片宽 17.9em、外圆角 0.33em、距图片左 / 下边缘 0.63em；
//   - 标题栏高 2.08em：标题比正文大 1.25 倍并带 0.059em 字距，左侧 0.45em 的黄圆点，
//     标题在「圆点右缘 ~ 右内边距」之间居中（所以视觉上比卡片中线略偏右，样张就是这样）；
//   - 信息行：行高 1.28 倍字号（≈1.45em），每行上下各留 0.1em，左内边距 0.49em；
//     标签列宽 = 最长标签的自然宽度（字距 0.33em），短标签两端对齐撑满同一宽度（「天　　气」），
//     冒号中心在标签列右侧 0.27em，内容从标签列右侧 1em 处起排，放不下就折行、续行与首行对齐；
//   - 高亮行（样张最后一行「施工单位」）= 主题色底 + 白字，与普通行共用同一标签列。
// 样张的汉字是被横向压窄的（墨迹宽高比约 0.86），苹方 / 思源这类方正字形要横向乘 0.885 才对得上，
// 字号相应放大，保证一个汉字的步进仍是 1em；样张的数字却不窄，西文数字只收 0.95。
// 所以文字按「汉字 / 非汉字」切段，各自在自己的横向缩放下绘制（见 fillMixed）。
//
// em = 图片短边 × EM_PER_SHORT_SIDE × scale：横图竖图、大图小图上卡片占画面的比例一致。
// 排版在固定的测量字号下完成、以 em 为单位保存，绘制时再乘实际 em ——
// 预览（缩小的画布）与导出（原图）逐字折行一致，不会因为小字号下字宽取整而在预览里多折一行。
//
// 位置同理按比例存（见 Placement）：在预览上拖动、缩放后，导出原图和批量里的其他照片落在同一个相对位置。

import exifr from "exifr";
import { loadCanvasSource } from "./image-watermark";

/**
 * 元素在图片上的位置：左上角落在「活动范围」里的比例。活动范围 = 图片四周各扣掉边距、再扣掉元素自身后剩下的空间，
 * 0 = 贴左 / 上边距，1 = 贴右 / 下边距，四个角就是 0 / 1 的组合。
 * 存比例不存像素：批量导出时横图竖图、大图小图都落在同一个相对位置，元素也不会被拖出画面。
 */
export interface Placement {
  x: number;
  y: number;
}

/** 自动时间的格式：dot = 2026.09.28 16:20:47（样张）、dash = 2026-09-28 16:20:47、dot-minute = 2026.09.28 16:20、cn = 2026年09月28日 16:20 */
export type TimeFormat = "dot" | "dash" | "dot-minute" | "cn";

export type OutputFormat = "image/jpeg" | "image/png";

export interface InfoRow {
  /** 列表渲染用的稳定键，不参与绘制 */
  id: string;
  label: string;
  value: string;
  /** 主题色底 + 白字（样张最后一行「施工单位」的样式） */
  highlight: boolean;
  /** 内容自动取照片拍摄时间；开启时忽略 value */
  autoTime: boolean;
}

export interface CardStyle {
  /** 标题栏与高亮行的底色 */
  themeColor: string;
  /** 标题左侧的黄色圆点 */
  showDot: boolean;
  /** 卡片底色的不透明度，文字始终不透明 */
  bgOpacity: number;
  /** 整体缩放，1 = 样张比例 */
  scale: number;
  /** 卡片宽度（em）。标签太长放不下内容时会自动加宽 */
  widthEm: number;
  /** 卡片位置；四个角的预设只是它的特例 */
  position: Placement;
  /** 距图片边缘（em），即活动范围四周留出的边距 */
  marginEm: number;
  timeFormat: TimeFormat;
}

/** 右下角三行文字：第二行由普通文字和浅色底短语组成。只绘制用户填写的内容。 */
export interface CornerText {
  enabled: boolean;
  title: string;
  subtitle: string;
  badge: string;
  note: string;
  scale: number;
  /** 在预览上拖过的位置；null = 自动：贴右下角，与信息卡重叠时挪到卡片上方 */
  position: Placement | null;
}

export interface WatermarkTemplate {
  /** 标题栏文字，留空则不画标题栏 */
  title: string;
  rows: InfoRow[];
  style: CardStyle;
  cornerText: CornerText;
}

// ---------------------------------------------------------------------------
// 版式常量（单位 em，测量方式见文件头）
// ---------------------------------------------------------------------------

/** 样张短边 1279px 上一个汉字步进约 44.2px */
const EM_PER_SHORT_SIDE = 44.2 / 1279;
/** 汉字横向压缩系数：样张汉字墨迹约 41×46px，苹方同字号下接近正方形 */
const CJK_SCALE_X = 0.885;
/** 西文数字的横向系数：样张数字并不窄（「2」墨迹 24px、步进 28px），苹方数字只需略收一点 */
const LATIN_SCALE_X = 0.95;
/** 正文字号：汉字压缩后步进恰好 1em */
const BODY_FONT = 1 / CJK_SCALE_X;
const TITLE_FONT = 1.25;
const TITLE_TRACKING = 0.059;
/** 行高相对字号的倍数（正文行距 64px / 字号 50px） */
const LINE_RATIO = 1.28;
const BODY_LINE = BODY_FONT * LINE_RATIO;
const TITLE_LINE = TITLE_FONT * LINE_RATIO;
/** 整行墨迹（而非单个「国」字）在行框里居中还差的一点下移量，实测约 2px */
const INK_SHIFT = 0.04;
const ROW_PAD_Y = 0.1;
const HEADER_PAD_Y = 0.24;
const PAD_LEFT = 0.49;
/** 右内边距：样张只能确定落在 0.42~1em 之间，取 0.6 给折行判断留出余量 */
const PAD_RIGHT = 0.6;
const DOT_LEFT = 0.58;
const DOT_SIZE = 0.45;
/** 有圆点时标题折行宽度再让出一点，长标题的首字不至于贴着圆点 */
const TITLE_DOT_GAP = 0.3;
const LABEL_TRACKING = 0.33;
const COLON_OFFSET = 0.27;
const VALUE_OFFSET = 1.01;
const CORNER_RADIUS = 0.33;
/** 内容列至少留 7 个字宽：标签再长也只会把卡片撑宽，不会把内容挤成一两个字一行 */
const MIN_VALUE_WIDTH = 7;

const DOT_COLOR = "#fac240";
const BODY_BG = "#ffffff";
const DARK_TEXT = "#000000";
const LIGHT_TEXT = "#ffffff";

/** 样张笔画粗约 0.086 倍字号，对应苹方 / 思源的 Medium；系统没有中粗字重时浏览器自动回落常规体 */
const FONT_WEIGHT = 500;
const FONT_FAMILY =
  '"PingFang SC","HarmonyOS Sans SC","Source Han Sans SC","Noto Sans CJK SC","Noto Sans SC","Microsoft YaHei","Hiragino Sans GB",sans-serif';
/** 排版测量用的基准字号（px），足够大以避开小字号下的字宽取整 */
const MEASURE_PX = 100;

// ---------------------------------------------------------------------------
// 默认值与编辑器用的选项
// ---------------------------------------------------------------------------

export const MAX_ROWS = 12;
export const MAX_TITLE_LENGTH = 40;
/** 标签上限 8 字（「施工单位负责人」也才 7 字）；更长的标签会把整列两端对齐拉得很散 */
export const MAX_LABEL_LENGTH = 8;
export const MAX_VALUE_LENGTH = 100;
export const CORNER_TEXT_LIMITS = { title: 24, subtitle: 24, badge: 16, note: 60 } as const;

/** 滑杆范围；读取本地存储时也按它夹紧，避免手改的脏数据画出离谱的卡片 */
export const STYLE_RANGES = {
  bgOpacity: { min: 0.3, max: 1, step: 0.01 },
  scale: { min: 0.4, max: 2.5, step: 0.05 },
  widthEm: { min: 12, max: 32, step: 0.1 },
  marginEm: { min: 0, max: 4, step: 0.05 },
} as const;

/** 右下角文字的大小范围，含义同 STYLE_RANGES */
export const CORNER_TEXT_SCALE = { min: 0.5, max: 2, step: 0.05 } as const;

export const DEFAULT_STYLE: CardStyle = {
  // 样张蓝：实测底色约 rgb(22,170,252)，是 96% 不透明度叠在照片上的结果
  themeColor: "#12acff",
  showDot: true,
  bgOpacity: 0.96,
  scale: 1,
  widthEm: 17.9,
  position: { x: 0, y: 1 },
  marginEm: 0.63,
  timeFormat: "dot",
};

export const DEFAULT_CORNER_TEXT: CornerText = {
  enabled: false,
  title: "工程记录",
  subtitle: "现场照片",
  badge: "施工留痕",
  note: "编号：请填写",
  scale: 1,
  position: null,
};

/** 默认示例：字数与样张逐行一致（12 / 4 / 时间 / 空 / 13 / 6 字），折行位置也就与样张相同 */
export const DEFAULT_TEMPLATE: WatermarkTemplate = {
  title: "示例建设工程有限公司",
  rows: [
    { id: "r1", label: "施工区域", value: "示例大道东段至地铁站出口", highlight: false, autoTime: false },
    { id: "r2", label: "施工内容", value: "绿化养护", highlight: false, autoTime: false },
    { id: "r3", label: "拍摄时间", value: "", highlight: false, autoTime: true },
    { id: "r4", label: "天气", value: "", highlight: false, autoTime: false },
    { id: "r5", label: "地点", value: "示例市示例区·滨江体育公园", highlight: false, autoTime: false },
    { id: "r6", label: "施工单位", value: "示例建设集团", highlight: true, autoTime: false },
  ],
  style: DEFAULT_STYLE,
  cornerText: DEFAULT_CORNER_TEXT,
};

export const THEME_SWATCHES: { color: string; label: string }[] = [
  { color: "#12acff", label: "样张蓝" },
  { color: "#16a34a", label: "绿" },
  { color: "#f97316", label: "橙" },
  { color: "#dc2626", label: "红" },
  { color: "#1d4ed8", label: "深蓝" },
  { color: "#334155", label: "石墨" },
];

/** 卡片位置的四个快捷角 */
export const CARD_POSITIONS: { label: string; position: Placement }[] = [
  { label: "左下", position: { x: 0, y: 1 } },
  { label: "右下", position: { x: 1, y: 1 } },
  { label: "左上", position: { x: 0, y: 0 } },
  { label: "右上", position: { x: 1, y: 0 } },
];

/** 旧版本只能选四个角，草稿和模板里存的是 corner 字段，读出时换算成比例 */
const LEGACY_CORNERS = new Map<unknown, Placement>([
  ["bottom-left", { x: 0, y: 1 }],
  ["bottom-right", { x: 1, y: 1 }],
  ["top-left", { x: 0, y: 0 }],
  ["top-right", { x: 1, y: 0 }],
]);

export const TIME_FORMAT_LIST: TimeFormat[] = ["dot", "dash", "dot-minute", "cn"];

let rowSeq = 0;

/** 新行的 id。只在浏览器里调用（默认模板用固定 id，避免服务端与客户端渲染不一致）。 */
export function createRowId(): string {
  rowSeq += 1;
  return `r${Date.now().toString(36)}${rowSeq}${Math.random().toString(36).slice(2, 6)}`;
}

export function createRow(patch: Partial<Omit<InfoRow, "id">> = {}): InfoRow {
  return { id: createRowId(), label: "", value: "", highlight: false, autoTime: false, ...patch };
}

// ---------------------------------------------------------------------------
// 数据清洗：本地存储里读出来的东西一律过一遍，旧版本 / 手改坏的数据只会回落到默认值
// ---------------------------------------------------------------------------

/** 按码点截断，不会把 emoji / 生僻字的代理对切成两半 */
function clipText(value: unknown, max: number): string {
  return typeof value === "string" ? Array.from(value).slice(0, max).join("") : "";
}

function clampNumber(value: unknown, range: { min: number; max: number }, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(range.max, Math.max(range.min, value));
}

const UNIT_RANGE = { min: 0, max: 1 };

function normalizePlacement(raw: unknown): Placement | null {
  if (!raw || typeof raw !== "object") return null;
  const { x, y } = raw as Record<string, unknown>;
  const nx = clampNumber(x, UNIT_RANGE, Number.NaN);
  const ny = clampNumber(y, UNIT_RANGE, Number.NaN);
  return Number.isNaN(nx) || Number.isNaN(ny) ? null : { x: nx, y: ny };
}

function normalizeStyle(raw: unknown): CardStyle {
  const s = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_STYLE;
  return {
    themeColor:
      typeof s.themeColor === "string" && /^#[0-9a-f]{6}$/i.test(s.themeColor)
        ? s.themeColor.toLowerCase()
        : d.themeColor,
    showDot: typeof s.showDot === "boolean" ? s.showDot : d.showDot,
    bgOpacity: clampNumber(s.bgOpacity, STYLE_RANGES.bgOpacity, d.bgOpacity),
    scale: clampNumber(s.scale, STYLE_RANGES.scale, d.scale),
    widthEm: clampNumber(s.widthEm, STYLE_RANGES.widthEm, d.widthEm),
    position: normalizePlacement(s.position) ?? LEGACY_CORNERS.get(s.corner) ?? d.position,
    marginEm: clampNumber(s.marginEm, STYLE_RANGES.marginEm, d.marginEm),
    timeFormat: TIME_FORMAT_LIST.includes(s.timeFormat as TimeFormat) ? (s.timeFormat as TimeFormat) : d.timeFormat,
  };
}

function normalizeCornerText(raw: unknown): CornerText {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    enabled: value.enabled === true,
    title:
      typeof value.title === "string" ? clipText(value.title, CORNER_TEXT_LIMITS.title) : DEFAULT_CORNER_TEXT.title,
    subtitle:
      typeof value.subtitle === "string"
        ? clipText(value.subtitle, CORNER_TEXT_LIMITS.subtitle)
        : DEFAULT_CORNER_TEXT.subtitle,
    badge:
      typeof value.badge === "string" ? clipText(value.badge, CORNER_TEXT_LIMITS.badge) : DEFAULT_CORNER_TEXT.badge,
    note: typeof value.note === "string" ? clipText(value.note, CORNER_TEXT_LIMITS.note) : DEFAULT_CORNER_TEXT.note,
    scale: clampNumber(value.scale, CORNER_TEXT_SCALE, DEFAULT_CORNER_TEXT.scale),
    position: normalizePlacement(value.position),
  };
}

/** 校验并补全一份模板；完全不像模板的输入返回 null。 */
export function normalizeTemplate(raw: unknown): WatermarkTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const rows: InfoRow[] = [];
  if (Array.isArray(data.rows)) {
    for (const item of data.rows.slice(0, MAX_ROWS)) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      let id = typeof row.id === "string" && row.id ? row.id.slice(0, 40) : createRowId();
      if (seen.has(id)) id = createRowId();
      seen.add(id);
      rows.push({
        id,
        label: clipText(row.label, MAX_LABEL_LENGTH),
        value: clipText(row.value, MAX_VALUE_LENGTH),
        highlight: row.highlight === true,
        autoTime: row.autoTime === true,
      });
    }
  }
  return {
    title: clipText(data.title, MAX_TITLE_LENGTH),
    rows,
    style: normalizeStyle(data.style),
    cornerText: normalizeCornerText(data.cornerText),
  };
}

// ---------------------------------------------------------------------------
// 拍摄时间
// ---------------------------------------------------------------------------

export type PhotoTimeSource = "exif" | "file" | "paste";

export interface PhotoTime {
  date: Date;
  /**
   * exif = 照片自带的拍摄时间；file = 没有 EXIF（截图、微信转发过的图），退回文件修改时间；
   * paste = 从剪贴板粘贴的截图 / 复制的图片，只有像素没有文件信息，用粘贴时刻
   */
  source: PhotoTimeSource;
}

const pad2 = (value: number) => String(value).padStart(2, "0");

export function formatPhotoTime(date: Date, format: TimeFormat): string {
  const y = date.getFullYear();
  const mo = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const h = pad2(date.getHours());
  const mi = pad2(date.getMinutes());
  const s = pad2(date.getSeconds());
  switch (format) {
    case "dash":
      return `${y}-${mo}-${d} ${h}:${mi}:${s}`;
    case "dot-minute":
      return `${y}.${mo}.${d} ${h}:${mi}`;
    case "cn":
      return `${y}年${mo}月${d}日 ${h}:${mi}`;
    default:
      return `${y}.${mo}.${d} ${h}:${mi}:${s}`;
  }
}

const EXIF_TIME_TAGS = ["DateTimeOriginal", "CreateDate", "ModifyDate"];

/**
 * 读取照片的拍摄时间：EXIF 原始拍摄时间 → 数字化时间 → 修改时间；都没有时，
 * 剪贴板粘贴来的图片（给了 pastedAt）用粘贴时刻，其余用文件修改时间。
 * EXIF 时间不带时区，exifr 按本地时间还原成 Date，再用本地字段格式化，显示的就是相机上的钟点。
 */
export async function readPhotoTime(file: File, pastedAt?: Date): Promise<PhotoTime> {
  try {
    const tags = (await exifr.parse(file, EXIF_TIME_TAGS)) as Record<string, unknown> | undefined;
    for (const key of EXIF_TIME_TAGS) {
      const value = tags?.[key];
      if (value instanceof Date && !Number.isNaN(value.getTime())) return { date: value, source: "exif" };
    }
  } catch {
    // 没有 EXIF 或格式不支持，走下面的兜底
  }
  if (pastedAt) return { date: pastedAt, source: "paste" };
  return { date: new Date(file.lastModified || Date.now()), source: "file" };
}

// ---------------------------------------------------------------------------
// 分词与折行
// ---------------------------------------------------------------------------

// 特殊字符一律写成码点：格式化工具会把 \u 转义还原成字面字符，全角空格这类在源码里根本看不见

/** 中日韩文字、全角标点与全角空格所在的码点区间：逐字成词，可在任意两字之间断行 */
const CJK_RANGES: [number, number][] = [
  [0x2e80, 0x2fdf], // 部首、康熙部首
  [0x3000, 0x303f], // 全角空格与中文标点
  [0x3040, 0x30ff], // 假名（含全角间隔号 U+30FB）
  [0x3100, 0x312f], // 注音
  [0x3200, 0x32ff], // 带圈字符
  [0x3400, 0x4dbf], // 扩展 A
  [0x4e00, 0x9fff], // 基本汉字
  [0xf900, 0xfaff], // 兼容汉字
  [0xfe30, 0xfe4f], // 竖排兼容标点
  [0xff00, 0xffef], // 全角 ASCII 与半角片假名
  [0x20000, 0x3134f], // 扩展 B ~ G
];
const IDEOGRAPHIC_SPACE = String.fromCodePoint(0x3000);
const MIDDLE_DOT = String.fromCodePoint(0x00b7);
const FULLWIDTH_MIDDLE_DOT = String.fromCodePoint(0x30fb);
/** 避头标点：放不下时悬挂在上一行末尾，而不是孤零零地折到下一行行首 */
const NO_LINE_START = new Set(Array.from("，。、；：？！）】》」』’”…％,.;:?!)]}%"));

function isCjk(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return CJK_RANGES.some(([from, to]) => code >= from && code <= to);
}

/** 半角空白。全角空格当作一个汉字宽的字符保留，方便手动对齐 */
function isSpace(ch: string): boolean {
  return ch !== IDEOGRAPHIC_SPACE && /\s/.test(ch);
}

/**
 * 输入法打出的间隔号「·」（U+00B7）在苹方等字体里只有半个字宽，中文排版里它占一个字位，
 * 样张「锦江区·锦江体」也是全宽的。换成全宽的 U+30FB，折行位置才会与样张一致。
 */
function normalizeGlyphs(text: string): string {
  return text.split(MIDDLE_DOT).join(FULLWIDTH_MIDDLE_DOT);
}

/** 切成排版单位：每个汉字 / 全角标点单独一个，连续的西文数字合成一个词，半角空白记为 " " */
function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let word = "";
  const flush = () => {
    if (word) tokens.push(word);
    word = "";
  };
  for (const ch of Array.from(text)) {
    if (isSpace(ch)) {
      flush();
      tokens.push(" ");
    } else if (isCjk(ch)) {
      flush();
      tokens.push(ch);
    } else {
      word += ch;
    }
  }
  flush();
  return tokens;
}

/**
 * 贪心折行。measure 返回整段文字的宽度（与 maxWidth 同单位）。
 * 显式换行优先；汉字之间随处可断；西文单词尽量整词换行，单词本身超宽才逐字硬断；避头标点悬挂。
 * 空字符串返回 [""]，保证空内容也占一行（样张里「天气」没有内容也照样占一行）。
 */
export function wrapText(measure: (text: string) => number, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    const breakLine = () => {
      lines.push(line.trimEnd());
      line = "";
    };
    const placeByChar = (token: string) => {
      for (const ch of Array.from(token)) {
        if (line.trim() && measure(line + ch) > maxWidth) breakLine();
        line += ch;
      }
    };
    for (const token of tokenize(paragraph)) {
      if (token === " ") {
        if (line) line += " ";
        continue;
      }
      if (measure(line + token) <= maxWidth) {
        line += token;
        continue;
      }
      if (line.trim() && NO_LINE_START.has(token)) {
        line += token;
        continue;
      }
      if (line.trim()) breakLine();
      line = "";
      if (measure(token) <= maxWidth) line = token;
      else placeByChar(token);
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

// ---------------------------------------------------------------------------
// 排版
// ---------------------------------------------------------------------------

export interface CardRowLayout {
  /** 行顶（em，相对卡片顶部） */
  y: number;
  height: number;
  highlight: boolean;
  /** 两端对齐后的标签各单位及其左缘 x */
  labelUnits: { text: string; x: number }[];
  /** 冒号中心 x；没有标签的行不画冒号 */
  colonX: number | null;
  valueX: number;
  lines: string[];
}

export interface CardLayout {
  width: number;
  height: number;
  headerHeight: number;
  /** 标题带字距只能逐字画，这里直接给出每行每个字的左缘 x（已按整行居中） */
  titleLines: { text: string; x: number }[][];
  dot: boolean;
  rows: CardRowLayout[];
  /** 基线相对行中线的下移量：让汉字墨迹在行框里垂直居中（正文 / 标题各一档） */
  bodyBaseline: number;
  titleBaseline: number;
}

function fontOf(sizePx: number): string {
  // 字号不取整：测量与绘制都依赖「汉字步进恰好 1em」，截成两位小数会让每个字差出一丝
  return `${FONT_WEIGHT} ${Math.max(1, sizePx)}px ${FONT_FAMILY}`;
}

/**
 * 以当前 ctx.font 量出汉字墨迹中心到基线的距离（em），再补上 INK_SHIFT；
 * 老浏览器没有墨迹度量时按常见黑体比例估算。
 */
function inkBaseline(ctx: CanvasRenderingContext2D, fontEm: number): number {
  const metrics = ctx.measureText("国");
  const ascent = metrics.actualBoundingBoxAscent;
  const descent = metrics.actualBoundingBoxDescent;
  if (!Number.isFinite(ascent) || !Number.isFinite(descent) || ascent + descent <= 0) return fontEm * 0.34 + INK_SHIFT;
  return (ascent - descent) / 2 / MEASURE_PX + INK_SHIFT;
}

/** 切成「汉字 / 非汉字」连续片段，两类字形的横向缩放不同 */
function scriptRuns(text: string): { text: string; cjk: boolean }[] {
  const runs: { text: string; cjk: boolean }[] = [];
  for (const ch of Array.from(text)) {
    const cjk = isCjk(ch);
    const last = runs[runs.length - 1];
    if (last && last.cjk === cjk) last.text += ch;
    else runs.push({ text: ch, cjk });
  }
  return runs;
}

/** 当前 ctx.font 下的排版宽度（px），已计入各片段的横向缩放 */
function mixedWidth(ctx: CanvasRenderingContext2D, text: string): number {
  let width = 0;
  for (const run of scriptRuns(text))
    width += ctx.measureText(run.text).width * (run.cjk ? CJK_SCALE_X : LATIN_SCALE_X);
  return width;
}

/** 从 x 起逐段写字，每段在自己的横向缩放下绘制（textAlign 须为 left） */
function fillMixed(ctx: CanvasRenderingContext2D, text: string, x: number, baseline: number): void {
  let cursor = x;
  for (const run of scriptRuns(text)) {
    const scale = run.cjk ? CJK_SCALE_X : LATIN_SCALE_X;
    ctx.save();
    ctx.translate(cursor, baseline);
    ctx.scale(scale, 1);
    ctx.fillText(run.text, 0, 0);
    ctx.restore();
    cursor += ctx.measureText(run.text).width * scale;
  }
}

function labelUnits(label: string): string[] {
  return tokenize(label).filter((token) => token !== " " && token !== IDEOGRAPHIC_SPACE);
}

/** 标签两端对齐：首字贴左、末字贴右，中间等距；单个单位靠左 */
function justify(units: { text: string; width: number }[], boxWidth: number, left: number) {
  if (units.length <= 1) return units.map((unit) => ({ text: unit.text, x: left }));
  const total = units.reduce((sum, unit) => sum + unit.width, 0);
  const gap = (boxWidth - total) / (units.length - 1);
  let x = left;
  return units.map((unit) => {
    const placed = { text: unit.text, x };
    x += unit.width + gap;
    return placed;
  });
}

/**
 * 计算卡片版式（单位 em）。timeText 是「自动时间」行要显示的文字。
 * 标题、所有行都为空时返回 null（什么也不画）。会临时改写 ctx.font，结束前还原。
 */
export function layoutCard(
  ctx: CanvasRenderingContext2D,
  template: WatermarkTemplate,
  timeText: string,
): CardLayout | null {
  const { style } = template;
  const title = normalizeGlyphs(template.title.trim());
  const rows = template.rows
    .map((row) => ({
      row,
      label: normalizeGlyphs(row.label.trim()),
      value: normalizeGlyphs((row.autoTime ? timeText : row.value).trim()),
    }))
    // 标签和内容都空的行（刚添加还没填）不画；自动时间行即使时间还没读出来也先占位，避免版面跳动
    .filter((item) => item.label || item.value || item.row.autoTime);
  if (!title && rows.length === 0) return null;

  ctx.save();
  try {
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    const measure = (text: string) => mixedWidth(ctx, text) / MEASURE_PX;

    ctx.font = fontOf(BODY_FONT * MEASURE_PX);
    const bodyBaseline = inkBaseline(ctx, BODY_FONT);
    const unitsPerRow = rows.map((item) => labelUnits(item.label).map((text) => ({ text, width: measure(text) })));
    const labelWidth = unitsPerRow.reduce((max, units) => {
      if (!units.length) return max;
      const natural = units.reduce((sum, unit) => sum + unit.width, 0) + (units.length - 1) * LABEL_TRACKING;
      return Math.max(max, natural);
    }, 0);
    const labeledValueX = PAD_LEFT + labelWidth + VALUE_OFFSET;
    const minWidth = (labelWidth > 0 ? labeledValueX : PAD_LEFT) + MIN_VALUE_WIDTH + PAD_RIGHT;
    const width = Math.max(style.widthEm, minWidth);

    const layoutRows: CardRowLayout[] = [];
    let titleLines: CardLayout["titleLines"] = [];
    let headerHeight = 0;
    let titleBaseline = 0;

    if (title) {
      ctx.font = fontOf(TITLE_FONT * MEASURE_PX);
      titleBaseline = inkBaseline(ctx, TITLE_FONT);
      const titleLeft = style.showDot ? DOT_LEFT + DOT_SIZE : DOT_LEFT;
      const titleRight = width - DOT_LEFT;
      const centerX = (titleLeft + titleRight) / 2;
      const measureTitle = (text: string) => measure(text) + Math.max(0, Array.from(text).length - 1) * TITLE_TRACKING;
      const lines = wrapText(measureTitle, title, titleRight - titleLeft - (style.showDot ? TITLE_DOT_GAP : 0));
      titleLines = lines.map((line) => {
        const chars = Array.from(line).map((text) => ({ text, width: measure(text) }));
        const lineWidth = chars.reduce((sum, ch) => sum + ch.width, 0) + Math.max(0, chars.length - 1) * TITLE_TRACKING;
        let x = centerX - lineWidth / 2;
        return chars.map((ch) => {
          const placed = { text: ch.text, x };
          x += ch.width + TITLE_TRACKING;
          return placed;
        });
      });
      headerHeight = HEADER_PAD_Y * 2 + titleLines.length * TITLE_LINE;
      ctx.font = fontOf(BODY_FONT * MEASURE_PX);
    }

    let cursor = headerHeight;
    rows.forEach((item, index) => {
      const units = unitsPerRow[index];
      const labeled = units.length > 0;
      const valueX = labeled ? labeledValueX : PAD_LEFT;
      const lines = wrapText(measure, item.value, width - PAD_RIGHT - valueX);
      const height = ROW_PAD_Y * 2 + lines.length * BODY_LINE;
      layoutRows.push({
        y: cursor,
        height,
        highlight: item.row.highlight,
        labelUnits: justify(units, labelWidth, PAD_LEFT),
        colonX: labeled ? PAD_LEFT + labelWidth + COLON_OFFSET : null,
        valueX,
        lines,
      });
      cursor += height;
    });

    return {
      width,
      height: cursor,
      headerHeight,
      titleLines,
      dot: Boolean(title) && style.showDot,
      rows: layoutRows,
      bodyBaseline,
      titleBaseline,
    };
  } finally {
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// 摆放：信息卡和右下角文字共用一套「比例 ↔ 像素」换算
// ---------------------------------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 元素在某个缩放下的像素尺寸，以及活动范围四周留出的边距（px） */
export interface ElementBox {
  width: number;
  height: number;
  margin: number;
}

/** 比例 → 元素左上角（px）。元素比活动范围还大时范围是负的：0 / 1 仍分别对齐左 / 右边距，多出来的部分伸出画面 */
export function placementOrigin(
  imageWidth: number,
  imageHeight: number,
  box: ElementBox,
  placement: Placement,
): { x: number; y: number } {
  return {
    x: box.margin + placement.x * (imageWidth - box.margin * 2 - box.width),
    y: box.margin + placement.y * (imageHeight - box.margin * 2 - box.height),
  };
}

/**
 * 元素左上角（px）→ 比例，夹在 0~1，所以拖到边上会停在边距处。
 * 某一轴的活动范围不足 1px 时这一轴动不了，比例沿用 fallback。
 */
export function placementFromOrigin(
  imageWidth: number,
  imageHeight: number,
  box: ElementBox,
  origin: { x: number; y: number },
  fallback: Placement,
): Placement {
  const axis = (value: number, image: number, size: number, previous: number) => {
    const travel = image - box.margin * 2 - size;
    if (Math.abs(travel) < 1) return previous;
    return Math.min(1, Math.max(0, (value - box.margin) / travel));
  };
  return {
    x: axis(origin.x, imageWidth, box.width, fallback.x),
    y: axis(origin.y, imageHeight, box.height, fallback.y),
  };
}

/** 图片尺寸 → 1em 对应的像素 */
export function cardEm(imageWidth: number, imageHeight: number, scale: number): number {
  return EM_PER_SHORT_SIDE * Math.min(imageWidth, imageHeight) * scale;
}

/** 信息卡在指定缩放下的尺寸与边距（px）。版式本身与缩放无关，边距也以 em 计、随缩放一起变 */
export function cardBox(
  imageWidth: number,
  imageHeight: number,
  layout: CardLayout,
  style: CardStyle,
  scale: number = style.scale,
): ElementBox {
  const em = cardEm(imageWidth, imageHeight, scale);
  return { width: layout.width * em, height: layout.height * em, margin: style.marginEm * em };
}

// ---------------------------------------------------------------------------
// 绘制
// ---------------------------------------------------------------------------

/** 主题色够深就配白字（样张的蓝底白字）；换成黄、浅绿这类浅色时自动改黑字，避免看不清 */
export function themeTextColor(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  if (!Number.isFinite(n)) return LIGHT_TEXT;
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  return luminance > 0.5 ? DARK_TEXT : LIGHT_TEXT;
}

function roundRectPath(ctx: CanvasRenderingContext2D, w: number, h: number, radius: number): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(w - r, 0);
  ctx.arcTo(w, 0, w, r, r);
  ctx.lineTo(w, h - r);
  ctx.arcTo(w, h, w - r, h, r);
  ctx.lineTo(r, h);
  ctx.arcTo(0, h, 0, h - r, r);
  ctx.lineTo(0, r);
  ctx.arcTo(0, 0, r, 0, r);
  ctx.closePath();
}

export function drawCard(
  ctx: CanvasRenderingContext2D,
  layout: CardLayout,
  style: CardStyle,
  origin: { x: number; y: number },
  em: number,
): void {
  // 色块边界全部取整到像素：半透明底色下，相邻色块在同一个像素上各盖一半会叠出一条发亮的缝
  const snap = (value: number) => Math.round(value * em);
  const width = snap(layout.width);
  const height = snap(layout.height);
  const onTheme = themeTextColor(style.themeColor);

  ctx.save();
  ctx.translate(Math.round(origin.x), Math.round(origin.y));
  roundRectPath(ctx, width, height, CORNER_RADIUS * em);
  ctx.clip();

  ctx.globalAlpha = Math.min(1, Math.max(0, style.bgOpacity));
  if (layout.headerHeight > 0) {
    ctx.fillStyle = style.themeColor;
    ctx.fillRect(0, 0, width, snap(layout.headerHeight));
  }
  for (const row of layout.rows) {
    const top = snap(row.y);
    ctx.fillStyle = row.highlight ? style.themeColor : BODY_BG;
    ctx.fillRect(0, top, width, snap(row.y + row.height) - top);
  }
  ctx.globalAlpha = 1;

  if (layout.dot) {
    ctx.fillStyle = DOT_COLOR;
    ctx.beginPath();
    ctx.arc((DOT_LEFT + DOT_SIZE / 2) * em, (layout.headerHeight / 2) * em, (DOT_SIZE / 2) * em, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  if (layout.titleLines.length) {
    ctx.font = fontOf(TITLE_FONT * em);
    ctx.fillStyle = onTheme;
    layout.titleLines.forEach((line, index) => {
      const baseline = (HEADER_PAD_Y + (index + 0.5) * TITLE_LINE + layout.titleBaseline) * em;
      for (const ch of line) fillMixed(ctx, ch.text, ch.x * em, baseline);
    });
  }

  ctx.font = fontOf(BODY_FONT * em);
  for (const row of layout.rows) {
    ctx.fillStyle = row.highlight ? onTheme : DARK_TEXT;
    const baseline = (row.y + ROW_PAD_Y + BODY_LINE / 2 + layout.bodyBaseline) * em;
    for (const unit of row.labelUnits) fillMixed(ctx, unit.text, unit.x * em, baseline);
    if (row.colonX !== null) {
      // 半角冒号按字宽居中摆在 colonX 上：样张就是贴着基线的西文冒号，不是全角「：」
      fillMixed(ctx, ":", row.colonX * em - mixedWidth(ctx, ":") / 2, baseline);
    }
    row.lines.forEach((line, index) => {
      if (line) fillMixed(ctx, line, row.valueX * em, baseline + index * BODY_LINE * em);
    });
  }
  ctx.restore();
}

/** 右下角文字没拖过时的位置：贴右下角 */
const CORNER_TEXT_AUTO: Placement = { x: 1, y: 1 };

const cornerFont = (sizePx: number) => `700 ${sizePx}px ${FONT_FAMILY}`;

function boldWidth(ctx: CanvasRenderingContext2D, text: string, sizePx: number): number {
  if (!text) return 0;
  ctx.save();
  ctx.font = cornerFont(sizePx);
  const { width } = ctx.measureText(text);
  ctx.restore();
  return width;
}

/** 右下角文字量出来的尺寸。各行宽高都是未缩放的自然尺寸，整块再统一乘 fit */
interface CornerTextMetrics {
  em: number;
  title: string;
  subtitle: string;
  badge: string;
  note: string;
  titleSize: number;
  secondSize: number;
  noteSize: number;
  badgePadX: number;
  badgePadY: number;
  /** 第二行普通文字与浅色底短语之间的空隙 */
  gap: number;
  titleWidth: number;
  subtitleWidth: number;
  badgeWidth: number;
  secondWidth: number;
  noteWidth: number;
  titleHeight: number;
  secondHeight: number;
  noteHeight: number;
  naturalWidth: number;
  /** 文字过长时整体缩小的倍数，避免在竖图和小图上越界 */
  fit: number;
  /** 乘过 fit 的整块尺寸与边距 */
  box: ElementBox;
}

export interface CornerTextLayout extends CornerTextMetrics {
  rect: Rect;
  /** 各行在块内的对齐：贴右下角时靠右；拖到别处后按所在位置靠左 / 居中 / 靠右 */
  align: "left" | "center" | "right";
}

/** 按图片短边定字号并量出各行宽度；没有可画的内容返回 null */
function measureCornerText(
  ctx: CanvasRenderingContext2D,
  imageWidth: number,
  imageHeight: number,
  content: CornerText,
): CornerTextMetrics | null {
  if (!content.enabled) return null;
  const title = content.title.trim();
  const subtitle = content.subtitle.trim();
  const badge = content.badge.trim();
  const note = content.note.trim();
  if (!title && !subtitle && !badge && !note) return null;

  const em = cardEm(imageWidth, imageHeight, content.scale);
  const margin = Math.max(4, em * 0.45);
  const titleSize = em * 1.18;
  const secondSize = em * 0.73;
  const noteSize = em * 0.48;
  const badgePadX = secondSize * 0.17;
  const badgePadY = secondSize * 0.09;
  const gap = subtitle && badge ? secondSize * 0.18 : 0;

  const titleWidth = boldWidth(ctx, title, titleSize);
  const subtitleWidth = boldWidth(ctx, subtitle, secondSize);
  const badgeWidth = badge ? boldWidth(ctx, badge, secondSize) + badgePadX * 2 : 0;
  const secondWidth = subtitleWidth + gap + badgeWidth;
  const noteWidth = boldWidth(ctx, note, noteSize);
  const naturalWidth = Math.max(titleWidth, secondWidth, noteWidth);
  if (naturalWidth <= 0) return null;

  const maxWidth = Math.max(1, Math.min(imageWidth - margin * 2, imageWidth * (imageWidth < imageHeight ? 0.85 : 0.6)));
  const fit = Math.min(1, Math.max(0.01, maxWidth / naturalWidth));
  const titleHeight = title ? titleSize * 1.26 : 0;
  const secondHeight = secondWidth ? secondSize + badgePadY * 2 + secondSize * 0.13 : 0;
  const noteHeight = note ? noteSize * 1.18 : 0;
  return {
    em,
    title,
    subtitle,
    badge,
    note,
    titleSize,
    secondSize,
    noteSize,
    badgePadX,
    badgePadY,
    gap,
    titleWidth,
    subtitleWidth,
    badgeWidth,
    secondWidth,
    noteWidth,
    titleHeight,
    secondHeight,
    noteHeight,
    naturalWidth,
    fit,
    box: { width: naturalWidth * fit, height: (titleHeight + secondHeight + noteHeight) * fit, margin },
  };
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * 右下角文字的位置与对齐。没拖过时贴右下角，与信息卡重叠就挪到卡片上方（上方放得下才挪）；
 * 拖过就按记下的比例摆，不再自动避让——放在哪就是哪。
 */
export function layoutCornerText(
  ctx: CanvasRenderingContext2D,
  imageWidth: number,
  imageHeight: number,
  content: CornerText,
  card: Rect | null,
): CornerTextLayout | null {
  const metrics = measureCornerText(ctx, imageWidth, imageHeight, content);
  if (!metrics) return null;
  const { box } = metrics;
  const { position } = content;
  const origin = placementOrigin(imageWidth, imageHeight, box, position ?? CORNER_TEXT_AUTO);
  if (!position && card && rectsOverlap(card, { ...origin, width: box.width, height: box.height })) {
    const above = card.y - metrics.em * 0.25;
    if (above - box.height >= box.margin) origin.y = above - box.height;
  }
  const align = !position || position.x > 2 / 3 ? "right" : position.x < 1 / 3 ? "left" : "center";
  return { ...metrics, rect: { ...origin, width: box.width, height: box.height }, align };
}

function drawCornerText(ctx: CanvasRenderingContext2D, layout: CornerTextLayout): void {
  const { rect, fit, em, naturalWidth, align } = layout;
  // 每行在块内的起点：较短的行按对齐方式推到左 / 中 / 右
  const lineLeft = (width: number) =>
    align === "left" ? 0 : align === "center" ? (naturalWidth - width) / 2 : naturalWidth - width;

  ctx.save();
  try {
    ctx.translate(rect.x, rect.y);
    ctx.scale(fit, fit);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx.shadowBlur = Math.max(1, em * 0.09);
    ctx.shadowOffsetY = em * 0.025;

    let y = 0;
    if (layout.title) {
      ctx.font = cornerFont(layout.titleSize);
      ctx.fillText(layout.title, lineLeft(layout.titleWidth), y + layout.titleHeight / 2);
      y += layout.titleHeight;
    }
    if (layout.secondWidth) {
      ctx.font = cornerFont(layout.secondSize);
      const centerY = y + layout.secondHeight / 2;
      const left = lineLeft(layout.secondWidth);
      // 先画浅色底短语再画普通文字：普通文字的阴影会略微压到短语底色上，与原来的效果保持一致
      if (layout.badge) {
        const badgeLeft = left + layout.subtitleWidth + layout.gap;
        const badgeHeight = layout.secondSize + layout.badgePadY * 2;
        ctx.save();
        ctx.shadowColor = "transparent";
        ctx.fillStyle = "rgba(255, 255, 255, 0.84)";
        ctx.fillRect(badgeLeft, centerY - badgeHeight / 2, layout.badgeWidth, badgeHeight);
        ctx.fillStyle = "#263238";
        ctx.fillText(layout.badge, badgeLeft + layout.badgePadX, centerY);
        ctx.restore();
      }
      if (layout.subtitle) ctx.fillText(layout.subtitle, left, centerY);
      y += layout.secondHeight;
    }
    if (layout.note) {
      ctx.font = cornerFont(layout.noteSize);
      ctx.fillText(layout.note, lineLeft(layout.noteWidth), y + layout.noteHeight / 2);
    }
  } finally {
    ctx.restore();
  }
}

/** 一张图上排好的水印：信息卡与右下角文字各自的版式和位置（px）。预览拿它画画布、摆拖动框，导出拿它直接画 */
export interface WatermarkScene {
  card: { layout: CardLayout; em: number; rect: Rect } | null;
  cornerText: CornerTextLayout | null;
}

export function layoutWatermark(
  ctx: CanvasRenderingContext2D,
  imageWidth: number,
  imageHeight: number,
  template: WatermarkTemplate,
  timeText: string,
): WatermarkScene {
  const layout = layoutCard(ctx, template, timeText);
  let card: WatermarkScene["card"] = null;
  if (layout) {
    const box = cardBox(imageWidth, imageHeight, layout, template.style);
    const origin = placementOrigin(imageWidth, imageHeight, box, template.style.position);
    card = {
      layout,
      em: cardEm(imageWidth, imageHeight, template.style.scale),
      rect: { ...origin, width: box.width, height: box.height },
    };
  }
  return { card, cornerText: layoutCornerText(ctx, imageWidth, imageHeight, template.cornerText, card?.rect ?? null) };
}

export function drawWatermarkScene(ctx: CanvasRenderingContext2D, scene: WatermarkScene, style: CardStyle): void {
  if (scene.card) drawCard(ctx, scene.card.layout, style, scene.card.rect, scene.card.em);
  if (scene.cornerText) drawCornerText(ctx, scene.cornerText);
}

/** 在已画好照片的画布上叠加信息卡和右下角文字 */
export function drawWatermark(
  ctx: CanvasRenderingContext2D,
  imageWidth: number,
  imageHeight: number,
  template: WatermarkTemplate,
  timeText: string,
): WatermarkScene {
  const scene = layoutWatermark(ctx, imageWidth, imageHeight, template, timeText);
  drawWatermarkScene(ctx, scene, template.style);
  return scene;
}

// ---------------------------------------------------------------------------
// 拖动与缩放：预览上的手势换算回模板参数
// ---------------------------------------------------------------------------

export type WatermarkElement = "card" | "cornerText";

/**
 * 缩放后要停在图片 (x, y) 处的那个点，在元素里的相对位置是 (u, v)：
 * 拖右下角把手时是左上角 (0, 0)（对角不动），双指捏合时是两指中点，单纯平移时是左上角。
 */
export interface ElementAnchor {
  x: number;
  y: number;
  u: number;
  v: number;
}

/**
 * 手势落回模板：新缩放（超出范围先夹紧）+ 锚点 → 元素的缩放与位置比例。坐标都在 scene 所在的那张图上。
 * 信息卡的版式与缩放无关，直接复用 scene 里的；右下角文字要按新字号重新量（过长时的整体缩小会跟着变）。
 * 拖过的右下角文字从此按比例摆放，不再自动避让信息卡。元素不存在时原样返回。
 */
export function transformElement(
  ctx: CanvasRenderingContext2D,
  imageWidth: number,
  imageHeight: number,
  template: WatermarkTemplate,
  scene: WatermarkScene,
  element: WatermarkElement,
  scale: number,
  anchor: ElementAnchor,
): WatermarkTemplate {
  const originOf = (box: ElementBox) => ({ x: anchor.x - anchor.u * box.width, y: anchor.y - anchor.v * box.height });
  if (element === "card") {
    if (!scene.card) return template;
    const { style } = template;
    const nextScale = clampNumber(scale, STYLE_RANGES.scale, style.scale);
    const box = cardBox(imageWidth, imageHeight, scene.card.layout, style, nextScale);
    const position = placementFromOrigin(imageWidth, imageHeight, box, originOf(box), style.position);
    return { ...template, style: { ...style, scale: nextScale, position } };
  }
  const content = template.cornerText;
  const nextScale = clampNumber(scale, CORNER_TEXT_SCALE, content.scale);
  const metrics = measureCornerText(ctx, imageWidth, imageHeight, { ...content, scale: nextScale });
  if (!metrics) return template;
  const fallback = content.position ?? CORNER_TEXT_AUTO;
  const position = placementFromOrigin(imageWidth, imageHeight, metrics.box, originOf(metrics.box), fallback);
  return { ...template, cornerText: { ...content, scale: nextScale, position } };
}

// ---------------------------------------------------------------------------
// 预览底图与导出
// ---------------------------------------------------------------------------

export interface PreviewSource {
  /** 缩小后的照片位图 */
  canvas: HTMLCanvasElement;
  /** 原图尺寸 */
  width: number;
  height: number;
}

/**
 * 解码并缩小成预览位图（长边不超过 maxSide）。等比缩小不改变短边比例，
 * 所以在预览上画出来的卡片就是导出效果的等比缩影。
 */
export async function createPreviewSource(file: Blob, maxSide: number): Promise<PreviewSource> {
  const source = await loadCanvasSource(file);
  try {
    const k = Math.min(1, maxSide / Math.max(source.width, source.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * k));
    canvas.height = Math.max(1, Math.round(source.height * k));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前浏览器不支持 Canvas 图像处理");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source.source, 0, 0, canvas.width, canvas.height);
    return { canvas, width: source.width, height: source.height };
  } finally {
    source.release();
  }
}

/** 还没选照片时的示例底图：中性灰渐变，只为让卡片在画面里的比例一眼可见 */
export function createSampleBackdrop(width = 1600, height = 1200): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, "#b8c2cc");
    gradient.addColorStop(0.55, "#7d8894");
    gradient.addColorStop(1, "#4b5563");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }
  return canvas;
}

export interface ExportOptions {
  format: OutputFormat;
  /** JPEG 质量 0~1，PNG 忽略 */
  quality: number;
}

export interface ExportResult {
  blob: Blob;
  width: number;
  height: number;
  /** 原图超出浏览器画布上限、被等比缩小过 */
  downscaled: boolean;
}

/** iOS Safari 单个画布的面积上限（4096²）。超过时画布静默失效，只能缩小重来 */
const SAFE_CANVAS_PIXELS = 16_777_216;

async function renderToBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
  template: WatermarkTemplate,
  timeText: string,
  options: ExportOptions,
): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    if (options.format === "image/jpeg") {
      // JPEG 没有透明通道，透明 PNG 先铺白底，免得透明处变黑
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);
    drawWatermark(ctx, width, height, template, timeText);
    const quality = Math.min(1, Math.max(0.1, options.quality));
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, options.format, options.format === "image/jpeg" ? quality : undefined),
    );
  } finally {
    // 大图画布及时释放，批量导出几十张时浏览器（尤其 Safari）才不会把内存攒爆
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** 原图尺寸导出一张带水印的照片。重新编码后原图 EXIF 不会保留。 */
export async function renderWatermarkedPhoto(
  file: Blob,
  template: WatermarkTemplate,
  timeText: string,
  options: ExportOptions,
): Promise<ExportResult> {
  const source = await loadCanvasSource(file);
  try {
    let { width, height } = source;
    let blob = await renderToBlob(source.source, width, height, template, timeText, options);
    let downscaled = false;
    if (!blob && width * height > SAFE_CANVAS_PIXELS) {
      const k = Math.sqrt(SAFE_CANVAS_PIXELS / (width * height));
      width = Math.max(1, Math.floor(width * k));
      height = Math.max(1, Math.floor(height * k));
      blob = await renderToBlob(source.source, width, height, template, timeText, options);
      downscaled = true;
    }
    if (!blob) throw new Error("图片导出失败，请换一张分辨率小一些的照片重试");
    return { blob, width, height, downscaled };
  } finally {
    source.release();
  }
}

export function buildOutputName(fileName: string, format: OutputFormat): string {
  const base = fileName.replace(/\.[^.]+$/, "") || "photo";
  return `${base}-水印.${format === "image/png" ? "png" : "jpg"}`;
}
