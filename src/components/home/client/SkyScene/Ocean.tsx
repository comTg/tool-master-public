"use client";
// 海面图层：水体渐变 + 地平线亮线 + 天体倒影 + 波光路径 + 波纹。
//
// 波光路径是这个场景的灵魂：一条从天体正下方向观察者展开的梯形亮带，
// 由 clip-path 定形、repeating-linear-gradient 画出细碎反光、
// 再用一个随太阳高度移动的椭圆遮罩控制"最亮处在哪"——
// 太阳低时是贴地平线的细长倒影带，太阳高时是近岸一大片粼光。

import { HORIZON_PCT, type SkyRender } from "@/lib/sky-scene";

/** 波纹行的 y 坐标（占海面高度 %）。越大越靠近观察者 */
const WAVE_ROWS = [3, 7, 12, 18, 25, 33, 42, 52, 64, 78, 93];

interface WaveRow {
  id: string;
  d: string;
  strokeWidth: number;
  /** 0 = 远处，1 = 近处 */
  depth: number;
  duration: number;
  delay: number;
}

/** 模块加载时生成一次波纹路径（纯几何，不随时间变化） */
const WAVES: WaveRow[] = WAVE_ROWS.map((y, i) => {
  const far = 1 - y / 100;
  const amplitude = 0.35 + (1 - far) * 2.6;
  const frequency = 3 + far * 16;

  // 画三段相同波形便于无缝横向平移
  let d = "";
  for (let seg = 0; seg < 3; seg++) {
    const ox = seg * 50 - 25;
    d += `M${ox} ${y}`;
    for (let x = 0; x <= 50; x += 2) {
      const yy = y + Math.sin((x / 50) * frequency * Math.PI * 2 + i) * amplitude;
      d += ` L${(ox + x).toFixed(1)} ${yy.toFixed(2)}`;
    }
  }

  return {
    id: `wave-${y}`,
    d,
    strokeWidth: 0.5 + (1 - far) * 1.3,
    depth: 1 - far,
    duration: 5 + (1 - far) * 16,
    delay: -i * 1.7,
  };
});

interface OceanProps {
  sea: SkyRender["sea"];
  quality: "full" | "lite";
  animate: boolean;
}

export default function Ocean({ sea, quality, animate }: OceanProps) {
  // lite 档只画间隔行，节点数与描边数量直接减半
  const waves = quality === "full" ? WAVES : WAVES.filter((_, i) => i % 2 === 0);

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden"
      style={{ top: `${HORIZON_PCT}%`, background: sea.gradient }}
    >
      {/* 地平线亮线：一像素，但决定了"海天分界"是否立得住 */}
      <div className="absolute inset-x-0 top-0 h-px" style={{ background: sea.horizonLine }} />

      {/* 天体在水面的镜面倒影，紧贴地平线 */}
      <div
        className="absolute top-0 h-[26%] w-[16%] -translate-x-1/2 blur-[3px] mix-blend-screen"
        style={{
          left: `${sea.reflect.xPct}%`,
          opacity: sea.reflect.opacity,
          background: sea.reflect.gradient,
        }}
      />

      {/* 波光路径：两层不同频率叠加，制造错动的碎光感 */}
      <div
        className="absolute inset-y-0 w-[52%] -translate-x-1/2 mix-blend-screen"
        style={{ left: `${sea.glitter.xPct}%`, opacity: sea.glitter.opacity }}
      >
        {sea.glitter.layers.map((layer, i) => (
          <div
            key={layer.key}
            className={[
              "sky-glitter absolute inset-0",
              i === 0 ? "blur-[0.7px]" : "blur-[2.2px]",
              animate ? (i === 0 ? "sky-shimmer-a" : "sky-shimmer-b") : "",
            ].join(" ")}
            style={{
              background: layer.background,
              opacity: layer.opacity,
              maskImage: sea.glitter.mask,
              WebkitMaskImage: sea.glitter.mask,
              // mask 是两层渐变，取交集而非默认的叠加
              maskComposite: "intersect",
              WebkitMaskComposite: "source-in",
            }}
          />
        ))}
      </div>

      {/* 波纹：远处细密、近处粗疏，速度分层 */}
      <svg
        aria-hidden="true"
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        {waves.map((w) => (
          <g
            key={w.id}
            className={animate ? "sky-swell" : undefined}
            style={animate ? { animationDuration: `${w.duration}s`, animationDelay: `${w.delay}s` } : undefined}
          >
            <path
              d={w.d}
              fill="none"
              stroke={sea.waveStroke}
              strokeWidth={w.strokeWidth}
              strokeOpacity={0.06 + 0.2 * w.depth}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
