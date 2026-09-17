// 印章生成器的纯逻辑：把一组印章参数渲染成 Canvas 位图（透明底）。
// 与 React 无关，只依赖标准 Canvas 2D API，预览、导出、批量都复用这一套绘制代码。
//
// 几何约定：
//   - 所有尺寸以「毫米」为设计单位，渲染时乘 pxPerMm 转像素（pxPerMm = dpi / 25.4），
//     这样同一份参数既能出 72dpi 的屏幕预览，也能出 600dpi 的印刷稿。
//   - 绘制坐标系原点在章体中心，外框描边的「外沿」正好落在 widthMm × heightMm 上。
//   - 环绕文字沿椭圆走：点 P(t) = (rx·sin t, -ry·cos t)，t 为「自正上方起顺时针」的参数角，
//     圆是 rx = ry 的特例。字符沿弧长等距排布，所以必须按弧长反查参数（见 ArcTable）。

import { mulberry32 } from "./prng";

/** 章体形状：circle=圆章（公章/合同章），ellipse=椭圆章（发票/外资章），rect=方章（名章/业务章） */
export type StampShape = "circle" | "ellipse" | "rect";

/** 字体档位。只能用系统已装字体，未装时浏览器会静默回退到下一个。 */
export type StampFontKey = "song" | "hei" | "kai" | "fangsong";

/** 圆章中心元素：五角星 / 留空 / 一行文字（如税号） */
export type StampCenterShape = "star" | "none" | "text";

export type StampBackground = "transparent" | "white";

export const STAMP_FONTS: Record<StampFontKey, { label: string; stack: string }> = {
  song: { label: "宋体", stack: '"SimSun","Songti SC","STSong","Source Han Serif SC","Noto Serif CJK SC",serif' },
  hei: { label: "黑体", stack: '"SimHei","Heiti SC","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif' },
  kai: { label: "楷体", stack: '"KaiTi","Kaiti SC","STKaiti","Kai","BiauKai",serif' },
  fangsong: { label: "仿宋", stack: '"FangSong","STFangsong","FangSong_GB2312","Songti SC",serif' },
};

export const STAMP_FONT_LIST: StampFontKey[] = ["song", "hei", "kai", "fangsong"];

export interface StampOptions {
  shape: StampShape;
  /** 章体宽（圆章即直径） */
  widthMm: number;
  /** 章体高（圆章与宽同步） */
  heightMm: number;
  color: string;
  /** 整体不透明度，做「盖过一遍」的淡印效果 */
  opacity: number;
  /** 外框线宽，0 表示不画外框 */
  borderMm: number;
  /** 内圈线宽，0 表示不画内圈 */
  innerBorderMm: number;
  /** 内圈与外框的间距 */
  innerGapMm: number;
  /** 方章圆角半径 */
  cornerMm: number;

  font: StampFontKey;
  bold: boolean;

  /** 环绕主文字（公司全称），沿上弧排布 */
  arcText: string;
  arcFontMm: number;
  arcTrackingMm: number;
  /** 文字中线圈相对外框外沿的内缩量 */
  arcInsetMm: number;
  /** 字形纵向拉伸，公章常见瘦长字（1 = 不拉伸） */
  arcStretch: number;
  /** 环绕文字允许占用的最大圆心角；超出就整体横向压扁，不让它绕过赤道 */
  arcSpanDeg: number;

  /** 底部弧形文字（编号 / 英文名），沿下弧排布且自动翻正 */
  bottomText: string;
  bottomFontMm: number;
  bottomTrackingMm: number;
  bottomInsetMm: number;
  bottomSpanDeg: number;

  centerShape: StampCenterShape;
  /** 五角星外接圆直径 */
  starSizeMm: number;
  centerText: string;
  centerFontMm: number;

  /** 中部横排文字（如「合同专用章」） */
  midText: string;
  midFontMm: number;
  midTrackingMm: number;
  /** 相对圆心的竖直偏移，正值向下 */
  midOffsetMm: number;

  /** 方章文字。含换行时按行/列显式分组，否则按字数自动开方成方阵 */
  gridText: string;
  /** true = 竖排右起（传统名章），false = 横排 */
  gridVertical: boolean;
  /** 字号相对格子的缩放系数 */
  gridFontScale: number;
  /** 文字区相对边框的留白 */
  gridPaddingMm: number;
  /** 白文（阴刻）：整块填色后把字镂空 */
  gridInverted: boolean;

  /** 做旧磨损强度，0 = 全新 */
  distress: number;
  /** 整体旋转角度，模拟手盖的歪斜 */
  rotationDeg: number;
  /** 做旧纹理的随机种子，换一个就换一种磨损 */
  seed: number;
}

export const DEFAULT_STAMP: StampOptions = {
  shape: "circle",
  widthMm: 42,
  heightMm: 42,
  color: "#d9262c",
  opacity: 1,
  borderMm: 1.1,
  innerBorderMm: 0,
  innerGapMm: 1.2,
  cornerMm: 2,

  font: "song",
  bold: true,

  arcText: "示例科技有限责任公司",
  arcFontMm: 5.2,
  arcTrackingMm: 0.6,
  arcInsetMm: 1.8,
  arcStretch: 1.2,
  arcSpanDeg: 300,

  bottomText: "1234567890123",
  bottomFontMm: 3,
  bottomTrackingMm: 0.6,
  bottomInsetMm: 2.4,
  bottomSpanDeg: 170,

  centerShape: "star",
  starSizeMm: 14,
  centerText: "",
  centerFontMm: 4,

  midText: "",
  midFontMm: 4.6,
  midTrackingMm: 0.8,
  midOffsetMm: 11,

  gridText: "张三之印",
  gridVertical: true,
  gridFontScale: 1,
  gridPaddingMm: 1.6,
  gridInverted: false,

  distress: 0.18,
  rotationDeg: 0,
  seed: 20260917,
};

export interface StampPreset {
  key: string;
  label: string;
  hint: string;
  patch: Partial<StampOptions>;
}

/** 常见章型预设。只覆盖与默认值不同的字段，套用时与当前参数合并。 */
export const STAMP_PRESETS: StampPreset[] = [
  {
    key: "company",
    label: "公司公章",
    hint: "Φ42mm 圆章，环绕全称 + 五角星 + 底部编号",
    patch: {
      shape: "circle",
      widthMm: 42,
      heightMm: 42,
      borderMm: 1.1,
      innerBorderMm: 0,
      arcText: "示例科技有限责任公司",
      arcFontMm: 5.2,
      arcInsetMm: 1.8,
      centerShape: "star",
      starSizeMm: 14,
      midText: "",
      bottomText: "1234567890123",
      bottomFontMm: 3,
    },
  },
  {
    key: "contract",
    label: "合同专用章",
    hint: "Φ40mm 圆章，星下横排章种名",
    patch: {
      shape: "circle",
      widthMm: 40,
      heightMm: 40,
      borderMm: 1,
      innerBorderMm: 0,
      arcText: "示例科技有限责任公司",
      arcFontMm: 5,
      arcInsetMm: 1.8,
      centerShape: "star",
      starSizeMm: 12,
      midText: "合同专用章",
      midFontMm: 4.4,
      midOffsetMm: 11,
      bottomText: "",
    },
  },
  {
    key: "finance",
    label: "财务专用章",
    hint: "Φ40mm 圆章，常配双线内圈",
    patch: {
      shape: "circle",
      widthMm: 40,
      heightMm: 40,
      borderMm: 1,
      innerBorderMm: 0.4,
      innerGapMm: 1.2,
      arcText: "示例科技有限责任公司",
      arcFontMm: 4.8,
      arcInsetMm: 2.6,
      centerShape: "star",
      starSizeMm: 12,
      midText: "财务专用章",
      midFontMm: 4.4,
      midOffsetMm: 11,
      bottomText: "",
    },
  },
  {
    key: "invoice",
    label: "发票专用章（椭圆）",
    hint: "40×30mm 椭圆，中部章种名 + 底弧税号",
    patch: {
      shape: "ellipse",
      widthMm: 40,
      heightMm: 30,
      borderMm: 1,
      innerBorderMm: 0,
      arcText: "示例科技有限责任公司",
      arcFontMm: 3.8,
      arcInsetMm: 1.6,
      arcStretch: 1.1,
      arcSpanDeg: 195,
      centerShape: "none",
      midText: "发票专用章",
      midFontMm: 4,
      midTrackingMm: 0.6,
      midOffsetMm: 0,
      bottomText: "91110000MA01X2Y3Z4",
      bottomFontMm: 2.6,
      bottomInsetMm: 1.8,
      bottomSpanDeg: 170,
    },
  },
  {
    key: "legal",
    label: "法人名章（朱文）",
    hint: "18×18mm 方章，竖排右起四字",
    patch: {
      shape: "rect",
      widthMm: 18,
      heightMm: 18,
      borderMm: 1,
      innerBorderMm: 0,
      cornerMm: 0.8,
      gridText: "张三之印",
      gridVertical: true,
      gridInverted: false,
      gridFontScale: 1,
      gridPaddingMm: 1.2,
    },
  },
  {
    key: "seal-white",
    label: "个人闲章（白文）",
    hint: "20×20mm 方章，整块填红、文字镂空",
    patch: {
      shape: "rect",
      widthMm: 20,
      heightMm: 20,
      borderMm: 0,
      innerBorderMm: 0,
      cornerMm: 1,
      font: "kai",
      gridText: "张三",
      gridVertical: true,
      gridInverted: true,
      gridFontScale: 0.92,
      gridPaddingMm: 2.2,
    },
  },
  {
    key: "stripe",
    label: "业务条章",
    hint: "44×16mm 圆角条章，支持换行分两排",
    patch: {
      shape: "rect",
      widthMm: 44,
      heightMm: 16,
      borderMm: 0.9,
      innerBorderMm: 0,
      cornerMm: 2.5,
      font: "hei",
      gridText: "已付款",
      gridVertical: false,
      gridInverted: false,
      gridFontScale: 0.88,
      gridPaddingMm: 1.6,
    },
  },
];

const MM_PER_INCH = 25.4;

/** dpi → 每毫米像素数。42mm 的章在 300dpi 下约 496px。 */
export function pxPerMmForDpi(dpi: number): number {
  return dpi / MM_PER_INCH;
}

/** 圆章的宽高必须一致，UI 改宽时用它同步高。 */
export function normalizeStamp(options: StampOptions): StampOptions {
  if (options.shape !== "circle" || options.heightMm === options.widthMm) return options;
  return { ...options, heightMm: options.widthMm };
}

// ---------------------------------------------------------------------------
// 椭圆弧长表：按弧长等距排字必须能在「弧长 ↔ 参数角」之间互查，
// 椭圆周长没有初等闭式解，这里用等参数角采样累加出查找表再线性插值。
// ---------------------------------------------------------------------------

interface ArcTable {
  /** 累计弧长，lens[i] 对应参数角 i/steps·2π */
  lens: Float64Array;
  steps: number;
  total: number;
}

function buildArcTable(rx: number, ry: number, steps = 1440): ArcTable {
  const lens = new Float64Array(steps + 1);
  const dt = (Math.PI * 2) / steps;
  let acc = 0;
  for (let i = 1; i <= steps; i++) {
    // 中点法：|P'(t)| = √(rx²cos²t + ry²sin²t)
    const tm = (i - 0.5) * dt;
    acc += Math.hypot(rx * Math.cos(tm), ry * Math.sin(tm)) * dt;
    lens[i] = acc;
  }
  return { lens, steps, total: acc };
}

function lengthAtParam(table: ArcTable, t: number): number {
  const two = Math.PI * 2;
  const wrapped = ((t % two) + two) % two;
  const pos = (wrapped / two) * table.steps;
  const i = Math.min(table.steps - 1, Math.floor(pos));
  const frac = pos - i;
  return table.lens[i] + (table.lens[i + 1] - table.lens[i]) * frac;
}

function paramAtLength(table: ArcTable, len: number): number {
  const target = ((len % table.total) + table.total) % table.total;
  // 二分查最后一个 lens[i] <= target
  let lo = 0;
  let hi = table.steps;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (table.lens[mid] <= target) lo = mid;
    else hi = mid - 1;
  }
  const span = table.lens[lo + 1] - table.lens[lo] || 1e-9;
  const frac = (target - table.lens[lo]) / span;
  return ((lo + frac) / table.steps) * Math.PI * 2;
}

/** 从 t0 顺参数方向走到 t1 的弧长（自动处理跨 0） */
function arcLengthBetween(table: ArcTable, t0: number, t1: number): number {
  const delta = lengthAtParam(table, t1) - lengthAtParam(table, t0);
  return delta < 0 ? delta + table.total : delta;
}

// ---------------------------------------------------------------------------
// 绘制原语
// ---------------------------------------------------------------------------

function fontOf(options: StampOptions, sizePx: number): string {
  return `${options.bold ? "bold " : ""}${Math.max(1, sizePx)}px ${STAMP_FONTS[options.font].stack}`;
}

/** 圆角矩形路径。不用 ctx.roundRect，避免老浏览器缺失。 */
function roundRectPath(ctx: CanvasRenderingContext2D, w: number, h: number, radius: number): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const x = -w / 2;
  const y = -h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/** 正五角星路径，一角朝上。内接半径比 = cos72°/cos36° ≈ 0.382。 */
function starPath(ctx: CanvasRenderingContext2D, radius: number): void {
  const inner = radius * 0.382;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
    const b = a + Math.PI / 5;
    if (i === 0) ctx.moveTo(Math.cos(a) * radius, Math.sin(a) * radius);
    else ctx.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
    ctx.lineTo(Math.cos(b) * inner, Math.sin(b) * inner);
  }
  ctx.closePath();
}

/**
 * 沿椭圆弧排字。
 * @param flip true = 底部弧：字符顺参数角反向排布并整体翻正 180°，读起来仍是从左到右。
 */
function drawArcText(
  ctx: CanvasRenderingContext2D,
  text: string,
  opts: {
    rx: number;
    ry: number;
    tracking: number;
    stretch: number;
    centerParam: number;
    flip: boolean;
    spanDeg: number;
  },
): void {
  const chars = Array.from(text);
  if (!chars.length || opts.rx <= 0 || opts.ry <= 0) return;

  const table = buildArcTable(opts.rx, opts.ry);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const naturalLen = widths.reduce((sum, w) => sum + w, 0) + opts.tracking * (chars.length - 1);

  // 跨度上限对应的弧长。长名字宁可横向压扁（刻章师傅的「扁字」做法），
  // 也不能让文字绕过赤道去撞中间的横排文字 —— 椭圆章上尤其明显。
  const halfSpan = (Math.min(350, Math.max(10, opts.spanDeg)) * Math.PI) / 360;
  const maxLen = arcLengthBetween(table, opts.centerParam - halfSpan, opts.centerParam + halfSpan);
  const squeeze = naturalLen > maxLen ? maxLen / naturalLen : 1;
  const totalLen = naturalLen * squeeze;

  const dir = opts.flip ? -1 : 1;
  let cursor = lengthAtParam(table, opts.centerParam) - dir * (totalLen / 2);

  for (let i = 0; i < chars.length; i++) {
    const advance = widths[i] * squeeze;
    cursor += dir * (advance / 2);
    const t = paramAtLength(table, cursor);
    const x = opts.rx * Math.sin(t);
    const y = -opts.ry * Math.cos(t);
    // 切线方向即字符基线方向；圆的特例下 atan2(r·sin t, r·cos t) = t
    const rotation = Math.atan2(opts.ry * Math.sin(t), opts.rx * Math.cos(t));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    if (opts.flip) ctx.rotate(Math.PI);
    ctx.scale(squeeze, opts.stretch);
    ctx.fillText(chars[i], 0, 0);
    ctx.restore();
    cursor += dir * (advance / 2 + opts.tracking * squeeze);
  }
}

/** 带字间距的横排居中文字（canvas 的 letterSpacing 兼容性不够，逐字画）。 */
function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  opts: { cx: number; cy: number; tracking: number; stretch?: number },
): void {
  const chars = Array.from(text);
  if (!chars.length) return;
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((sum, w) => sum + w, 0) + opts.tracking * (chars.length - 1);
  let x = opts.cx - total / 2;
  for (let i = 0; i < chars.length; i++) {
    ctx.save();
    ctx.translate(x + widths[i] / 2, opts.cy);
    if (opts.stretch && opts.stretch !== 1) ctx.scale(1, opts.stretch);
    ctx.fillText(chars[i], 0, 0);
    ctx.restore();
    x += widths[i] + opts.tracking;
  }
}

/**
 * 把方章文字切成「行」（竖排时一「行」即一列）。
 * 显式换行优先；否则枚举所有分组方式，选让单字格最大的那种 —— 这样 20×20 的两字章会上下叠，
 * 44×16 的条章会排成一排，四字名章自然落成 2×2，不必让用户手动指定列数。
 * 同分时取分组更少的一种（竖排更倾向单列、横排更倾向单排）。
 */
export function splitGridLines(text: string, opts: { vertical: boolean; boxW: number; boxH: number }): string[] {
  const raw = text.replace(/\r/g, "");
  if (raw.includes("\n")) {
    return raw
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }
  const chars = Array.from(raw.trim());
  if (!chars.length) return [];

  let bestGroups = 1;
  let bestSize = -1;
  for (let groups = 1; groups <= chars.length; groups++) {
    const per = Math.ceil(chars.length / groups);
    const cols = opts.vertical ? groups : per;
    const rows = opts.vertical ? per : groups;
    const size = Math.min(opts.boxW / cols, opts.boxH / rows);
    if (size > bestSize + 1e-6) {
      bestSize = size;
      bestGroups = groups;
    }
  }

  const perGroup = Math.ceil(chars.length / bestGroups);
  const lines: string[] = [];
  for (let i = 0; i < chars.length; i += perGroup) lines.push(chars.slice(i, i + perGroup).join(""));
  return lines;
}

// ---------------------------------------------------------------------------
// 做旧：用两档 value noise 叠出斑驳感，按阈值把 alpha 抹掉一部分
// ---------------------------------------------------------------------------

function makeValueNoise(cols: number, rows: number, rand: () => number): (x: number, y: number) => number {
  const grid = new Float32Array(cols * rows);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  return (x, y) => {
    const gx = Math.min(cols - 2, Math.max(0, Math.floor(x)));
    const gy = Math.min(rows - 2, Math.max(0, Math.floor(y)));
    const fx = Math.min(1, Math.max(0, x - gx));
    const fy = Math.min(1, Math.max(0, y - gy));
    // smoothstep 让格子边界不出现硬折线
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const i00 = gy * cols + gx;
    const top = grid[i00] + (grid[i00 + 1] - grid[i00]) * sx;
    const bottom = grid[i00 + cols] + (grid[i00 + cols + 1] - grid[i00 + cols]) * sx;
    return top + (bottom - top) * sy;
  };
}

function applyInkTexture(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: { distress: number; opacity: number; seed: number },
): void {
  const distress = Math.min(1, Math.max(0, opts.distress));
  const opacity = Math.min(1, Math.max(0, opts.opacity));
  if (distress <= 0 && opacity >= 1) return;

  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;

  if (distress <= 0) {
    for (let i = 3; i < data.length; i += 4) data[i] = Math.round(data[i] * opacity);
    ctx.putImageData(image, 0, 0);
    return;
  }

  const rand = mulberry32(opts.seed >>> 0);
  // 粗噪声给出大块缺墨，细噪声给出颗粒感；格距按像素定，保证不同 dpi 下观感一致
  const coarseStep = Math.max(6, width / 26);
  const fineStep = Math.max(1.4, width / 260);
  const coarse = makeValueNoise(Math.ceil(width / coarseStep) + 2, Math.ceil(height / coarseStep) + 2, rand);
  const fine = makeValueNoise(Math.ceil(width / fineStep) + 2, Math.ceil(height / fineStep) + 2, rand);

  const threshold = distress * 0.58;
  const soft = 0.2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4 + 3;
      const alpha = data[idx];
      if (!alpha) continue;
      const n = 0.58 * coarse(x / coarseStep, y / coarseStep) + 0.42 * fine(x / fineStep, y / fineStep);
      const k = (n - threshold) / soft;
      const factor = k >= 1 ? 1 : k <= 0 ? 0 : k;
      data[idx] = Math.round(alpha * factor * opacity);
    }
  }
  ctx.putImageData(image, 0, 0);
}

// ---------------------------------------------------------------------------
// 主渲染
// ---------------------------------------------------------------------------

/** 画布尺寸：章体旋转后的外接矩形再留一点余量，避免描边被裁。 */
export function measureStampCanvas(options: StampOptions, pxPerMm: number): { width: number; height: number } {
  const w = Math.max(1, options.widthMm * pxPerMm);
  const h = Math.max(1, options.heightMm * pxPerMm);
  const rad = (options.rotationDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const pad = 2 * pxPerMm;
  return {
    width: Math.max(1, Math.ceil(w * cos + h * sin + pad)),
    height: Math.max(1, Math.ceil(w * sin + h * cos + pad)),
  };
}

function drawRingStamp(ctx: CanvasRenderingContext2D, o: StampOptions, k: number): void {
  const rx = (o.widthMm * k) / 2;
  const ry = (o.heightMm * k) / 2;
  const border = o.borderMm * k;

  ctx.fillStyle = o.color;
  ctx.strokeStyle = o.color;

  if (border > 0) {
    ctx.lineWidth = border;
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.max(0.1, rx - border / 2), Math.max(0.1, ry - border / 2), 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const innerWidth = o.innerBorderMm * k;
  if (innerWidth > 0) {
    const inset = border + o.innerGapMm * k + innerWidth / 2;
    ctx.lineWidth = innerWidth;
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.max(0.1, rx - inset), Math.max(0.1, ry - inset), 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // 环绕主文字：中线圈半径 = 外沿内缩 inset 再减半个字高
  if (o.arcText.trim()) {
    const fontPx = o.arcFontMm * k;
    ctx.font = fontOf(o, fontPx);
    const inset = o.arcInsetMm * k + (fontPx * o.arcStretch) / 2;
    drawArcText(ctx, o.arcText.trim(), {
      rx: Math.max(1, rx - inset),
      ry: Math.max(1, ry - inset),
      tracking: o.arcTrackingMm * k,
      stretch: o.arcStretch,
      centerParam: 0,
      flip: false,
      spanDeg: o.arcSpanDeg,
    });
  }

  if (o.bottomText.trim()) {
    const fontPx = o.bottomFontMm * k;
    ctx.font = fontOf(o, fontPx);
    const inset = o.bottomInsetMm * k + fontPx / 2;
    drawArcText(ctx, o.bottomText.trim(), {
      rx: Math.max(1, rx - inset),
      ry: Math.max(1, ry - inset),
      tracking: o.bottomTrackingMm * k,
      stretch: 1,
      centerParam: Math.PI,
      flip: true,
      spanDeg: o.bottomSpanDeg,
    });
  }

  if (o.centerShape === "star" && o.starSizeMm > 0) {
    starPath(ctx, (o.starSizeMm * k) / 2);
    ctx.fill();
  } else if (o.centerShape === "text" && o.centerText.trim()) {
    ctx.font = fontOf(o, o.centerFontMm * k);
    drawTrackedText(ctx, o.centerText.trim(), { cx: 0, cy: 0, tracking: 0.4 * k });
  }

  if (o.midText.trim()) {
    ctx.font = fontOf(o, o.midFontMm * k);
    drawTrackedText(ctx, o.midText.trim(), {
      cx: 0,
      cy: o.midOffsetMm * k,
      tracking: o.midTrackingMm * k,
    });
  }
}

function drawRectStamp(ctx: CanvasRenderingContext2D, o: StampOptions, k: number): void {
  const w = o.widthMm * k;
  const h = o.heightMm * k;
  const border = o.borderMm * k;
  const corner = o.cornerMm * k;

  ctx.fillStyle = o.color;
  ctx.strokeStyle = o.color;

  if (o.gridInverted) {
    // 白文（阴刻）：整块填色，文字随后用 destination-out 镂空
    roundRectPath(ctx, w, h, corner);
    ctx.fill();
  } else if (border > 0) {
    ctx.lineWidth = border;
    roundRectPath(ctx, w - border, h - border, Math.max(0, corner - border / 2));
    ctx.stroke();
  }

  const innerWidth = o.innerBorderMm * k;
  if (innerWidth > 0 && !o.gridInverted) {
    const inset = border + o.innerGapMm * k;
    ctx.lineWidth = innerWidth;
    roundRectPath(ctx, w - inset * 2 - innerWidth, h - inset * 2 - innerWidth, Math.max(0, corner - inset));
    ctx.stroke();
  }

  const pad = border + o.gridPaddingMm * k;
  const innerW = Math.max(1, w - pad * 2);
  const innerH = Math.max(1, h - pad * 2);

  const lines = splitGridLines(o.gridText, { vertical: o.gridVertical, boxW: innerW, boxH: innerH });
  if (!lines.length) return;
  const maxLen = lines.reduce((max, line) => Math.max(max, Array.from(line).length), 1);
  // 竖排：一「行」即一列，列自右向左；横排：一「行」即一排，自上而下
  const cols = o.gridVertical ? lines.length : maxLen;
  const rows = o.gridVertical ? maxLen : lines.length;
  const cellW = innerW / cols;
  const cellH = innerH / rows;
  const fontPx = Math.max(1, Math.min(cellW, cellH) * 0.94 * o.gridFontScale);

  ctx.font = fontOf(o, fontPx);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (o.gridInverted) ctx.globalCompositeOperation = "destination-out";

  lines.forEach((line, lineIndex) => {
    const chars = Array.from(line);
    chars.forEach((ch, charIndex) => {
      const col = o.gridVertical ? cols - 1 - lineIndex : charIndex;
      const row = o.gridVertical ? charIndex : lineIndex;
      // 字数不足的行在本行内居中，不留悬空
      const offset = o.gridVertical ? (rows - chars.length) / 2 : (cols - chars.length) / 2;
      const cx = -innerW / 2 + (col + 0.5 + (o.gridVertical ? 0 : offset)) * cellW;
      const cy = -innerH / 2 + (row + 0.5 + (o.gridVertical ? offset : 0)) * cellH;
      ctx.fillText(ch, cx, cy);
    });
  });

  ctx.globalCompositeOperation = "source-over";
}

/** 渲染到一张新画布（透明底）。pxPerMm 决定精度，预览与导出只差这个参数。 */
export function renderStampToCanvas(options: StampOptions, pxPerMm: number): HTMLCanvasElement {
  const o = normalizeStamp(options);
  const { width, height } = measureStampCanvas(o, pxPerMm);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前浏览器不支持 Canvas，无法生成印章");

  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate((o.rotationDeg * Math.PI) / 180);
  if (o.shape === "rect") drawRectStamp(ctx, o, pxPerMm);
  else drawRingStamp(ctx, o, pxPerMm);
  ctx.restore();

  applyInkTexture(ctx, width, height, { distress: o.distress, opacity: o.opacity, seed: o.seed });
  return canvas;
}

/** 导出 PNG。background=white 时补一层白底，方便贴进不支持透明的场景。 */
export async function stampToPngBlob(
  options: StampOptions,
  dpi: number,
  background: StampBackground = "transparent",
): Promise<Blob> {
  const source = renderStampToCanvas(options, pxPerMmForDpi(dpi));
  let output = source;
  if (background === "white") {
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前浏览器不支持 Canvas，无法生成印章");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0);
    output = canvas;
  }
  const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG 编码失败，请调低导出 DPI 后重试");
  return blob;
}

/** 取章面主文字做文件名，去掉不能进文件名的字符。 */
export function buildStampFileName(options: StampOptions, dpi: number): string {
  const source = options.shape === "rect" ? options.gridText : options.arcText || options.midText;
  const name =
    Array.from(source.replace(/[\\/:*?"<>|\s\n\r]/g, ""))
      .slice(0, 12)
      .join("") || "stamp";
  return `${name}-${options.widthMm}x${options.heightMm}mm-${dpi}dpi.png`;
}
