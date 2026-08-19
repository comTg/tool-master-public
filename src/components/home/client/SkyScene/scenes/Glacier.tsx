"use client";
// 冰川：冰原 + 远处冰盖 + 一排冰塔（serac）+ 前景冰面裂隙，夜里挂极光。
//
// 冰和雪不一样：雪是漫反射的白，冰是半透明的青。冰体内部会把长波吃掉，
// 越厚越蓝——所以裂隙深处是墨蓝、断面是青绿，而受光的顶面才接近白。
// 整个场景的配色就是围绕这一点排的。
//
// 极光只在天黑后出现（跟着 palette.stars 走），这也是把它放在冰川而不是别的
// 场景里的原因：极光椭圆带本来就压在高纬度冰原上空。
//
// 图层顺序（后画的更近）：极光 → 冰原底色 → 冰盖 → 冰塔 → 前景冰面+裂隙。
// 前景冰面必须是不透明的，它的作用就是切掉冰塔的下半截，给出"冰塔在远处"的距离感。

import { mulberry32 } from "@/lib/prng";
import { ridgePath } from "@/lib/scene-shapes";
import { useMemo } from "react";
import {
  HORIZON_PCT,
  type SceneProps,
  aerial,
  bandAspect,
  lightBias,
  litSurface,
  mixColor,
  vp,
  withAlpha,
} from "./_shared";

/** 冰盖顶边的视口位置（%），与冰塔、前景冰面一起构成三层纵深 */
const CAP_TOP = HORIZON_PCT - 3;
const SERAC_TOP = HORIZON_PCT - 8;
const FIELD_TOP = HORIZON_PCT + 6;

/** 远处冰盖：起伏极小、棱角分明 */
const ICE_CAP = ridgePath({
  seed: 0x1ce01,
  peaks: 7,
  baseY: vp(4, CAP_TOP),
  amplitude: vp(2.6, CAP_TOP),
  sharpness: 0.95,
  roughness: 0.85,
});

interface Serac {
  id: string;
  d: string;
  /** 0~1，越大越亮，用来把一排冰塔拉开层次 */
  tint: number;
}

/**
 * 冰塔林：冰川断裂带上被挤出来的一排冰楔。
 *
 * 造型上唯一要守住的是**上窄下宽的楔形**：冰塔是被推挤加融蚀出来的，顶端总在收，
 * 直上直下的方块会立刻读成楼房——这是这个场景最容易翻车的地方。
 * 宽度按 bandAspect 折算，否则宽屏上一根冰塔会摊成一堵墙。
 */
const SERACS: Serac[] = (() => {
  const rnd = mulberry32(0x1ce02);
  const unit = bandAspect(SERAC_TOP);
  const out: Serac[] = [];
  let x = -6;
  let i = 0;
  while (x < 106) {
    // 顶边落在 y=3~34，底边一路到 100（会被前景冰面切掉）
    const top = 3 + rnd() * 31;
    const h = 100 - top;
    const base = h * (0.24 + rnd() * 0.16) * unit;
    // 顶宽只有底宽的两三成
    const cap = base * (0.16 + rnd() * 0.2);
    const lean = (rnd() - 0.5) * base * 0.5;
    const capX = x + base * 0.5 + lean;
    const d = [
      `M${x.toFixed(2)} 100`,
      `L${(capX - cap).toFixed(2)} ${(top + h * 0.06).toFixed(2)}`,
      `L${(capX - cap * 0.25).toFixed(2)} ${top.toFixed(2)}`,
      `L${(capX + cap * 0.7).toFixed(2)} ${(top + h * 0.03).toFixed(2)}`,
      `L${(x + base).toFixed(2)} 100`,
      "Z",
    ].join(" ");
    out.push({ id: `serac-${i}`, d, tint: rnd() });
    x += base * (0.5 + rnd() * 0.9);
    i++;
  }
  return out;
})();

interface Crevasse {
  id: string;
  d: string;
  /** 0 = 远，1 = 近 */
  depth: number;
}

/**
 * 冰面裂隙。行的 y 沿透视律 y ∝ t^1.7 排布，同一行内随机取几段。
 * 每条裂隙是一个中间最宽的梭形——俯视看下去，裂口最宽处就是地表那一条缝。
 */
const CREVASSES: Crevasse[] = (() => {
  const rnd = mulberry32(0x1ce03);
  const out: Crevasse[] = [];
  const rows = 9;
  for (let r = 0; r < rows; r++) {
    const depth = (r + 1) / rows;
    const y = 100 * depth ** 1.7;
    const count = 2 + Math.round(rnd() * 2);
    for (let c = 0; c < count; c++) {
      const cx = rnd() * 112 - 6;
      // 长度压在十几个单位以内：拉得太长会读成一条横贯画面的划痕，而不是地上的一道缝
      const half = (2 + rnd() * 5) * (0.4 + depth);
      const thick = (0.35 + rnd() * 0.9) * (0.3 + depth * 1.6);
      // 两端不等高，让裂隙略微斜着走。整排水平平行线是最典型的"生成感"
      const skew = (rnd() - 0.5) * half * 0.35;
      const d =
        `M${(cx - half).toFixed(1)} ${(y - skew).toFixed(2)} ` +
        `Q${cx.toFixed(1)} ${(y - thick).toFixed(2)} ${(cx + half).toFixed(1)} ${(y + skew).toFixed(2)} ` +
        `Q${cx.toFixed(1)} ${(y + thick).toFixed(2)} ${(cx - half).toFixed(1)} ${(y - skew).toFixed(2)} Z`;
      out.push({ id: `crev-${r}-${c}`, d, depth });
    }
  }
  return out;
})();

interface Curtain {
  id: string;
  d: string;
  duration: number;
  delay: number;
  weight: number;
}

/**
 * 极光帘幕。每条是一个上窄下宽的波状竖带：中心线沿 y 做正弦摆动。
 * 下缘刻意做成参差的——真实极光的下缘是一排细密的竖直射线，齐平的下缘一眼假。
 */
const CURTAINS: Curtain[] = (() => {
  const rnd = mulberry32(0x1ce04);
  return Array.from({ length: 5 }, (_, i) => {
    const cx = 8 + i * 20 + rnd() * 9;
    const amp = 4 + rnd() * 6;
    const k = 0.035 + rnd() * 0.02;
    const phase = rnd() * 6.3;
    // 帘幕要窄。宽了以后几条一叠就糊成一整片绿雾，星星、月亮、首屏文案全被吃掉——
    // 极光该是"挂在天上的几道光带"，不是给天空换个底色
    const halfTop = 0.6 + rnd() * 1.1;
    const halfBottom = 2.5 + rnd() * 4;
    const bottom = 52 + rnd() * 18;

    const left: string[] = [];
    const right: string[] = [];
    for (let y = 0; y <= bottom; y += 4) {
      const t = y / bottom;
      const center = cx + Math.sin(y * k + phase) * amp;
      const half = halfTop + (halfBottom - halfTop) * t ** 1.4;
      left.push(`${(center - half).toFixed(2)} ${y}`);
      right.unshift(`${(center + half + (y > bottom * 0.6 ? (rnd() - 0.5) * 1.4 : 0)).toFixed(2)} ${y}`);
    }
    return {
      id: `curtain-${i}`,
      d: `M${left.join(" L")} L${right.join(" L")} Z`,
      duration: 26 + i * 9,
      delay: -i * 7,
      weight: 0.5 + 0.5 * rnd(),
    };
  });
})();

export default function Glacier({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;

  const tone = useMemo(() => {
    const bias = lightBias(light);
    return {
      bias,
      iceLit: litSurface("#e6f4fb", light, palette.zenith, 1.3),
      iceShade: mixColor("#2c6d92", palette.zenith, 0.5),
      /** 冰体内部散射出来的青光。冰越厚越蓝，这个颜色不太跟天光走 */
      glacial: mixColor("#39b7d8", palette.zenith, Math.max(0, 0.35 - 0.25 * light.intensity)),
      deep: mixColor("#08283f", palette.groundNear, 0.5),
    };
  }, [palette, light]);

  const farPlain = `linear-gradient(to bottom, ${mixColor(palette.horizon, tone.iceLit, 0.45)} 0%, ${mixColor(tone.iceLit, palette.groundFar, 0.45)} 100%)`;
  const nearPlain = `linear-gradient(to bottom, ${mixColor(tone.iceLit, palette.groundFar, 0.3)} 0%, ${mixColor(tone.iceShade, palette.groundNear, 0.45)} 55%, ${mixColor(tone.iceShade, palette.groundNear, 0.75)} 100%)`;

  // 极光跟着星空一起显隐。系数压到 0.4：极光是这个场景的彩蛋不是主角，
  // 亮过头会盖住月亮、洗掉星星，首屏白字压在绿幕上也读不清
  const auroraOpacity = palette.stars * 0.4;

  return (
    <>
      {/* 极光。画在地表之前，因为它在天上——被后面的冰塔挡住才对 */}
      {quality === "full" && auroraOpacity > 0.02 && (
        <div
          className="pointer-events-none absolute inset-x-0 top-0 blur-[5px] mix-blend-screen"
          style={{ height: `${HORIZON_PCT}%`, opacity: auroraOpacity }}
        >
          <svg
            aria-hidden="true"
            className="absolute inset-0 h-full w-full"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <defs>
              {/* 下绿上紫：氧原子 557.7nm 的绿在低层、氮分子发射带的紫红在高层，照抄物理就好看 */}
              <linearGradient id="glacier-aurora" x1="0" x2="0" y1="1" y2="0">
                <stop offset="0%" stopColor="#7dffc4" stopOpacity="0.85" />
                <stop offset="38%" stopColor="#3fe0b0" stopOpacity="0.5" />
                <stop offset="72%" stopColor="#5aa8ff" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#b98cff" stopOpacity="0" />
              </linearGradient>
            </defs>
            {CURTAINS.map((c) => (
              <path
                key={c.id}
                d={c.d}
                fill="url(#glacier-aurora)"
                opacity={c.weight}
                className={animate ? "sky-aurora" : undefined}
                style={animate ? { animationDuration: `${c.duration}s`, animationDelay: `${c.delay}s` } : undefined}
              />
            ))}
          </svg>
        </div>
      )}

      {/* 冰原底色 */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0"
        style={{ top: `${HORIZON_PCT}%`, background: farPlain }}
      >
        <div
          className="absolute inset-x-0 top-0 h-px"
          style={{ background: withAlpha(mixColor(palette.horizon, "#ffffff", 0.4), 0.45 + 0.35 * palette.intensity) }}
        />
      </div>

      {/* 远处冰盖：几乎被大气透视吃光，只留一条参差的边 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${CAP_TOP}%` }}>
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <path d={ICE_CAP.d} fill={aerial(tone.iceLit, palette.horizon, 0.18)} />
        </svg>
      </div>

      {/* 冰塔林 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${SERAC_TOP}%` }}>
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <defs>
            {/* 一个渐变喂给所有冰塔：太阳在无穷远，每个块体的受光方向是一样的 */}
            <linearGradient
              id="glacier-serac"
              x1={tone.bias >= 0 ? "1" : "0"}
              x2={tone.bias >= 0 ? "0" : "1"}
              y1="0"
              y2="0"
            >
              <stop offset="0%" stopColor={aerial(tone.iceLit, palette.horizon, 0.45)} />
              <stop offset="45%" stopColor={aerial(mixColor(tone.iceLit, tone.glacial, 0.5), palette.horizon, 0.45)} />
              <stop offset="100%" stopColor={aerial(tone.iceShade, palette.horizon, 0.45)} />
            </linearGradient>
          </defs>
          {(quality === "full" ? SERACS : SERACS.filter((_, i) => i % 2 === 0)).map((s) => (
            <path key={s.id} d={s.d} fill="url(#glacier-serac)" opacity={0.7 + 0.3 * s.tint} />
          ))}
        </svg>
      </div>

      {/* 前景冰面 + 裂隙。不透明，负责切掉冰塔的下半截 */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden"
        style={{ top: `${FIELD_TOP}%`, background: nearPlain }}
      >
        {/* 前景冰面的上唇。它切掉了冰塔的下半截，不给这条边一点高光的话，
            那道横切会读成"图层没对齐"，而不是"脚下这块冰台高出去一截" */}
        <div
          className="absolute inset-x-0 top-0 h-px"
          style={{ background: withAlpha(mixColor(tone.iceLit, "#ffffff", 0.3), 0.35 + 0.4 * light.intensity) }}
        />

        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          {(quality === "full" ? CREVASSES : CREVASSES.filter((_, i) => i % 2 === 0)).map((c) => (
            <g key={c.id}>
              <path d={c.d} fill={tone.deep} fillOpacity={0.3 + 0.45 * c.depth} />
              {/* 裂口上唇接光，是让裂隙"凹下去"而不是"贴上去"的唯一线索 */}
              <path
                d={c.d}
                fill="none"
                stroke={mixColor(tone.glacial, tone.iceLit, 0.4)}
                strokeWidth={0.18 + 0.3 * c.depth}
                strokeOpacity={0.22 + 0.4 * light.intensity}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
        </svg>

        {/* 冰面反光：主光源在冰上拖出的一条哑光高光带，比水面的粼光钝得多。
            必须用径向渐变——线性渐变只在纵向淡出，横向是齐的，
            叠上 screen 之后会在冰面上留下一个边界清晰的亮矩形 */}
        {light.onScreen && light.altitude > -2 && (
          <div
            className="absolute inset-y-0 w-[46%] -translate-x-1/2 blur-[22px] mix-blend-screen"
            style={{
              left: `${light.xPct}%`,
              background: `radial-gradient(ellipse 55% 70% at 50% 0%, ${withAlpha(light.color, 0.5)} 0%, ${withAlpha(light.color, 0.14)} 45%, transparent 78%)`,
              opacity: 0.28 + 0.4 * light.intensity,
            }}
          />
        )}
      </div>
    </>
  );
}
