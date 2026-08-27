"use client";

// 分层地形带：WebGL 不可用时的**通用回落渲染器**（方案 §5.4）。
//
// 为什么是一个通用渲染器而不是八份手写 SVG：
//
// 大海的回落（OceanSvg）是阶段 2 的完整实现，那时 SVG 还是主路径，值得逐场景雕。
// 2026-08-25 渲染路线改走 WebGL 之后，SVG 只服务"拿不到 WebGL 上下文"的浏览器，
// 再为剩下七个场景各写一份带专属动效的实现，是把大半的工时投给几乎没人看到的路径。
// 但也不能干脆不给回落：§5.4 明确要求「关掉 WebGL 后仍能正常出图」，
// 而且 §12 那条「八个场景风格漂移」的应对写的是「所有场景只能通过公共体素和材质
// token 渲染」——两条加起来，答案就是**一个吃场景配置的渲染器**。
//
// 抽象取的是七个场景的公约数：**地平线以下若干条前后排列的地形带**，
// 每条带有自己的颗粒、基准高度、轮廓函数与材质分层，可选摆几棵树。
// 雪山是两座主峰 + 前景雪原、沙漠是岩台 + 沙丘、城市是三层天际线、
// 云海是几层云顶——都落在这个形状里。真正需要额外结构的东西（窗灯、极光）
// 由场景自己传 `overlay` 补一层，不往这个抽象里塞。
//
// 与主路径的分工：这里**不做**动效。地形带是静态的，
// 动效是 WebGL 路径的能力（§8 的逐帧实例重写），回落只保证"正确的静态画面"，
// 这也正是 §8 对 reduced-motion 的要求，两者刚好共用一套代码。

import type { SkyRender } from "@/lib/sky-scene";
import { useMemo } from "react";
import type { ReactNode } from "react";
import VoxelStage, { type VoxelFrame } from "./VoxelStage";
import VoxelTerrain, { type TerrainLayer } from "./VoxelTerrain";
import VoxelTree, { type CrownShape } from "./VoxelTree";
import { fillOf, materialVars, quantizeLight } from "./materials";
import type { Grain, MaterialId } from "./types";

/** 横屏基准画布高。BandSpec.rise 的格数以它为准，见那条注释 */
const BASE_HEIGHT = 360;

/** 一条带上的树。位置按列号给，高度自动落在该列的地形顶面 */
export interface BandTrees {
  grain: Grain;
  /** 相对本带网格的列号。超出范围的会被丢掉 */
  cols: readonly number[];
  crown: CrownShape;
  trunk?: number;
  leaf?: MaterialId;
  leafDeep?: MaterialId;
}

export interface BandSpec {
  key: string;
  grain: Grain;
  /** 竖屏降一档颗粒。§7.2 要求竖屏比横屏细一档，否则识别物会撑满窄画面 */
  portraitGrain?: Grain;
  /**
   * 基准线：0 = 地平线，1 = 画面底边。
   *
   * 用比例而不是绝对坐标，是因为可见高度随宽高比变（§7.1 的动态取景）：
   * 写死 y 值的话超宽屏上前景带会跑到画面外，而 4:3 窗口上又会压到 Hero 安全区。
   */
  baseline: number;
  /**
   * 每列相对基准线抬起多少格，**按 360 高的横屏基准画布计**。
   *
   * 实际抬升会乘 `画布高 / 360`，于是「抬起多少格」换算到屏幕上恒等于
   * `rise × grain / 360` 的画面高占比，与视口宽高比、竖横屏全都无关。
   * 不做这一步归一的话，竖屏画布高 780、同样的格数只占 360 基准下的 46%，
   * 整套构图会塌成一条平线（第一版就是这样）。
   */
  rise: (col: number, cols: number) => number;
  /**
   * 材质分层。给函数时第二个参数是该列的抬升格数——
   * 雪线、岩层这类"高处一种色、低处另一种色"的规则要靠它，
   * 只按列号分会得到一条竖直的分界，读成两块贴在一起的色卡。
   */
  layers: readonly TerrainLayer[] | ((col: number, rise: number) => readonly TerrainLayer[]);
  /** 正面网格的浓淡倍率。远景调低，避免密格线在小尺寸下糊成噪点 */
  seamScale?: number;
  trees?: BandTrees;
  /** `lite` 档是否保留。装饰性的带给 false，识别物给 true（§7.2） */
  lite?: boolean;
}

export interface BandsScene {
  /** 本场景用到的材质。只解算这些，全表每帧算一遍纯属浪费 */
  materials: readonly MaterialId[];
  grains: readonly Grain[];
  /**
   * 地平线以下整片铺底。
   *
   * 它不是装饰：地形带之间难免有缝（前一条带的谷比后一条带的脊还低），
   * 没有底色就会透出天空，读成"地上开了个洞"。
   */
  floor?: MaterialId;
  /** 由远及近。后面的带画在前面，绘制顺序即遮挡顺序 */
  bands: readonly BandSpec[];
}

interface VoxelBandsProps {
  scene: BandsScene;
  render: SkyRender;
  quality: "full" | "lite";
  scrubbing?: boolean;
  /** 场景专属的附加层（极光、窗灯、雾），拿到取景信息自己画 */
  overlay?: (frame: VoxelFrame) => ReactNode;
  className?: string;
}

interface BandProps {
  band: BandSpec;
  frame: VoxelFrame;
}

function Band({ band, frame }: BandProps) {
  const u: Grain = frame.portrait ? (band.portraitGrain ?? band.grain) : band.grain;

  const geometry = useMemo(() => {
    const baselineY = Math.round((frame.horizonY + band.baseline * (frame.bottomY - frame.horizonY)) / u) * u;
    // 左右各多铺两格：宽高比变化时取景窗口会横向伸缩，不留余量边缘会露出一条缝
    const originX = Math.floor(frame.minX / u) * u - 2 * u;
    const cols = Math.ceil((frame.maxX - originX) / u) + 3;

    // 归一到 360 高的横屏基准画布，见 BandSpec.rise
    const scale = frame.height / BASE_HEIGHT;
    const rises: number[] = [];
    for (let col = 0; col < cols; col++) rises.push(Math.round(band.rise(col, cols) * scale));
    const maxRise = Math.max(...rises);

    // 网格原点抬到最高那一档：忘了这一步整条带会沉到基准线以下，
    // 画面上只剩几个峰顶浮着——阶段 2 在岛屿上翻过一次这个车
    const originY = baselineY - maxRise * u;
    const tops = rises.map((rise) => maxRise - rise);
    // 一直画到画面底边。少一行，底部就会露出兜底渐变
    const rows = Math.ceil((frame.bottomY - originY) / u) + 1;

    return { originX, originY, cols, tops, rows, rises };
  }, [band, frame, u]);

  // 包一层而不是直接把 band.layers 传下去：VoxelTerrain 把 layers 放进了 useMemo 的
  // 依赖数组，每次渲染新建一个箭头函数会让整个体素场每帧重新编译一遍
  const layers = useMemo(() => {
    const spec = band.layers;
    if (typeof spec !== "function") return spec;
    return (col: number) => spec(col, geometry.rises[col] ?? 0);
  }, [band.layers, geometry.rises]);

  const trees = useMemo(() => {
    const spec = band.trees;
    if (!spec) return [];
    return spec.cols
      .filter((col) => col >= 0 && col < geometry.cols)
      .map((col) => ({
        key: `${band.key}-${col}`,
        x: geometry.originX + col * u + u / 2,
        y: geometry.originY + geometry.tops[col] * u,
      }));
  }, [band.trees, band.key, geometry, u]);

  return (
    <g>
      <VoxelTerrain
        grain={u}
        originX={geometry.originX}
        originY={geometry.originY}
        rows={geometry.rows}
        tops={geometry.tops}
        layers={layers}
        seamScale={band.seamScale}
      />
      {band.trees &&
        trees.map((t) => (
          <VoxelTree
            key={t.key}
            x={t.x}
            y={t.y}
            grain={band.trees?.grain ?? 4}
            trunk={band.trees?.trunk ?? 2}
            crown={band.trees?.crown ?? [1, 2, 2, 1]}
            leaf={band.trees?.leaf}
            leafDeep={band.trees?.leafDeep}
            // 受光侧按列在画面里的位置分：左半边的树亮面朝右，右半边反过来，
            // 于是整排树的明暗跟着中央光源走，而不是全体统一朝一边
            lightBias={t.x < frame.centerX ? 1 : -1}
          />
        ))}
    </g>
  );
}

export default function VoxelBands({ scene, render, quality, scrubbing = false, overlay, className }: VoxelBandsProps) {
  const { palette, light } = render;

  // 拖拽期把光照量化到 2~5 分钟档（§5.3）：依赖只在跳档时才变，
  // 于是全画布重上色的次数掉一个量级，而肉眼看不出颜色是分档跳的
  const q = useMemo(() => quantizeLight(light, palette.zenith, scrubbing), [light, palette.zenith, scrubbing]);
  const vars = useMemo(
    () => materialVars(scene.materials, { color: q.color, intensity: q.intensity }, q.zenith),
    [scene.materials, q.color, q.intensity, q.zenith],
  );

  const bands = quality === "full" ? scene.bands : scene.bands.filter((b) => b.lite !== false);

  return (
    <VoxelStage vars={vars} grains={scene.grains} quality={quality} className={className}>
      {(frame) => (
        <>
          {scene.floor && (
            <rect
              x={frame.minX}
              y={frame.horizonY}
              width={frame.maxX - frame.minX}
              height={frame.bottomY - frame.horizonY}
              style={{ fill: fillOf(scene.floor, "front") }}
            />
          )}
          {bands.map((band) => (
            <Band key={band.key} band={band} frame={frame} />
          ))}
          {overlay?.(frame)}
        </>
      )}
    </VoxelStage>
  );
}
