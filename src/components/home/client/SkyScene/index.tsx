"use client";
// 首页全局背景：fixed 铺满视口，随用户所在位置的当地时间实时呈现太阳/月亮的
// 真实位置与对应的天光配色。天空与八种地表场景统一使用原创 2.5D 方块 SVG，
// 保留实时天色、天体遮挡与各自专属动效，在任意分辨率下都保持硬朗清晰。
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
// 两道兜底保证拖拽永远有下一步：
//   - 松手防搁浅：在"太阳月亮都不在天上"的时刻松手，时间会自动滑回最近的
//     有天体时刻，天体像是浮回了地平线（见 onCelestialDragEnd）。
//   - 时间胶囊滑块：右下角常驻一枚不依赖天体的时间控制器（实时走字，一拖即停），
//     无月深夜打开页面也有入口，想停在星空下就用它进去、用它出来（见 TimeScrubber）。
//
// 工程约束：
//   - 水合安全：首帧渲染兜底渐变（见 FALLBACK_SKY_GRADIENT），挂载后再淡入真实天色。
//     兜底取"暮光"一档，足够暗，所以浅色文案在过渡前后都可读，不会闪。
//   - prefers-reduced-motion 时关掉所有动效，只留静态一帧。
//   - lite 档（窄屏 / 低核心数）砍掉云、银河与各场景的纯装饰层，星星与波纹减半。
//   - 页面不可见时定时器停表，见 useCelestial。
//   - 开发预览：?skyTime=13:53&scene=ocean&freeze=1 锁定时刻、场景与动画相位，
//     供美术验收截图逐像素比对，生产构建默认失效，见 lib/sky-preview.ts。

import { useCelestial, useSkyQuality } from "@/hooks/use-celestial";
import { useScene } from "@/hooks/use-scene";
import { findRescueTime, isStrandedAt } from "@/lib/celestial-drag";
import { type SkyPreview, readSkyPreview } from "@/lib/sky-preview";
import { FALLBACK_SKY_GRADIENT, HORIZON_PCT, computeSkyRender, formatClock } from "@/lib/sky-scene";
import { useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CelestialBody from "./CelestialBody";
import CelestialHandles from "./CelestialHandles";
import SceneSwitcher from "./SceneSwitcher";
import Stars from "./Stars";
import { SCENE_COMPONENTS } from "./scenes";

/** 搁浅救援的「浮回」动画时长。够短，不抢戏；够长，看得出天体是滑回去而不是闪现 */
const RESCUE_GLIDE_MS = 600;

/** 云的布局 */
const CLOUDS = [
  { id: "c1", left: 7, top: 25, h: 6 },
  { id: "c2", left: 23, top: 14, h: 8 },
  { id: "c3", left: 42, top: 29, h: 5 },
  { id: "c4", left: 66, top: 19, h: 7 },
  { id: "c5", left: 88, top: 12, h: 8 },
];

/**
 * 开发预览参数。只在挂载后读一次：查询串是客户端信息，渲染期读会导致水合不一致。
 * 生产构建里 readSkyPreview 恒返回 null，整条链路自然失效。
 */
function useSkyPreview(): SkyPreview | null {
  const [preview, setPreview] = useState<SkyPreview | null>(null);
  useEffect(() => {
    setPreview(readSkyPreview(window.location.search, new Date()));
  }, []);
  return preview;
}

export default function SkyScene() {
  const { snapshot, manual, scrubTo, resetToNow } = useCelestial();
  const quality = useSkyQuality();
  const reduceMotion = useReducedMotion();
  const { scene: chosenScene, locked, select, shuffle } = useScene();
  const preview = useSkyPreview();
  const animate = !reduceMotion;

  // 预览锁定的场景压过随机/localStorage 的选择，但不写回存储——
  // 截图跑完之后用户下次打开首页看到的还是他自己选的那个
  const scene = preview?.scene ?? chosenScene;

  // 预览时刻走的是同一套 scrubTo，因此截图里的光影和手动拖出来的完全一致
  useEffect(() => {
    if (preview?.at) scrubTo(preview.at);
  }, [preview, scrubTo]);

  // 冻结相位挂在 documentElement 上而不是场景容器：星空、云、地表、PWA 横幅
  // 分散在好几棵树里，只冻结其中一棵，截图照样对不齐
  useEffect(() => {
    if (!preview?.freeze) return;
    const root = document.documentElement;
    root.dataset.skyFreeze = "1";
    return () => {
      delete root.dataset.skyFreeze;
    };
  }, [preview]);

  // 拖拽期间要把长时的 opacity 过渡关掉。那些 1s 的 transition 是给"每分钟走一步"
  // 设计的，逐帧改值时它们会一直在追旧值，星空和云会糊成一团慢半拍的残影
  const [dragging, setDragging] = useState(false);
  // 「浮回」动画进行中。同样逐帧改时间，所以和 dragging 并联决定 instant 模式
  const [rescuing, setRescuing] = useState(false);
  const rescueFrameRef = useRef(0);

  const cancelRescue = useCallback(() => {
    if (rescueFrameRef.current) {
      cancelAnimationFrame(rescueFrameRef.current);
      rescueFrameRef.current = 0;
    }
    setRescuing(false);
  }, []);

  useEffect(
    () => () => {
      if (rescueFrameRef.current) cancelAnimationFrame(rescueFrameRef.current);
    },
    [],
  );

  const onDragChange = useCallback(
    (next: boolean) => {
      // 手一按到天体（或胶囊滑块）上就接管时间，浮回动画立刻让位
      if (next) cancelRescue();
      setDragging(next);
    },
    [cancelRescue],
  );

  // 一切主动改时间的入口（天体拖拽、胶囊滑块、回到现在）都先打断浮回，
  // 否则救援的 rAF 循环会和用户抢着写时间
  const scrub = useCallback(
    (next: Date) => {
      cancelRescue();
      scrubTo(next);
    },
    [cancelRescue, scrubTo],
  );
  const reset = useCallback(() => {
    cancelRescue();
    resetToNow();
  }, [cancelRescue, resetToNow]);

  // 快照每次滚动时间都会换新对象，但 location 按时区缓存、身份稳定，
  // 拿它当依赖不会让回调每帧重建
  const location = snapshot?.location ?? null;

  /**
   * 松手防搁浅。在"太阳月亮都已淡出"的时刻结束拖拽（比如把太阳拽进海里深处，
   * 而月亮恰好也没升起），两枚手柄会双双消失，拖拽就此断头。这里把时间用一段
   * 短促的滑行送回最近的"天上有天体"的时刻——天体是浮回地平线的，不是闪现的，
   * 用户能看懂发生了什么。滑行期间任何主动操作（scrub / reset / 再次按下）都会打断它。
   */
  const onCelestialDragEnd = useCallback(
    (endAt: Date) => {
      if (!location || !isStrandedAt(endAt, location)) return;
      const target = findRescueTime(endAt, location);
      if (!target) return;

      // 减少动效偏好下不演滑行，直接落到目标时刻
      if (reduceMotion) {
        scrubTo(target);
        return;
      }

      cancelRescue();
      setRescuing(true);
      const fromMs = endAt.valueOf();
      const deltaMs = target.valueOf() - fromMs;
      const startedAt = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - startedAt) / RESCUE_GLIDE_MS);
        const eased = 1 - (1 - t) ** 3;
        scrubTo(new Date(fromMs + deltaMs * eased));
        if (t < 1) {
          rescueFrameRef.current = requestAnimationFrame(step);
        } else {
          rescueFrameRef.current = 0;
          setRescuing(false);
        }
      };
      rescueFrameRef.current = requestAnimationFrame(step);
    },
    [location, reduceMotion, scrubTo, cancelRescue],
  );

  const scrubLive = dragging || rescuing;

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
        // 截图脚本靠这个属性判断「时刻真的落位了」再按快门。挂载后会先闪过一帧
        // 实时时刻才切到预览时刻，只等 DOM 出现是不够的
        data-sky-clock={snapshot ? formatClock(snapshot.at) : undefined}
        className="pointer-events-none fixed inset-0 overflow-hidden"
        style={{ background: FALLBACK_SKY_GRADIENT }}
      >
        {render && Scene && (
          // 冻结模式下不挂淡入：它是 both 填充的 opacity 动画，被 paused 钉在
          // 第一帧就等于整个场景不显示
          <div className={preview?.freeze ? "absolute inset-0" : "sky-fade-in absolute inset-0"}>
            {/* 天空 */}
            <div className="absolute inset-0" style={{ background: render.skyGradient }} />

            <Stars opacity={render.starOpacity} quality={quality} animate={animate} instant={scrubLive} />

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
                className={scrubLive ? "absolute inset-0" : "absolute inset-0 transition-opacity duration-1000"}
                style={{ opacity: render.cloud.opacity }}
              >
                {CLOUDS.map(({ id, left, top, h }, i) => (
                  <svg
                    key={id}
                    aria-hidden="true"
                    className={animate ? "sky-cloud sky-drift absolute" : "sky-cloud absolute"}
                    viewBox="0 0 40 16"
                    preserveAspectRatio="none"
                    shapeRendering="crispEdges"
                    style={{
                      left: `${left}%`,
                      top: `${top}%`,
                      width: `${h * 4.2}vh`,
                      height: `${h * 1.35}vh`,
                      animationDuration: animate ? `${90 + i * 24}s` : undefined,
                      animationDelay: animate ? `${-i * 31}s` : undefined,
                    }}
                  >
                    {/* 亮顶面 + 蓝灰正面 + 右侧阴影，与地表方块共用同一光影语言。 */}
                    <path fill={render.cloud.shade} d="M1 10H6V7H12V4H18V2H25V5H31V7H37V10H40V16H1Z" />
                    <path fill={render.cloud.lit} d="M1 8H6V5H12V2H18V0H25V3H31V5H37V8H32L29 11H8L4 9Z" />
                    <path fill={render.cloud.shade} opacity={0.58} d="M29 11L32 8H40V14L37 16H30Z" />
                    <path fill={render.cloud.lit} opacity={0.45} d="M8 5H13V3H20V5H25V7H16V6H8Z" />
                  </svg>
                ))}
              </div>
            )}

            {/* 地平线雾霭（大气透视）。少了这一层整个场景会立刻塌成廉价渐变 */}
            <div className="absolute inset-0" style={{ background: render.hazeGradient }} />

            <Scene
              render={render}
              quality={quality}
              animate={animate}
              scrubbing={scrubLive}
              freeze={Boolean(preview?.freeze)}
            />
          </div>
        )}
      </div>

      {render && snapshot && (
        <CelestialHandles
          bodies={render.bodies}
          at={snapshot.at}
          location={snapshot.location}
          onScrub={scrub}
          onDragChange={onDragChange}
          onDragEnd={onCelestialDragEnd}
        />
      )}

      <SceneSwitcher
        current={scene}
        locked={locked}
        onSelect={select}
        onShuffle={shuffle}
        at={snapshot?.at ?? null}
        manual={manual}
        onScrubTime={scrub}
        onScrubbingChange={onDragChange}
        onResetTime={reset}
      />
    </>
  );
}
