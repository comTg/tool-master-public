// 天空场景的视觉映射：把天体位置（高度角/方位角）翻译成各图层需要的具体渲染值。
//
// 这一层决定"好不好看"，和天文精度无关，本质是一张按太阳高度角索引的调色表 +
// 一套屏幕投影公式。所有输出都是纯数据（颜色字符串、百分比、透明度），
// 组件只负责把它们塞进 style，因此配色调整不需要碰任何 JSX。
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
  /** 近地平线海水色 */
  seaNear: string;
  /** 深水色 */
  seaDeep: string;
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
    seaNear: "#050b18",
    seaDeep: "#01030a",
    light: "#9fb6ff",
    intensity: 0.09,
    stars: 1,
  },
  {
    alt: -18,
    zenith: "#03061a",
    mid: "#050c23",
    horizon: "#0a1330",
    seaNear: "#071023",
    seaDeep: "#01040e",
    light: "#a3b8ff",
    intensity: 0.11,
    stars: 1,
  },
  {
    alt: -12,
    zenith: "#061029",
    mid: "#0b1b3e",
    horizon: "#17274f",
    seaNear: "#0b1830",
    seaDeep: "#020715",
    light: "#a8bcff",
    intensity: 0.17,
    stars: 0.86,
  },
  {
    alt: -6,
    zenith: "#122a55",
    mid: "#2c3668",
    horizon: "#5d4470",
    seaNear: "#13213c",
    seaDeep: "#04101f",
    light: "#d29ac2",
    intensity: 0.3,
    stars: 0.44,
  },
  {
    alt: -3,
    zenith: "#1d3f72",
    mid: "#4d4680",
    horizon: "#a85f6a",
    seaNear: "#1e2d49",
    seaDeep: "#071a2c",
    light: "#ff9a8a",
    intensity: 0.45,
    stars: 0.17,
  },
  {
    alt: -0.5,
    zenith: "#28558f",
    mid: "#7a6493",
    horizon: "#ef8259",
    seaNear: "#2b3b53",
    seaDeep: "#0a2438",
    light: "#ff9c5e",
    intensity: 0.62,
    stars: 0.04,
  },
  {
    alt: 3,
    zenith: "#31699f",
    mid: "#7c9cbd",
    horizon: "#ffb271",
    seaNear: "#3f5a72",
    seaDeep: "#0d3350",
    light: "#ffbd7a",
    intensity: 0.78,
    stars: 0,
  },
  {
    alt: 8,
    zenith: "#2d76b6",
    mid: "#84b1d6",
    horizon: "#ffd6a3",
    seaNear: "#5b87a6",
    seaDeep: "#0f4468",
    light: "#ffe0b0",
    intensity: 0.9,
    stars: 0,
  },
  {
    alt: 20,
    zenith: "#2270c6",
    mid: "#72a9dc",
    horizon: "#d3e6f6",
    seaNear: "#6ea8cc",
    seaDeep: "#0c4d7c",
    light: "#fff6e6",
    intensity: 0.97,
    stars: 0,
  },
  {
    alt: 70,
    zenith: "#1462c8",
    mid: "#4f9ee0",
    horizon: "#c3e2f8",
    seaNear: "#79b6d8",
    seaDeep: "#0a5486",
    light: "#ffffff",
    intensity: 1,
    stars: 0,
  },
];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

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

export interface SkyPalette {
  zenith: string;
  mid: string;
  horizon: string;
  seaNear: string;
  seaDeep: string;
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
    seaNear: mixColor(lo.seaNear, hi.seaNear, t),
    seaDeep: mixColor(lo.seaDeep, hi.seaDeep, t),
    light: mixColor(lo.light, hi.light, t),
    intensity: lo.intensity + (hi.intensity - lo.intensity) * t,
    stars: lo.stars + (hi.stars - lo.stars) * t,
  };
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

export interface SkyRender {
  palette: SkyPalette;
  phaseLabel: string;
  /** 天空渐变（CSS background 值） */
  skyGradient: string;
  /** 地平线雾霭渐变，大气透视，写实感的关键一层 */
  hazeGradient: string;
  /** 星空整体透明度 */
  starOpacity: number;
  /** 云层透明度与配色 */
  cloud: { opacity: number; lit: string; shade: string };
  /** 主光源（太阳或月亮） */
  body: {
    kind: "sun" | "moon";
    visible: boolean;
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
    /** 圆盘渐变 */
    discGradient: string;
    /** 圆盘外发光 */
    discShadow: string;
    /** 光晕渐变 */
    glowGradient: string;
    /** 月相；kind 为 sun 时为 null */
    phase: MoonPhase | null;
  };
  sea: {
    gradient: string;
    /** 地平线亮线颜色 */
    horizonLine: string;
    /** 天体在水面的倒影 */
    reflect: { opacity: number; xPct: number; gradient: string };
    /** 波光路径 */
    glitter: {
      xPct: number;
      opacity: number;
      /** 两层不同频率的亮带，制造错动感 */
      layers: { key: string; background: string; opacity: number }[];
      /** 遮罩：镜面反射点随太阳升高向观察者靠近 */
      mask: string;
    };
    /** 波纹描边色 */
    waveStroke: string;
  };
  /** Hero 文案遮罩强度 */
  scrimAlpha: number;
}

export interface SkyRenderInput {
  sun: HorizontalCoords;
  moon: HorizontalCoords;
  moonPhase: MoonPhase;
  latitude: number;
}

export function computeSkyRender({ sun, moon, moonPhase, latitude }: SkyRenderInput): SkyRender {
  const palette = samplePalette(sun.altitude);

  // 夜间且月亮升起时，主光源切换到月亮
  const useMoon = sun.altitude < -4 && moon.altitude > -3;
  const active = useMoon ? moon : sun;
  const projected = projectCelestial(active, latitude);

  const lightColor = useMoon ? "#dce6ff" : palette.light;
  // 月光强度只取决于月相，满月约为白昼的 1/3 亮度感
  const lightIntensity = useMoon ? 0.06 + 0.34 * moonPhase.fraction : palette.intensity;

  // 贴地平线：更大、更暖、光晕更散
  const lowFactor = clamp01((8 - active.altitude) / 12);
  // 接近天顶：波光从贴地平线的倒影带变成近岸大片粼光
  const highFactor = clamp01(active.altitude / 60);

  const sizeVh = BODY_BASE_VH * BODY_SCALE * (1 + 0.45 * lowFactor) * (useMoon ? 0.86 : 1);
  const glowVh = sizeVh * (useMoon ? 4.6 : 6.8) * (1 + 0.6 * lowFactor);
  // 宽度上限按 1.4 倍换算：在 16:10 及更宽的屏幕上不触发，只约束竖屏手机
  const sizeCss = `min(${sizeVh.toFixed(2)}vh, ${(sizeVh * 1.4).toFixed(2)}vw)`;
  const glowCss = `min(${glowVh.toFixed(2)}vh, ${(glowVh * 1.4).toFixed(2)}vw)`;

  const cloudLit = mixColor(palette.horizon, "#ffffff", clamp01(palette.intensity * 0.85));
  const cloudShade = mixColor(palette.zenith, cloudLit, 0.35);

  const glitterVisible = projected.onScreen && active.altitude > -0.5;
  const glitterOpacity = glitterVisible ? Math.min(0.95, lightIntensity * (0.45 + 0.55 * lowFactor)) : 0;
  const maskW = 34 + 30 * highFactor;
  const maskH = 108 - 36 * highFactor;
  const maskY = -4 + 56 * highFactor;

  const scrimAlpha = 0.14 + 0.26 * palette.intensity;

  return {
    palette,
    phaseLabel: describePhase(sun.altitude),

    skyGradient: `linear-gradient(to bottom, ${palette.zenith} 0%, ${palette.mid} ${Math.round(HORIZON_PCT * 0.58)}%, ${palette.horizon} ${HORIZON_PCT}%, ${palette.horizon} 100%)`,

    hazeGradient: `linear-gradient(to bottom, transparent ${HORIZON_PCT - 24}%, ${withAlpha(palette.horizon, 0.55)} ${HORIZON_PCT - 6}%, ${withAlpha(palette.horizon, 0.9)} ${HORIZON_PCT}%, transparent ${HORIZON_PCT + 0.5}%)`,

    starOpacity: palette.stars,

    cloud: {
      opacity: 0.3 + 0.3 * palette.intensity,
      lit: cloudLit,
      shade: cloudShade,
    },

    body: {
      kind: useMoon ? "moon" : "sun",
      // 高度角低于 -8° 就整体不渲染。圆盘本来会被海面遮住，但光晕直径可达 180vh，
      // 中心沉到画面下方时顶部仍会探进天空，导致午夜出现一团不该有的光。
      // 保留 -8~0° 这一段，是为了留住"日落沉入海面"被逐渐遮挡的过程。
      visible: projected.onScreen && active.altitude > -8,
      xPct: projected.xPct,
      yPct: projected.yPct,
      sizeCss,
      glowCss,
      discGradient: `radial-gradient(circle, #fffef8 0%, #fffdf2 34%, ${mixColor("#fff8e0", palette.light, 0.55)} 68%, ${palette.light} 100%)`,
      discShadow: `0 0 ${(sizeVh * 0.9).toFixed(2)}vh ${(sizeVh * 0.3).toFixed(2)}vh ${withAlpha(palette.light, 0.45 + 0.2 * lowFactor)}`,
      glowGradient: `radial-gradient(circle, ${withAlpha(lightColor, 0.55 * lightIntensity)} 0%, ${withAlpha(lightColor, 0.16 * lightIntensity)} 38%, transparent 70%)`,
      phase: useMoon ? moonPhase : null,
    },

    sea: {
      gradient: `linear-gradient(to bottom, ${mixColor(palette.horizon, palette.seaNear, 0.55)} 0%, ${palette.seaNear} 16%, ${mixColor(palette.seaNear, palette.seaDeep, 0.6)} 52%, ${palette.seaDeep} 100%)`,

      horizonLine: withAlpha(mixColor(palette.horizon, "#ffffff", 0.35), 0.5 + 0.35 * palette.intensity),

      reflect: {
        // 镜面倒影只在天体贴近地平线时出现
        opacity: projected.onScreen && active.altitude > -1.5 && active.altitude < 14 ? 0.55 * lightIntensity : 0,
        xPct: projected.xPct,
        gradient: `radial-gradient(ellipse 55% 100% at 50% 0%, ${withAlpha(lightColor, 0.95)} 0%, ${withAlpha(lightColor, 0.35)} 40%, transparent 78%)`,
      },

      glitter: {
        xPct: projected.xPct,
        opacity: glitterOpacity,
        layers: [
          {
            key: "fine",
            background: `repeating-linear-gradient(to bottom, ${withAlpha(lightColor, 0.9)} 0 1.6px, transparent 1.6px 6px)`,
            opacity: 1,
          },
          {
            key: "coarse",
            background: `repeating-linear-gradient(to bottom, ${withAlpha(lightColor, 0.9)} 0 2.6px, transparent 2.6px 11px)`,
            opacity: 0.6,
          },
        ],
        // 两层遮罩求交（见 Ocean 的 maskComposite）：
        //   1. 椭圆——控制"最亮处在哪"，随太阳升高向观察者移动
        //   2. 横向渐隐——把 clip-path 梯形的硬直边化掉，
        //      否则高日角时整条亮带会读成一条边缘锐利的"跑道"而不是水面粼光
        mask: `radial-gradient(ellipse ${maskW.toFixed(0)}% ${maskH.toFixed(0)}% at 50% ${maskY.toFixed(0)}%, #000 0%, rgba(0,0,0,.5) 42%, transparent 100%), linear-gradient(to right, transparent 0%, #000 24%, #000 76%, transparent 100%)`,
      },

      waveStroke: withAlpha(mixColor(palette.seaNear, lightColor, 0.55), 0.35 + 0.65 * lightIntensity),
    },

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
  return `linear-gradient(to bottom, ${p.zenith} 0%, ${p.mid} ${Math.round(HORIZON_PCT * 0.58)}%, ${p.horizon} ${HORIZON_PCT}%, ${p.seaDeep} 100%)`;
})();
