"use client";

// 写实地表资源的公共渲染层。
//
// 位图只承载山岩、冰雪、树木这些需要真实纹理的部分；天空、天体与时间仍由
// SkyScene 实时计算。资源本身带透明通道，因此太阳和月亮落到地平线后会自然被
// 地表遮住，也不会把生成图片里的固定天空叠到实时天空上。

import type { CSSProperties } from "react";
import type { SceneProps } from "./_shared";

interface RasterLandscapeProps {
  render: SceneProps["render"];
  /** public 下的透明 WebP 路径 */
  src: string;
  /** 不同材质的基础曝光：雪最亮、森林最暗 */
  exposure?: number;
  /** 日出日落时受暖光影响的强度 */
  warmGlow?: number;
  /** 窄屏使用独立取景点，避免 cover 裁掉场景的标志性主体 */
  mobilePosition?: string;
  /** 资源进入 Hero 文案区时的最低局部遮罩强度 */
  copyScrim?: number;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

function imageLayout(src: string): CSSProperties {
  return {
    backgroundImage: `url("${src}")`,
    backgroundRepeat: "no-repeat",
    backgroundSize: "cover",
  };
}

function imageMask(src: string): CSSProperties {
  return {
    WebkitMaskImage: `url("${src}")`,
    WebkitMaskRepeat: "no-repeat",
    WebkitMaskSize: "cover",
    maskImage: `url("${src}")`,
    maskRepeat: "no-repeat",
    maskSize: "cover",
  };
}

export default function RasterLandscape({
  render,
  src,
  exposure = 1,
  warmGlow = 0.35,
  mobilePosition = "center bottom",
  copyScrim = 0.16,
}: RasterLandscapeProps) {
  const { light, palette } = render;
  const daylight = clamp01(light.intensity);
  const brightness = exposure * (0.22 + daylight * 0.78);
  const saturation = 0.68 + daylight * 0.34;
  const contrast = 0.94 + daylight * 0.08;

  // 黄金时刻前后约二十度的柔和窗口；月光不能触发暖色染色。
  const goldenHour = (1 - light.moonWeight) * clamp01(1 - Math.abs(light.altitude - 2) / 12) * warmGlow;
  const mask = imageMask(src);

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden"
      data-scene-art={src}
      style={{ "--sky-art-mobile-position": mobilePosition } as CSSProperties}
    >
      {/* 主资源：只用滤镜调曝光，保留摄影纹理，不把它重新压成色块。 */}
      <div
        className="sky-raster-image absolute inset-0 scale-[1.003]"
        style={{
          ...imageLayout(src),
          filter: `brightness(${brightness.toFixed(3)}) saturate(${saturation.toFixed(3)}) contrast(${contrast.toFixed(3)})`,
        }}
      />

      {/* 夜色只染资源的非透明像素，不在地平线下方盖一块矩形色板。 */}
      <div
        className="sky-raster-mask absolute inset-0"
        style={{
          ...mask,
          background: `linear-gradient(to bottom, ${palette.zenith} 12%, ${palette.groundNear} 100%)`,
          mixBlendMode: "multiply",
          opacity: (0.46 * (1 - daylight)).toFixed(3),
        }}
      />

      {/* 低角度暖光集中在山脊/树梢上，水平位置跟着太阳移动。 */}
      {goldenHour > 0.01 && (
        <div
          className="sky-raster-mask absolute inset-0"
          style={{
            ...mask,
            background: `radial-gradient(ellipse 54% 42% at ${light.xPct}% 42%, ${light.color} 0%, transparent 76%)`,
            mixBlendMode: "screen",
            opacity: goldenHour.toFixed(3),
          }}
        />
      )}

      {/* 场景可能进入 Hero 文案区；遮罩同样裁在资源 alpha 内，只压暗文字背后的
          山体/云层，不会给原本干净的实时天空再盖一层灰。 */}
      <div
        className="sky-raster-mask absolute inset-0"
        style={{
          ...mask,
          background: "radial-gradient(ellipse 42% 27% at 50% 48%, rgba(5,9,18,.92), transparent 78%)",
          opacity: Math.min(0.46, Math.max(copyScrim, render.scrimAlpha * 1.12)).toFixed(3),
        }}
      />
    </div>
  );
}
