"use client";
// 首页全局背景：fixed 铺满视口，随用户所在位置的当地时间实时呈现太阳/月亮的
// 真实位置与对应的天光配色。纯 CSS/SVG 渲染，无位图素材、无第三方依赖。
//
// 图层顺序（由后到前，即 DOM 顺序）：
//   天空渐变 → 星空/银河 → 文案遮罩 → 月亮 → 太阳 → 云 → 地平线雾霭 → 地表场景
//
// 天空以上这几层对所有场景是同一套；地平线以下换成哪一片地表由 lib/scenes.ts
// 注册、useScene 挑选（默认随机，用户选过之后锁定）。新增一个场景只需要写一个
// 组件、在注册表里加一行，这个文件不用动。
//
// 天体可以拖：手柄在 CelestialHandles（独立的 z-20 图层，原因见那个文件），
// 拖动改的是"虚拟时刻"，整份快照跟着重算，因此光影一路同步更新。
//
// 工程约束：
//   - 水合安全：首帧渲染兜底渐变（见 FALLBACK_SKY_GRADIENT），挂载后再淡入真实天色。
//     兜底取"暮光"一档，足够暗，所以浅色文案在过渡前后都可读，不会闪。
//   - prefers-reduced-motion 时关掉所有动效，只留静态一帧。
//   - lite 档（窄屏 / 低核心数）砍掉云、银河与各场景的纯装饰层，星星与波纹减半。
//   - 页面不可见时定时器停表，见 useCelestial。

import { useCelestial, useSkyQuality } from "@/hooks/use-celestial";
import { useScene } from "@/hooks/use-scene";
import { FALLBACK_SKY_GRADIENT, HORIZON_PCT, computeSkyRender, formatClock } from "@/lib/sky-scene";
import { useReducedMotion } from "framer-motion";
import { useCallback, useMemo, useState } from "react";
import CelestialBody from "./CelestialBody";
import CelestialHandles from "./CelestialHandles";
import SceneSwitcher from "./SceneSwitcher";
import Stars from "./Stars";
import { SCENE_COMPONENTS } from "./scenes";

/** 云的布局 */
const CLOUDS = [
  { id: "c1", left: 8, top: 26, h: 7 },
  { id: "c2", left: 22, top: 15, h: 10 },
  { id: "c3", left: 38, top: 30, h: 6 },
  { id: "c4", left: 58, top: 20, h: 9 },
  { id: "c5", left: 76, top: 28, h: 7 },
  { id: "c6", left: 90, top: 13, h: 11 },
];

export default function SkyScene() {
  const { snapshot, manual, scrubTo, resetToNow } = useCelestial();
  const quality = useSkyQuality();
  const reduceMotion = useReducedMotion();
  const { scene, locked, select, shuffle } = useScene();
  const animate = !reduceMotion;

  // 拖拽期间要把长时的 opacity 过渡关掉。那些 1s 的 transition 是给"每分钟走一步"
  // 设计的，逐帧改值时它们会一直在追旧值，星空和云会糊成一团慢半拍的残影
  const [dragging, setDragging] = useState(false);
  const onDragChange = useCallback((next: boolean) => setDragging(next), []);

  const render = useMemo(
    () =>
      snapshot
        ? computeSkyRender({
            sun: snapshot.sun,
            moon: snapshot.moon,
            moonPhase: snapshot.moonPhase,
            latitude: snapshot.location.latitude,
            localHour: snapshot.localHour,
          })
        : null,
    [snapshot],
  );

  // 云海自带一整片云顶，天上再飘几缕会打架
  const Scene = scene ? SCENE_COMPONENTS[scene] : null;
  const showClouds = quality === "full" && scene !== "cloudsea";

  return (
    <>
      <div
        aria-hidden
        data-sky-phase={render?.phaseLabel}
        data-sky-scene={scene ?? undefined}
        className="pointer-events-none fixed inset-0 overflow-hidden"
        style={{ background: FALLBACK_SKY_GRADIENT }}
      >
        {render && Scene && (
          <div className="sky-fade-in absolute inset-0">
            {/* 天空 */}
            <div className="absolute inset-0" style={{ background: render.skyGradient }} />

            <Stars opacity={render.starOpacity} quality={quality} animate={animate} instant={dragging} />

            {/* 首屏文案遮罩：强度跟随光照，保证白字在正午与深夜都过对比度。
                必须画在天体「之下」——压在太阳上面会把正午的白色圆盘染成灰土色，
                整个光源看起来像一块脏掉的贴纸。 */}
            <div
              className="absolute inset-x-0 top-0"
              style={{
                height: `${HORIZON_PCT + 8}%`,
                background: `radial-gradient(ellipse 62% 52% at 50% 40%, rgba(6,10,20,${(render.scrimAlpha * 1.25).toFixed(3)}) 0%, transparent 72%)`,
              }}
            />

            {/* 太阳与月亮同时渲染，各自淡入淡出。太阳画在后面（更靠前），
                黄昏时两者同时在天上，压住月亮的那一侧才是对的 */}
            <CelestialBody body={render.bodies.moon} />
            <CelestialBody body={render.bodies.sun} />

            {/* 云：底面受光色由主光源决定，缓慢横向漂移 */}
            {showClouds && (
              <div
                className={dragging ? "absolute inset-0" : "absolute inset-0 transition-opacity duration-1000"}
                style={{ opacity: render.cloud.opacity }}
              >
                {CLOUDS.map(({ id, left, top, h }, i) => (
                  <div
                    key={id}
                    className={
                      animate ? "sky-cloud sky-drift absolute rounded-full" : "sky-cloud absolute rounded-full"
                    }
                    style={{
                      left: `${left}%`,
                      top: `${top}%`,
                      width: `${h * 3.6}vh`,
                      height: `${h * 0.62}vh`,
                      background: `radial-gradient(ellipse at 50% 62%, ${render.cloud.lit} 0%, ${render.cloud.shade} 58%, transparent 74%)`,
                      animationDuration: animate ? `${90 + i * 24}s` : undefined,
                      animationDelay: animate ? `${-i * 31}s` : undefined,
                    }}
                  />
                ))}
              </div>
            )}

            {/* 地平线雾霭（大气透视）。少了这一层整个场景会立刻塌成廉价渐变 */}
            <div className="absolute inset-0" style={{ background: render.hazeGradient }} />

            <Scene render={render} quality={quality} animate={animate} />
          </div>
        )}
      </div>

      {render && snapshot && (
        <CelestialHandles
          bodies={render.bodies}
          at={snapshot.at}
          location={snapshot.location}
          onScrub={scrubTo}
          onDragChange={onDragChange}
        />
      )}

      <SceneSwitcher
        current={scene}
        locked={locked}
        onSelect={select}
        onShuffle={shuffle}
        manualClock={manual && snapshot ? formatClock(snapshot.at) : null}
        onResetTime={resetToNow}
      />
    </>
  );
}
