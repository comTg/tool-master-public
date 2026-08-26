"use client";

// 大海 · SVG 体素实现（方案阶段 2 · VOX-02）。
//
// 2026-08-25 起这是**回落实现**：主路径改走 WebGL（阶段 2R），见 voxel3d/。
// 它没有倒角、软阴影与真透视，但已通过阶段 2 的完整验收，
// 在 WebGL 不可用时能独立撑起整个场景，不是残次品。
//
// 构图按 C 版参考图：两侧梯田岛屿贴着核心区边缘，中央整片开阔海面，
// Hero 安全区（画面中部）只有水和天，不放任何识别物。
//
// 三件事决定了这个场景长什么样，都在别处实现，这里只负责摆位：
//   - 海面的高密度体素高度场与斜向浪脊 → VoxelWave
//   - 岛屿的退台分层与合并渲染        → VoxelTerrain / VoxelTree
//   - 材质三面配色与黄昏/夜间钳制      → voxel/materials.ts
//
// 性能上唯一需要小心的是 §5.3：时间一变只更新 stage 上的 CSS 变量，
// 体素树必须原样复用。所以下面凡是"不依赖时间"的 JSX 全部 useMemo 住，
// 依赖里只有 frame / quality / animate，没有 render。

import { useMemo } from "react";
import type { SceneProps } from "./_shared";
import VoxelStage, { type VoxelFrame } from "./voxel/VoxelStage";
import VoxelTerrain, { type TerraceStep, roughen, terraceTops } from "./voxel/VoxelTerrain";
import VoxelTree, { CROWNS } from "./voxel/VoxelTree";
import VoxelWave from "./voxel/VoxelWave";
import { fillOf, materialVars, quantizeLight } from "./voxel/materials";
import type { Grain, MaterialId } from "./voxel/types";

/** 本场景用到的材质。只解算这些，全表 16 种每帧算一遍纯属浪费 */
const USED: readonly MaterialId[] = [
  "waterFar",
  "waterShallow",
  "water",
  "waterDeep",
  "foam",
  "sand",
  "rock",
  "soil",
  "grass",
  "wood",
  "leaf",
  "leafDeep",
];

/** 海面与岛屿共用的颗粒档位，交给 VoxelStage 生成接缝 pattern */
const GRAINS: readonly Grain[] = [4, 6, 8, 12];

/**
 * 岛屿的退台：由内向外一档档抬升，形成 C 版那种梯田剖面。
 *
 * 尺寸按 C 版读图规格反推：岛约占 11% 画宽、露出水面约 10% 画高。
 * 核心区 640 宽、画布 360 高，折合 10 格 × 8 = 80 宽、5 格 × 8 = 40 高，宽高比 2:1。
 * 第一版做成 13 格宽 × 10 格高，比例接近 1.3:1，读出来是一座塔而不是一座岛。
 */
const ISLAND_STEPS: readonly TerraceStep[] = [
  { cols: 3, rise: 1 },
  { cols: 2, rise: 1 },
  { cols: 2, rise: 2 },
  { cols: 2, rise: 1 },
  { cols: 2, rise: 1 },
];

const ISLAND_GRAIN: Grain = 8;
/** 退台总抬升（格）。等于 ISLAND_STEPS 里 rise 之和，兼作网格原点的抬升量 */
const ISLAND_RISE = ISLAND_STEPS.reduce((sum, s) => sum + s.rise, 0);

/**
 * 岛屿分层：草 → 土 → 沙 → 岩。
 *
 * 草和岩之间一定要垫一层土：直接从亮绿切到灰褐，交界处会读成一条贴上去的绿边，
 * 而不是"草长在土上、土压在岩上"。C 版参考图里这层土是明确可见的。
 */
const ISLAND_LAYERS = [
  { material: "grass" as MaterialId, rows: 1 },
  { material: "soil" as MaterialId, rows: 1 },
  { material: "sand" as MaterialId, rows: 2 },
  { material: "rock" as MaterialId, rows: Number.POSITIVE_INFINITY },
];

interface IslandProps {
  frame: VoxelFrame;
  side: "left" | "right";
  quality: "full" | "lite";
}

/**
 * 一座岛。
 *
 * 摆位规则来自 §4.1：主地形放在核心区左右边缘，不从两边夹住主标题。
 * 所以岛的**内侧边缘**贴着核心区边界往里收一点点，外侧允许被视口切掉——
 * 被切掉的是可损失的地形延伸，识别物（草顶、树）始终在核心区内。
 */
function Island({ frame, side, quality }: IslandProps) {
  const left = side === "left";
  /**
   * 竖屏降一档颗粒（8 → 6）。
   *
   * 竖屏可见宽度只有 360 上下，横屏那座 88 宽的岛在这里占掉四分之一画面，
   * 两座并排就把中央的海挤没了，也压到了 Hero 安全区。降一档等于整座岛按比例缩小，
   * 构图数据一份不用改——这正是 §7.2 选方案一（竖屏构图窗口）的收益。
   */
  const u: Grain = frame.portrait ? 6 : ISLAND_GRAIN;

  const cols = ISLAND_STEPS.reduce((sum, s) => sum + s.cols, 0);
  const width = cols * u;
  // 竖屏没有可牺牲的延续带，岛必须整个落进可见范围，所以贴着核心区往里收
  const inset = frame.portrait ? -u : 2 * u;
  const originX = left
    ? Math.round((frame.coreMinX - inset) / u) * u
    : Math.round((frame.coreMaxX + inset - width) / u) * u;

  // 岛脚（吃水线）落在海深 34% 处，和 VoxelWave 的中景切分点对齐：
  // 近处的大浪会盖住岛脚，远处的海在岛后面，岛才像是"泡在水里"而不是贴在水上
  const waterlineY = Math.round((frame.horizonY + (frame.bottomY - frame.horizonY) * 0.34) / u) * u;
  // 峰顶朝**外**（贴着画面边缘），向海的一侧一路退台入水。
  // 反过来会得到两座把主标题夹在中间的高地，正是 §4.1 明令禁止的构图
  const tops = useMemo(() => roughen(terraceTops(ISLAND_RISE, ISLAND_STEPS, left), 0.5, left ? 0 : 3.7), [left]);
  // tops 是从网格顶往下数的行号，所以网格原点必须抬到"峰顶"那一档，
  // 否则整座岛会沉到吃水线以下，画面上只剩几丛树冠浮在水面（第一版就是这样）
  const baseY = waterlineY - ISLAND_RISE * u;
  // 水线以下只多画 5 行：再深也会被近处的浪盖住，白画一片纯岩色正面，
  // 反而在竖屏（海面纵深大一倍）上撞到 §4.1 的「同色块不超过视口 12%」
  const rows = ISLAND_RISE + 5;

  /**
   * 树。摆在靠峰顶的几档退台上，整棵必须落在核心区内。
   *
   * 树用 4 号颗粒而不是跟着岛用 8：树是岛上的**细节**，颗粒得比地形细一档才有层级。
   * 一开始让树跟岛同档，一棵树的树冠比半座岛还宽，读起来像岛上摆了几盆盆栽。
   */
  const trees = useMemo(() => {
    const spots = left ? [1, 3, 5] : [cols - 2, cols - 4, cols - 6];
    const crowns = [CROWNS.round, CROWNS.cone, CROWNS.round];
    return spots.slice(0, quality === "full" ? 3 : 2).map((col, i) => ({
      key: `${side}-${col}`,
      x: originX + col * u + u / 2,
      y: baseY + tops[col] * u,
      trunk: 2 + (i % 2),
      crown: crowns[i % crowns.length],
    }));
  }, [left, cols, originX, u, baseY, tops, quality, side]);

  return (
    <g>
      {/* 浅滩：吃水线外圈一圈青绿。少了它，岛像是直接插在深水里的一块积木 */}
      <path
        d={`M${originX - u * 2} ${waterlineY}H${originX + width + u * 2}V${waterlineY + u * 3}H${originX - u * 2}Z`}
        style={{ fill: fillOf("waterShallow", "front") }}
        opacity={0.5}
      />
      <VoxelTerrain
        grain={u}
        originX={originX}
        originY={baseY}
        rows={rows}
        tops={tops}
        layers={ISLAND_LAYERS}
        seamScale={0.9}
      />
      {trees.map((t) => (
        <VoxelTree key={t.key} x={t.x} y={t.y} grain={4} trunk={t.trunk} crown={t.crown} lightBias={left ? 1 : -1} />
      ))}
    </g>
  );
}

export default function OceanSvg({ render, quality, animate, scrubbing = false }: SceneProps) {
  const { palette, light } = render;

  // 拖拽期把光照量化到 2~5 分钟档（§5.3）：依赖只在跳档时才变，
  // 于是全画布重上色的次数掉一个量级，而肉眼看不出颜色是分档跳的
  const q = useMemo(() => quantizeLight(light, palette.zenith, scrubbing), [light, palette.zenith, scrubbing]);
  const vars = useMemo(
    () => materialVars(USED, { color: q.color, intensity: q.intensity }, q.zenith),
    [q.color, q.intensity, q.zenith],
  );

  /**
   * 倒光强度。跟着光源走，是少数必须逐帧更新的东西，不进 useMemo 的静态树。
   *
   * 夜里不能照 intensity 直接算：月光的 intensity 只有 0.1 上下，乘完不到 0.05，
   * 屏幕上等于没有——而 §6 明确要求大海的夜间表现是「月光波道」。
   * 真实原因是人眼在暗处会适应，月光在黑水面上的**对比度**其实很高，
   * 所以月光占主导时改用一条独立的强度曲线。
   */
  const glintOpacity = !light.onScreen
    ? 0
    : light.moonWeight > 0.4
      ? (0.3 + 0.28 * light.lowFactor) * light.moonWeight
      : Math.min(0.8, light.intensity * (0.36 + 0.5 * light.lowFactor));

  return (
    <VoxelStage vars={vars} grains={GRAINS} quality={quality}>
      {(frame) => (
        <>
          <VoxelWave
            frame={frame}
            quality={quality}
            animate={animate}
            midground={
              <>
                <Island frame={frame} side="left" quality={quality} />
                <Island frame={frame} side="right" quality={quality} />
              </>
            }
          />

          {glintOpacity > 0.03 && (
            <Glint frame={frame} xPct={light.xPct} opacity={glintOpacity} animate={animate} quality={quality} />
          )}
        </>
      )}
    </VoxelStage>
  );
}

interface GlintProps {
  frame: VoxelFrame;
  /** 光源横向位置，视口百分比 */
  xPct: number;
  opacity: number;
  animate: boolean;
  quality: "full" | "lite";
}

/**
 * 太阳/月亮在水面上的倒光柱。
 *
 * 用一列宽度递增的方块而不是一条渐变：水面是由方块组成的，倒光落在上面自然也是
 * 一格一格碎开的。宽度往下张开，因为越近的水面能反射到光源的角度范围越大。
 */
function Glint({ frame, xPct, opacity, animate, quality }: GlintProps) {
  const bars = useMemo(() => {
    const seaTop = frame.horizonY;
    const depth = frame.bottomY - seaTop;
    const count = quality === "full" ? 9 : 5;
    return Array.from({ length: count }, (_, i) => {
      const t = (i + 0.6) / count;
      return {
        key: i,
        // 碎光片左右错开，正对着的一条直线读起来像贴了根荧光棒
        dx: Math.sin(i * 2.3) * (3 + 16 * t),
        y: seaTop + depth * t ** 1.7,
        w: 5 + 62 * t ** 1.6,
        h: 1.5 + 4 * t,
        o: 0.32 + 0.46 * (1 - Math.abs(t - 0.45) * 1.3),
      };
    });
  }, [frame, quality]);

  const cx = frame.minX + (frame.maxX - frame.minX) * (xPct / 100);

  return (
    <g
      className={animate ? "sky-vox-glint" : undefined}
      opacity={opacity}
      style={{ fill: fillOf("foam", "hl"), mixBlendMode: "screen" }}
    >
      {bars.map((b) => (
        <rect key={b.key} x={cx + b.dx - b.w / 2} y={b.y} width={b.w} height={b.h} opacity={b.o} />
      ))}
    </g>
  );
}
