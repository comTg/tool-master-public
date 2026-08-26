"use client";

// 体素材质验证页（方案阶段 1 · VOX-01 的验收工具）。
//
// 验的是三件事，都是肉眼在完整场景里看不准的：
//   1. 每种材质在正午 / 黄昏 / 夜间，顶面、正面、侧面是否都还分得开（§4.3）；
//   2. 黄昏时雪、冰、水有没有被橙光染棕（duskTintLimit，§4.4）；
//   3. 夜间有没有塌成黑块（nightFloor，§5.3）。
//
// 只在开发构建可访问：这是工具不是页面，不该出现在生产站点里。
//
// 拖动滑块时观察 DevTools：变的应该只有根节点上那几十个 CSS 变量，
// 体素的 <path> 一个都不该重新生成——这是 §5.3 拖拽不掉帧的前提。

import VoxelCluster from "@/components/home/client/SkyScene/scenes/voxel/VoxelCluster";
import VoxelStage from "@/components/home/client/SkyScene/scenes/voxel/VoxelStage";
import { MATERIALS, materialVars } from "@/components/home/client/SkyScene/scenes/voxel/materials";
import type { Grain, MaterialId, VoxelField } from "@/components/home/client/SkyScene/scenes/voxel/types";
import { getMoonPhase, getMoonPosition, getSunPosition } from "@/lib/celestial";
import { computeSkyRender, formatClock } from "@/lib/sky-scene";
import { guessViewerLocation } from "@/lib/timezone-latitude";
import { notFound } from "next/navigation";
import { useMemo, useState } from "react";

/** 六种首批材质（§10 阶段 1）+ 岛屿实际用到的土与树木 */
const SWATCHES: readonly MaterialId[] = ["rock", "sand", "grass", "snow", "ice", "water", "foam", "soil", "leaf"];

const GRAIN: Grain = 8;
/** 每块样本的网格：一个带台阶的小土堆，三个面都能露出来 */
const SAMPLE_TOPS = [3, 2, 1, 1, 0, 0, 1, 2];

function sampleField(material: MaterialId, originX: number, originY: number): VoxelField {
  const rows = 6;
  const cols = SAMPLE_TOPS.length;
  const cells: (MaterialId | null)[][] = Array.from({ length: rows }, () => new Array(cols).fill(null));
  for (let col = 0; col < cols; col++) {
    for (let row = SAMPLE_TOPS[col]; row < rows; row++) cells[row][col] = material;
  }
  return { grain: GRAIN, originX, originY, cols, rows, cells };
}

/** 预览时刻。和 §10 阶段 0 规定的截图时刻一致 */
const PRESETS = ["05:30", "13:53", "18:17", "00:00"] as const;

export default function VoxelMaterialsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Playground />;
}

function Playground() {
  const [minutes, setMinutes] = useState(13 * 60 + 53);

  const { render, clock } = useMemo(() => {
    const at = new Date(2026, 7, 25, Math.floor(minutes / 60), minutes % 60, 0, 0);
    const location = guessViewerLocation(at);
    return {
      clock: formatClock(at),
      render: computeSkyRender({
        sun: getSunPosition(at, location),
        moon: getMoonPosition(at, location),
        moonPhase: getMoonPhase(at),
        latitude: location.latitude,
        localHour: at.getHours() + at.getMinutes() / 60,
      }),
    };
  }, [minutes]);

  const vars = useMemo(
    () => materialVars(SWATCHES, render.light, render.palette.zenith),
    [render.light, render.palette.zenith],
  );

  // 体素树只依赖静态配置，因此拖时间时这棵树整体复用，不会重建
  const fields = useMemo(
    () => SWATCHES.map((id, i) => ({ id, field: sampleField(id, 24 + (i % 5) * 96, 40 + Math.floor(i / 5) * 72) })),
    [],
  );

  return (
    <main className="min-h-dvh bg-neutral-900 p-4 text-neutral-100 sm:p-6">
      <div className="mx-auto w-full max-w-4xl space-y-4">
        <header className="space-y-1">
          <h1 className="font-semibold text-lg sm:text-2xl">体素材质验证 · VOX-01</h1>
          <p className="text-neutral-400 text-sm">拖时间看三面明暗、黄昏染色上限与夜间亮度下限。仅开发构建可访问。</p>
        </header>

        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 font-mono text-sm tabular-nums">{clock}</span>
          <input
            type="range"
            min={0}
            max={1439}
            step={1}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
            className="h-9 min-w-0 flex-1"
            aria-label="虚拟时刻"
          />
          {PRESETS.map((preset) => {
            const [h, m] = preset.split(":").map(Number);
            return (
              <button
                key={preset}
                type="button"
                onClick={() => setMinutes(h * 60 + m)}
                className="h-9 rounded-md border border-neutral-700 px-3 text-sm hover:bg-neutral-800"
              >
                {preset}
              </button>
            );
          })}
        </div>

        <div
          className="relative aspect-[5/2] w-full overflow-hidden rounded-lg"
          style={{ background: render.skyGradient }}
        >
          <VoxelStage vars={vars} grains={[GRAIN]} quality="full">
            {() => (
              <g transform="translate(0 0)">
                {fields.map(({ id, field }) => (
                  <VoxelCluster key={id} field={field} />
                ))}
              </g>
            )}
          </VoxelStage>
        </div>

        <ul className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          {SWATCHES.map((id) => (
            <li key={id} className="rounded-md border border-neutral-800 p-2">
              <div className="font-mono">{id}</div>
              <div className="text-neutral-400 text-xs">
                dusk≤{MATERIALS[id].duskTintLimit} · night≥{MATERIALS[id].nightFloor}
              </div>
              <div className="mt-1 flex gap-1">
                {(["top", "front", "side"] as const).map((face) => (
                  <span
                    key={face}
                    className="h-5 flex-1 rounded-sm"
                    style={{ background: `var(--vox-${id}-${face})`, ...vars }}
                    title={face}
                  />
                ))}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
