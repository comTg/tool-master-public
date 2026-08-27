// 天空场景的视觉映射：把天体位置（高度角/方位角）翻译成各图层需要的具体渲染值。
//
// 这一层决定"好不好看"，和天文精度无关，本质是一张按太阳高度角索引的调色表 +
// 一套屏幕投影公式。所有输出都是纯数据（颜色字符串、百分比、透明度），
// 组件只负责把它们塞进 style，因此配色调整不需要碰任何 JSX。
//
// 作用范围只到「地平线以上」：天空、星空、云、天体、雾霭。地平线以下的地表
// （海面 / 雪山 / 草原 / 城市……）由 lib/scenes.ts 注册、各自的场景组件渲染，
// 它们从这里拿到 palette 与 light 两块通用输入自行推导配色。
//
// 纯函数模块：无 React、无 DOM、不读当前时间。

import type { HorizontalCoords, MoonPhase } from "./celestial";

/** 地平线在视口高度中的位置（%） */
export const HORIZON_PCT = 66;
/** 天体到达最高点时距画面顶部的留白（%） */
const TOP_PAD_PCT = 10;
/** 水平视场角（度）。刻意放得很宽，保证日出与日落都落在画面内 */
const VIEW_FOV_DEG = 260;
/** 天体基准直径占视口高度的比例 */
const BODY_BASE_VH = 11;
/** 天体尺寸缩放系数 */
const BODY_SCALE = 1.7;

// ---------------------------------------------------------------------------
// 调色表
// ---------------------------------------------------------------------------

interface SkyKeyframe {
  /** 太阳高度角（度） */
  alt: number;
  /** 天顶色 */
  zenith: string;
  /** 中景天空色 */
  mid: string;
  /** 地平线色 */
  horizon: string;
  /**
   * 地表基色·远端（贴着地平线那一侧）。受大气透视影响，天然偏亮偏灰。
   * 各场景在此基础上着色：海面几乎原样用，雪原推向白，草原推向绿。
   */
  groundFar: string;
  /** 地表基色·近端（画面底部，靠近观察者）。更暗更饱和 */
  groundNear: string;
  /** 主光源色 */
  light: string;
  /** 光照强度 0~1 */
  intensity: number;
  /** 星空可见度 0~1 */
  stars: number;
}

const SKY_KEYFRAMES: SkyKeyframe[] = [
  {
    alt: -90,
    zenith: "#02040d",
    mid: "#04081a",
    horizon: "#070d20",
    groundFar: "#050b18",
    groundNear: "#01030a",
    light: "#9fb6ff",
    intensity: 0.09,
    stars: 1,
  },
  {
    alt: -18,
    zenith: "#03061a",
    mid: "#050c23",
    horizon: "#0a1330",
    groundFar: "#071023",
    groundNear: "#01040e",
    light: "#a3b8ff",
    intensity: 0.11,
    stars: 1,
  },
  {
    alt: -12,
    zenith: "#061029",
    mid: "#0b1b3e",
    horizon: "#17274f",
    groundFar: "#0b1830",
    groundNear: "#020715",
    light: "#a8bcff",
    intensity: 0.17,
    stars: 0.86,
  },
  {
    alt: -6,
    zenith: "#122a55",
    mid: "#2c3668",
    horizon: "#5d4470",
    groundFar: "#13213c",
    groundNear: "#04101f",
    light: "#d29ac2",
    intensity: 0.3,
    stars: 0.44,
  },
  {
    alt: -3,
    zenith: "#1d3f72",
    mid: "#4d4680",
    horizon: "#a85f6a",
    groundFar: "#1e2d49",
    groundNear: "#071a2c",
    light: "#ff9a8a",
    intensity: 0.45,
    stars: 0.17,
  },
  {
    alt: -0.5,
    zenith: "#28558f",
    mid: "#7a6493",
    horizon: "#ef8259",
    groundFar: "#2b3b53",
    groundNear: "#0a2438",
    light: "#ff9c5e",
    intensity: 0.62,
    stars: 0.04,
  },
  {
    alt: 3,
    zenith: "#31699f",
    mid: "#7c9cbd",
    horizon: "#ffb271",
    groundFar: "#3f5a72",
    groundNear: "#0d3350",
    light: "#ffbd7a",
    intensity: 0.78,
    stars: 0,
  },
  {
    alt: 8,
    zenith: "#2d76b6",
    mid: "#84b1d6",
    horizon: "#ffd6a3",
    groundFar: "#5b87a6",
    groundNear: "#0f4468",
    light: "#ffe0b0",
    intensity: 0.9,
    stars: 0,
  },
  {
    alt: 20,
    zenith: "#2270c6",
    mid: "#72a9dc",
    horizon: "#d3e6f6",
    groundFar: "#6ea8cc",
    groundNear: "#0c4d7c",
    light: "#fff6e6",
    intensity: 0.97,
    stars: 0,
  },
  {
    alt: 70,
    zenith: "#1462c8",
    mid: "#4f9ee0",
    horizon: "#c3e2f8",
    groundFar: "#79b6d8",
    groundNear: "#0a5486",
    light: "#ffffff",
    intensity: 1,
    stars: 0,
  },
];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** 平滑阶跃。用在日月交接的两端，避免线性插值在区间端点留下可见的折角 */
const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** 主光源身份 */
export type CelestialKind = "sun" | "moon";

/**
 * 天体图层不透明度低于这个值就视为「抓不到」：拖拽手柄不再渲染（见 CelestialHandles），
 * 搁浅救援也以它判断"松手后是否还有东西可抓"（见 celestial-drag.ts）。
 * 阈值要低于白天淡月的那一档（moonLayerOpacity 里的 0.12），否则大白天抓不到月亮。
 */
export const HANDLE_MIN_OPACITY = 0.05;

/**
 * 太阳图层的不透明度。
 *
 * 沉到 -8° 以下整层不再渲染：圆盘早被地表挡住了，但光晕直径可达 180vh，
 * 中心沉到画面下方时顶部仍会探进天空，午夜会出现一团不该有的光。
 * 留下 -2°~-8° 这段淡出，是为了保住"日落沉入海面"被逐渐遮挡的过程。
 */
export function sunLayerOpacity(sunAltitude: number): number {
  return clamp01((sunAltitude + 8) / 6);
}

/**
 * 月亮图层的不透明度。
 *
 * 月亮白天并不是看不见，只是被天光冲淡成一枚淡白圆盘。照这条曲线渲染，
 * 「白天的淡月」到「夜里的明月」是连续变化的，拖拽穿过黄昏时不会有天体凭空出现。
 * 白天那一档压到 0.12：再高一点，一枚一百多像素的灰月牙压在首屏标题后面，
 * 读起来不像月亮，像画面上有块擦不掉的脏东西。
 */
export function moonLayerOpacity(moonAltitude: number, sunAltitude: number): number {
  return clamp01((moonAltitude + 3) / 4) * (0.12 + 0.88 * smoothstep(clamp01((-sunAltitude - 1) / 8)));
}

/** 月光色。月面反射的日光偏冷，且人眼在暗视觉下更蓝 */
const MOONLIGHT = "#dce6ff";

/**
 * 云对直射光的敏感度（litColor 的 exposure）。
 *
 * 压到 0.8 而不是雪那一档的 >1：云的反照率本来就接近白，正午增益再给满，
 * 三个面会一起顶到饱和，整朵云糊成一块没有体积的白贴纸——这与阶段 2 复盘
 * 第 1、2 条（水和泡沫的反照率给浅了）是同一个坑的两头。
 */
const CLOUD_EXPOSURE = 0.8;

/**
 * 云底的天光色。云底朝下，直射光照不到，它亮起来靠的是天空散射。
 *
 * 往这个亮冷白混、而不是往 `palette.zenith` 混：黄昏的天顶色已经很暗，
 * 混过去会把云底连着白天一起压黑一档。这里要改的只是**色相**。
 */
const CLOUD_SKYLIGHT = "#dbe8ff";

function hexToRgb(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function rgbToHex(rgb: number[]): string {
  return `#${rgb
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * 颜色插值。在 gamma 空间（平方后取根）而非直接线性混合，
 * 否则暮光那几档的中间色会明显发灰。
 */
export function mixColor(from: string, to: string, t: number): string {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  return rgbToHex(a.map((v, i) => Math.sqrt((1 - t) * v * v + t * b[i] * b[i])));
}

/** #rrggbb + alpha → rgba() */
export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${clamp01(alpha).toFixed(3)})`;
}

/**
 * 受光色 = 反照率 × 光色 × 曝光。
 *
 * 关键在于**乘**而不是**混**。直觉上"被白光照亮"像是往光色方向插值，但 mixColor
 * 是在 gamma 空间里插的，往纯白混 25% 就能把 RGB(30,53,36) 的针叶林顶成 (132,…)
 * 的中灰——正午的森林、草地、湿土会一起漂成同一种奶灰，材质的身份全丢了。
 * 逐通道相乘则永远不会让物体比自身的反照率更亮，深色始终是深色，
 * 光色只改变色相；亮度差交给 gain 这一个标量控制。
 *
 * 光色本身从"天顶色"（夜里只剩天光）过渡到"主光源色"（白天太阳直射），
 * 所以夜晚的物体自动被染成天空的冷蓝，不需要额外写一套夜间配色。
 *
 * 地表场景走 `_shared.tsx` 的 `litSurface` 门面（它直接吃一份 `render.light`）；
 * 这里是底座，天空以上的公共层（云）在 computeSkyRender 里直接用它。
 *
 * @param albedo   材质本身的颜色（雪白、沙黄、草绿……）
 * @param exposure 这种材质对直射光的敏感度。雪 > 1，针叶林 < 1
 */
export function litColor(albedo: string, lightColor: string, zenith: string, intensity: number, exposure = 1): string {
  const t = clamp01(intensity);
  const [ar, ag, ab] = hexToRgb(albedo);
  const [lr, lg, lb] = hexToRgb(mixColor(zenith, lightColor, t));
  // 夜里 0.34 倍（月光下人眼看到的是压暗且去饱和的世界），正午约 1.2 倍
  const gain = 0.34 + 0.86 * t * exposure;
  return rgbToHex([((ar * lr) / 255) * gain, ((ag * lg) / 255) * gain, ((ab * lb) / 255) * gain]);
}

export interface SkyPalette {
  zenith: string;
  mid: string;
  horizon: string;
  groundFar: string;
  groundNear: string;
  light: string;
  intensity: number;
  stars: number;
}

/** 按太阳高度角在调色表上采样 */
export function samplePalette(sunAltitude: number): SkyPalette {
  const keys = SKY_KEYFRAMES;
  let i = 0;
  while (i < keys.length - 2 && sunAltitude > keys[i + 1].alt) i++;
  const lo = keys[i];
  const hi = keys[i + 1];
  const t = clamp01((sunAltitude - lo.alt) / (hi.alt - lo.alt));
  return {
    zenith: mixColor(lo.zenith, hi.zenith, t),
    mid: mixColor(lo.mid, hi.mid, t),
    horizon: mixColor(lo.horizon, hi.horizon, t),
    groundFar: mixColor(lo.groundFar, hi.groundFar, t),
    groundNear: mixColor(lo.groundNear, hi.groundNear, t),
    light: mixColor(lo.light, hi.light, t),
    intensity: lo.intensity + (hi.intensity - lo.intensity) * t,
    stars: lo.stars + (hi.stars - lo.stars) * t,
  };
}

/** 时刻 → HH:MM。拖拽提示与「回到现在」胶囊共用一套格式 */
export function formatClock(at: Date): string {
  return `${at.getHours().toString().padStart(2, "0")}:${at.getMinutes().toString().padStart(2, "0")}`;
}

/** 昼夜阶段的中文描述，用于无障碍标签 */
export function describePhase(sunAltitude: number): string {
  if (sunAltitude >= 6) return "白天";
  if (sunAltitude >= 0) return "黄金时刻";
  if (sunAltitude >= -0.833) return "日出日落";
  if (sunAltitude >= -6) return "暮光";
  if (sunAltitude >= -18) return "夜幕";
  return "夜晚";
}

// ---------------------------------------------------------------------------
// 屏幕投影
// ---------------------------------------------------------------------------

/**
 * 把天体的地平坐标投影到屏幕百分比坐标。
 *
 * 用"半球穹顶投影"而非线性映射，这一点很关键：
 *   - 纵向取 sin(高度角)：0° 落在地平线，90° 正好落在顶部留白，数学上永远飞不出画面；
 *     高度角为负时 sin 为负，天体自然沉到地平线以下被海面遮挡。
 *   - 横向乘 cos(高度角)：天体越高，方位角带来的水平位移越小，天顶时收拢到画面正中。
 *     这一项同时修掉了热带地区正午太阳掠过天顶时、方位角从 ~100° 突跳到 ~230°
 *     所导致的横向瞬移。
 *
 * @param viewerLatitude 北半球朝南看（日出在左/东），南半球朝北看
 */
export function projectCelestial(
  coords: HorizontalCoords,
  viewerLatitude: number,
): { xPct: number; yPct: number; onScreen: boolean } {
  const viewCenter = viewerLatitude >= 0 ? 180 : 0;
  // 折算到 [-180, 180)，避免 0°/360° 边界跳变
  const deltaAz = ((coords.azimuth - viewCenter + 540) % 360) - 180;
  const altRad = (coords.altitude * Math.PI) / 180;

  const xRaw = 50 + ((deltaAz * Math.cos(Math.max(0, altRad))) / VIEW_FOV_DEG) * 100;

  return {
    // 极高纬度的极端方位角停靠在画面边缘，而不是整个消失
    xPct: Math.max(4, Math.min(96, xRaw)),
    yPct: HORIZON_PCT - (HORIZON_PCT - TOP_PAD_PCT) * Math.sin(altRad),
    onScreen: xRaw > -34 && xRaw < 134,
  };
}

// ---------------------------------------------------------------------------
// 汇总：一次算出所有图层的渲染参数
// ---------------------------------------------------------------------------

/** 单个天体（太阳或月亮）的渲染参数 */
export interface CelestialBodyRender {
  kind: CelestialKind;
  /**
   * 图层整体不透明度 0~1。
   *
   * 这个字段取代了原先的 visible 布尔量，也是"日月无缝切换"的一半实现：
   * 太阳和月亮现在**同时常驻**渲染树，各自按自己的高度角淡入淡出，
   * 于是「白天画太阳、夜里画月亮」不再是某一帧的切换动作——
   * 黄昏时两者本来就该同时挂在天上，这也正是真实天空的样子。
   */
  opacity: number;
  xPct: number;
  yPct: number;
  /**
   * 圆盘直径的 CSS 长度。用 min(vh, vw) 而非纯 vh：
   * 尺寸只按高度算的话，窄高屏（手机竖屏）上天体会占到近半个屏宽，
   * 而同样的值在桌面宽屏上只占十分之一，观感完全不是一回事。
   */
  sizeCss: string;
  /** 光晕直径的 CSS 长度，同上 */
  glowCss: string;
  /** 圆盘渐变（月亮走 SVG 月面渐变，不用这个） */
  discGradient: string;
  /** 圆盘外发光 */
  discShadow: string;
  /** 光晕渐变 */
  glowGradient: string;
  /** 月相；kind 为 sun 时为 null */
  phase: MoonPhase | null;
}

export interface SkyRender {
  palette: SkyPalette;
  phaseLabel: string;
  /** 天空渐变（CSS background 值） */
  skyGradient: string;
  /** 地平线雾霭渐变，大气透视，写实感的关键一层 */
  hazeGradient: string;
  /** 星空整体透明度 */
  starOpacity: number;
  /**
   * 云层透明度与三面配色（方案 §4.5）。云是体素团块，和地表方块一样按面上色，
   * 所以这里给的是一整套面 token 而不是"亮色/暗色"两支。画法见 VoxelClouds.tsx。
   */
  cloud: {
    opacity: number;
    /** 云顶。朝上，接天光与直射，三面里最亮 */
    top: string;
    /** 云底正面。背光、被天顶色染蓝，三面里最暗——但仍是浅蓝，不是天顶蓝 */
    front: string;
    /** 端面。朝着光源，亮度介于顶面与正面之间且明显偏顶面 */
    side: string;
    /** 轮廓高光。描在云的后缘，黄昏时被光色染成橙金 */
    edge: string;
  };
  /** 太阳与月亮各一份，两者都渲染，靠各自的 opacity 决定看不看得见 */
  bodies: { sun: CelestialBodyRender; moon: CelestialBodyRender };
  /**
   * 主光源的通用描述。地表场景需要的一切"打光信息"都在这里，
   * 这样任意场景都不必自己重算「白天用太阳、夜里用月亮」那套切换逻辑。
   *
   * 注意这里是**太阳与月亮的加权混合**，不是二选一，见 moonWeight。
   */
  light: {
    /**
     * 月亮在主光源里的占比 0~1。0 = 纯日光/星光，1 = 纯月光。
     * 需要"只有太阳才有"的效果（云隙光、日照金山）请乘 (1 - moonWeight) 而不是
     * 写 if，否则又会把这条平滑曲线打回布尔跳变。
     */
    moonWeight: number;
    /** 光色 */
    color: string;
    /** 光照强度 0~1 */
    intensity: number;
    /** 光源横向位置（%）。地表用它决定受光面在左还是在右 */
    xPct: number;
    /** 光源纵向位置（%，相对视口）。云隙光、丁达尔光这类"从光源射出"的效果要用 */
    yPct: number;
    /** 光源高度角（度） */
    altitude: number;
    /** 光源是否在画面内 */
    onScreen: boolean;
    /** 贴地平线的程度 0~1。用于逆光、长投影、金色边缘 */
    lowFactor: number;
    /** 接近天顶的程度 0~1。用于顶光、短投影 */
    highFactor: number;
  };
  /**
   * 太阳高度角（度）。注意它和 light.altitude 不是一回事——夜里主光源是月亮，
   * 而"天黑到什么程度"始终只由太阳决定。
   */
  sunAltitude: number;
  /** 本地时钟，小时的小数形式（13.5 = 13:30）。城市窗户点亮率这类"按作息"的效果要用 */
  localHour: number;
  /** Hero 文案遮罩强度 */
  scrimAlpha: number;
}

export interface SkyRenderInput {
  sun: HorizontalCoords;
  moon: HorizontalCoords;
  moonPhase: MoonPhase;
  latitude: number;
  /** 本地时钟小时的小数形式 */
  localHour: number;
}

interface BodyInput {
  kind: CelestialKind;
  altitude: number;
  projected: ReturnType<typeof projectCelestial>;
  opacity: number;
  /** 圆盘与光晕的主色 */
  tint: string;
  /** 光晕浓度 0~1 */
  glowStrength: number;
  phase: MoonPhase | null;
}

function buildBody({ kind, altitude, projected, opacity, tint, glowStrength, phase }: BodyInput): CelestialBodyRender {
  const isMoon = kind === "moon";
  // 贴地平线：更大、更暖、光晕更散
  const lowFactor = clamp01((8 - altitude) / 12);

  const sizeVh = BODY_BASE_VH * BODY_SCALE * (1 + 0.45 * lowFactor) * (isMoon ? 0.86 : 1);
  const glowVh = sizeVh * (isMoon ? 4.6 : 6.8) * (1 + 0.6 * lowFactor);

  return {
    kind,
    // 方位角跑出视场时直接判 0：此时天体在观察者背后，画在边缘反而是错的
    opacity: projected.onScreen ? clamp01(opacity) : 0,
    xPct: projected.xPct,
    yPct: projected.yPct,
    // 宽度上限按 1.4 倍换算：在 16:10 及更宽的屏幕上不触发，只约束竖屏手机
    sizeCss: `min(${sizeVh.toFixed(2)}vh, ${(sizeVh * 1.4).toFixed(2)}vw)`,
    glowCss: `min(${glowVh.toFixed(2)}vh, ${(glowVh * 1.4).toFixed(2)}vw)`,
    discGradient: `radial-gradient(circle, #fffef8 0%, #fffdf2 34%, ${mixColor("#fff8e0", tint, 0.55)} 68%, ${tint} 100%)`,
    discShadow: `0 0 ${(sizeVh * 0.9).toFixed(2)}vh ${(sizeVh * 0.3).toFixed(2)}vh ${withAlpha(tint, 0.45 + 0.2 * lowFactor)}`,
    glowGradient: `radial-gradient(circle, ${withAlpha(tint, 0.55 * glowStrength)} 0%, ${withAlpha(tint, 0.16 * glowStrength)} 38%, transparent 70%)`,
    phase,
  };
}

export function computeSkyRender({ sun, moon, moonPhase, latitude, localHour }: SkyRenderInput): SkyRender {
  const palette = samplePalette(sun.altitude);

  const sunProj = projectCelestial(sun, latitude);
  const moonProj = projectCelestial(moon, latitude);

  // 月亮自身的亮度：只取决于月相，满月约为白昼的 1/3 亮度感
  const moonGlow = 0.06 + 0.34 * moonPhase.fraction;
  // 作为主光源时再兜一层底：新月不该比纯星光更暗，否则满天星的夜里升起一轮新月画面反而黑下去
  const moonIntensity = Math.max(palette.intensity, moonGlow);

  /**
   * 月亮在主光源里的占比。「无缝切换」的另一半实现就在这一行。
   *
   * 原先是 `sun.altitude < -4 && moon.altitude > -3` 一个布尔量，翻转的那一帧
   * 光色、光强、受光方向会同时瞬变：静态看是每天两次突兀的跳变，拖拽时更明显——
   * 手一抖整片地表的受光面就翻到另一边。改成两条平滑曲线相乘之后，
   * 日月的交接被摊开到「太阳 -1°~-9°」这段暮光里完成，任何时刻都只有一个连续的插值结果。
   *
   * 两个因子各管一件事：太阳落得够低（天暗下来了），且月亮确实升起来了（有月光可用）。
   */
  const moonWeight = smoothstep(clamp01((-sun.altitude - 1) / 8)) * smoothstep(clamp01((moon.altitude + 2) / 5));

  const lightColor = mixColor(palette.light, MOONLIGHT, moonWeight);
  const lightIntensity = palette.intensity + (moonIntensity - palette.intensity) * moonWeight;
  // 受光方向同样插值。日落与月升常在画面两侧，这条插值就是地表高光横扫过去的过程
  const rawLightXPct = sunProj.xPct + (moonProj.xPct - sunProj.xPct) * moonWeight;
  const lightYPct = sunProj.yPct + (moonProj.yPct - sunProj.yPct) * moonWeight;
  const lightAltitude = sun.altitude + (moon.altitude - sun.altitude) * moonWeight;

  /**
   * 光的"方向性"。光源沉到 -12° 以下时把横向位置收回画面正中，也就是取消左右偏向。
   *
   * 这修的是一处真实的跳变：光源转到观察者背后（方位角掠过正北）时，
   * projectCelestial 的 xPct 会被钳在画面边缘，从 96 一步翻到 4。当地时间午夜前后
   * 必然发生一次，地表的受光面会瞬间镜像翻面。原先它藏在"反正没人盯着午夜看"里，
   * 现在天体可以拖，一拖就能撞上。
   *
   * 收向中心而不是想办法插值过去，是因为这个位置本就没有方向可言：
   * 太阳在地平线下 40° 时地面上剩的只有天光和星光，是纯环境光，
   * 让它不偏不倚才是对的，顺带把不连续点抹平。
   */
  const directional = smoothstep(clamp01((lightAltitude + 12) / 10));
  const lightXPct = 50 + (rawLightXPct - 50) * directional;

  const lowFactor = clamp01((8 - lightAltitude) / 12);
  // 接近天顶：波光从贴地平线的倒影带变成近岸大片粼光
  const highFactor = clamp01(lightAltitude / 60);

  // 两条淡入淡出曲线抽成了导出函数：拖拽层要用同一条曲线判断"手柄还在不在"，
  // 搁浅救援（celestial-drag.ts）也要用它判断松手后天上是否还有东西可抓
  const sunOpacity = sunLayerOpacity(sun.altitude);
  const moonOpacity = moonLayerOpacity(moon.altitude, sun.altitude);

  /**
   * 云的三面。三个反照率是从 `docs/assets/voxel-ref/c-noon.png` 逐点反解的：
   * 取实测色除以正午的曝光增益（intensity = 1、CLOUD_EXPOSURE → 约 1.03）。
   *
   * 两条与直觉相反、旧实现踩反了的：正面虽是最暗的一档，但它是**浅蓝**
   * （实测 `#75a8de`），旧写法从 palette.zenith 混，正午能混出比天空还暗的
   * `#90a7dc`，云直接塌成剪影；端面则**亮于**正面，因为云底背光而端面朝着太阳。
   */
  // 云底走自己那道天光：顶面朝上朝太阳，正面朝下只吃得到天空散射。
  // 两个面共用一个光色的话，黄昏整朵云会一起烤成木板——顶面暖棕、正面灰绿，
  // 冷暖对比消失，读起来像天上飘着几块胶合板。
  const underLight = mixColor(lightColor, CLOUD_SKYLIGHT, 0.5);
  const cloudTop = litColor("#d2dfee", lightColor, palette.zenith, lightIntensity, CLOUD_EXPOSURE);
  const cloudFront = litColor("#7aabe0", underLight, palette.zenith, lightIntensity, CLOUD_EXPOSURE);
  const cloudSide = litColor("#c5d9e9", lightColor, palette.zenith, lightIntensity, CLOUD_EXPOSURE);
  // 轮廓高光用光色去描而不是用白色：黄昏时这道边自然变成橙金，那正是晚霞的读法。
  // 它同时是面内渐变的亮端，所以得给足——参考图上朝光那半边的云顶能推到近纯白
  const cloudEdge = mixColor(cloudTop, lightColor, 0.55 + 0.2 * lowFactor);

  const scrimAlpha = 0.14 + 0.26 * palette.intensity;

  return {
    palette,
    phaseLabel: describePhase(sun.altitude),

    skyGradient: `linear-gradient(to bottom, ${palette.zenith} 0%, ${palette.mid} ${Math.round(HORIZON_PCT * 0.58)}%, ${palette.horizon} ${HORIZON_PCT}%, ${palette.horizon} 100%)`,

    hazeGradient: `linear-gradient(to bottom, transparent ${HORIZON_PCT - 24}%, ${withAlpha(palette.horizon, 0.55)} ${HORIZON_PCT - 6}%, ${withAlpha(palette.horizon, 0.9)} ${HORIZON_PCT}%, transparent ${HORIZON_PCT + 0.5}%)`,

    starOpacity: palette.stars,

    cloud: {
      // 参考图里的云是不透明的：形状对了就不必再靠透明度融进天空，
      // 旧值 0.6 只是在给一块形状错误的色板打掩护。只在夜里放低，
      // 让云化进夜空而不是变成几块悬着的灰斑；跟 palette.intensity 而不是
      // lightIntensity 走，后者掺了月光加成，满月半夜也有 0.5（阶段 2R 复盘第 4 条）
      opacity: 0.6 + 0.32 * palette.intensity,
      top: cloudTop,
      front: cloudFront,
      side: cloudSide,
      edge: cloudEdge,
    },

    bodies: {
      sun: buildBody({
        kind: "sun",
        altitude: sun.altitude,
        projected: sunProj,
        opacity: sunOpacity,
        tint: palette.light,
        glowStrength: palette.intensity,
        phase: null,
      }),
      moon: buildBody({
        kind: "moon",
        altitude: moon.altitude,
        projected: moonProj,
        opacity: moonOpacity,
        tint: MOONLIGHT,
        // 用 moonGlow 而不是 moonIntensity：后者在白天被 palette.intensity 顶到 1，
        // 会给正午那枚淡月套上一圈满月的光晕
        glowStrength: moonGlow,
        phase: moonPhase,
      }),
    },

    light: {
      moonWeight,
      color: lightColor,
      intensity: lightIntensity,
      xPct: lightXPct,
      yPct: lightYPct,
      altitude: lightAltitude,
      onScreen: moonWeight > 0.5 ? moonProj.onScreen : sunProj.onScreen,
      lowFactor,
      highFactor,
    },

    sunAltitude: sun.altitude,
    localHour,

    scrimAlpha,
  };
}

/**
 * 服务端首帧 / 客户端未就绪时的兜底渲染。
 * 取"民用暮光"一档：足够暗，浅色文案在上面一定可读，
 * 因此从它过渡到任意真实时刻都不会出现文字读不清的闪烁。
 */
export const FALLBACK_SKY_GRADIENT = (() => {
  const p = samplePalette(-4);
  return `linear-gradient(to bottom, ${p.zenith} 0%, ${p.mid} ${Math.round(HORIZON_PCT * 0.58)}%, ${p.horizon} ${HORIZON_PCT}%, ${p.groundNear} 100%)`;
})();
