"use client";
// 云海：站在峰顶之上俯瞰。露头的远峰 + 五层云顶，日角低时破云成金。
//
// 云海和大海的差别全在光的行为上：水面是镜面，反射的是一条通向太阳的粼光带；
// 云是体散射介质，光进去被反复弹射再漫出来，所以云顶的受光是**大片柔和的面**，
// 而且太阳低时会从云缝里透出成束的光。照着这两条画，就不会画成"白色的海"。
//
// 图层顺序：云海底色 → 露头远峰 → 云顶由远及近 → 破云光束（压在最近一层云之下）。

import { mulberry32 } from "@/lib/prng";
import { type Silhouette, ridgePath, scallopPath } from "@/lib/scene-shapes";
import { useMemo } from "react";
import { HORIZON_PCT, type SceneProps, aerial, lightBias, litSurface, mixColor, vp, withAlpha } from "./_shared";

const PEAK_TOP = HORIZON_PCT - 18;

/**
 * 露出云海的远峰。基线压得很低、振幅给得足——露头的只是山尖，山体埋在云下面，
 * 所以画面上看到的应该是几个孤立的三角，而不是一条连续的山脊。
 */
const PEAKS: Silhouette = ridgePath({
  seed: 0xc10d01,
  peaks: 3,
  // baseY 必须大于 amplitude：小于的话峰顶会被 ridgePath 的上界钳住，
  // 整条山脊被削平成一块贴着 band 顶边的色块
  baseY: vp(13.5, PEAK_TOP),
  amplitude: vp(11, PEAK_TOP),
  sharpness: 0.95,
  roughness: 0.5,
});

interface CloudRow {
  id: string;
  topPct: number;
  shape: Silhouette;
  /** 0 = 最远，1 = 最近 */
  depth: number;
  /** 往复漂移的周期。层间不同速，产生视差 */
  duration: number;
  delay: number;
}

/**
 * 一层云顶。
 *
 * baseY / amplitude 全部用 vp() 从"占视口高度的百分比"折算：band 越靠近画面底部
 * 越矮，同一个 y 单位对应的像素越少。直接写死单位的话，最近那层的鼓包会缩成
 * 一条细边——而它本该是画面里最大最饱满的一团。
 */
function cloudRow(id: string, seed: number, topOffset: number, puffs: number, liftPct: number, i: number): CloudRow {
  const topPct = HORIZON_PCT + topOffset;
  return {
    id,
    topPct,
    shape: scallopPath({
      seed,
      puffs,
      baseY: vp(liftPct * 1.5, topPct),
      amplitude: vp(liftPct, topPct),
    }),
    depth: i / 4,
    duration: 74 - i * 9,
    delay: -i * 8,
  };
}

const ROWS: CloudRow[] = [
  cloudRow("r0", 0xc10d11, -1, 22, 1.6, 0),
  cloudRow("r1", 0xc10d12, 2.5, 16, 2.3, 1),
  cloudRow("r2", 0xc10d13, 7, 12, 3.2, 2),
  cloudRow("r3", 0xc10d14, 14, 8, 4.4, 3),
  cloudRow("r4", 0xc10d15, 24, 5, 6, 4),
];

/** 破云光束。比森林那束更宽更散——云缝比树冠的缝隙大得多 */
const SHAFTS = (() => {
  const rnd = mulberry32(0xc10d02);
  return Array.from({ length: 6 }, (_, i) => ({
    id: `shaft-${i}`,
    angle: -34 + i * 12 + (rnd() - 0.5) * 6,
    width: 3 + rnd() * 6,
    opacity: 0.35 + rnd() * 0.65,
  }));
})();

export default function CloudSea({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;

  const tone = useMemo(() => {
    const bias = lightBias(light);
    return {
      bias,
      /** 云顶：几乎是纯粹的受光面，所以曝光给得比别的地表都高 */
      top: litSurface("#ffffff", light, palette.zenith, 1.5),
      /** 云谷：光在云体里被散射掉后剩下的冷色，永远偏蓝 */
      valley: mixColor("#7d93b8", palette.zenith, 0.55),
      rim: withAlpha(mixColor(light.color, "#fff0d0", 0.3), 0.85 * light.intensity),
    };
  }, [palette, light]);

  // 破云：太阳露头、角度不高、且在画面内时才成立。
  // 乘 (1 - moonWeight) 而不是写 !isMoon——月光穿不出这种光柱，但"日光让位给月光"
  // 是一段渐变，写成布尔判断会让光柱在暮光里某一帧整条消失
  const shaft =
    light.onScreen && light.altitude > -2 && light.altitude < 18
      ? Math.min(1, (light.altitude + 2) / 7) *
        (1 - Math.max(0, light.altitude - 9) / 9) *
        light.intensity *
        (1 - light.moonWeight)
      : 0;

  return (
    <>
      {/* 云海底色。看不到"海底"，所以下半部只需要一路暗下去 */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0"
        style={{
          top: `${HORIZON_PCT}%`,
          background: `linear-gradient(to bottom, ${mixColor(palette.horizon, tone.top, 0.5)} 0%, ${mixColor(tone.top, tone.valley, 0.55)} 40%, ${mixColor(tone.valley, palette.groundNear, 0.6)} 100%)`,
        }}
      />

      {/* 露头远峰：只剩一点点山尖，颜色几乎被大气吃光 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${PEAK_TOP}%` }}>
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <path d={PEAKS.d} fill={aerial(mixColor("#3d4a63", palette.zenith, 0.35), palette.horizon, 0.06)} />
          {light.lowFactor > 0.2 && (
            <path
              d={PEAKS.edge}
              fill="none"
              stroke={tone.rim}
              strokeWidth={1}
              strokeOpacity={0.6}
              vectorEffect="non-scaling-stroke"
              style={{ mixBlendMode: "screen" }}
            />
          )}
        </svg>
      </div>

      {ROWS.map((row) => (
        <div key={row.id} className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${row.topPct}%` }}>
          <svg
            aria-hidden="true"
            className="absolute inset-0 h-full w-full"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id={`cloudsea-${row.id}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={aerial(tone.top, palette.horizon, row.depth)} />
                <stop
                  offset="38%"
                  stopColor={aerial(mixColor(tone.top, tone.valley, 0.4), palette.horizon, row.depth)}
                />
                <stop offset="100%" stopColor={aerial(tone.valley, palette.horizon, row.depth)} />
              </linearGradient>
            </defs>
            <g
              className={animate ? "sky-cloud-drift" : undefined}
              style={animate ? { animationDuration: `${row.duration}s`, animationDelay: `${row.delay}s` } : undefined}
            >
              <path d={row.shape.d} fill={`url(#cloudsea-${row.id})`} />
              {/* 云顶迎光的一条亮边。云是散射体，这条边比山脊的镶边柔，所以描粗一点、透明一点 */}
              <path
                d={row.shape.edge}
                fill="none"
                stroke={tone.rim}
                strokeWidth={2 + row.depth * 2}
                strokeOpacity={0.15 + 0.35 * light.intensity}
                vectorEffect="non-scaling-stroke"
                style={{ mixBlendMode: "screen" }}
              />
            </g>
          </svg>

          {/* 破云光束插在倒数第二层：从远处云缝里射出来，被最近一层云挡住脚 */}
          {row.id === "r3" && quality === "full" && shaft > 0.04 && (
            <div
              className="absolute"
              style={{
                left: `${light.xPct}%`,
                top: `${((light.yPct - row.topPct) / (100 - row.topPct)) * 100}%`,
                opacity: shaft * 0.62,
              }}
            >
              {SHAFTS.map((s) => (
                <div
                  key={s.id}
                  className={
                    animate ? "sky-ray absolute -translate-x-1/2 blur-[9px]" : "absolute -translate-x-1/2 blur-[9px]"
                  }
                  style={{
                    width: `${s.width}vw`,
                    height: "70vh",
                    transformOrigin: "top center",
                    transform: `rotate(${s.angle}deg)`,
                    opacity: s.opacity,
                    background: `linear-gradient(to bottom, ${withAlpha(light.color, 0.55)}, ${withAlpha(light.color, 0.16)} 42%, transparent 80%)`,
                    mixBlendMode: "screen",
                    animationDuration: `${11 + s.width * 1.6}s`,
                    animationDelay: `${-s.width * 2.5}s`,
                  }}
                />
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
