"use client";

// 体素场的主渲染路径：贪心合并 + 接缝/环境遮蔽覆盖层（方案 §5.2）。
//
// 这是"为什么高密度场景还能守住 1200 节点"的答案。一片 160 × 22 的海床有三千多个格子，
// 逐块画三个面就是上万个节点；合并之后，每种材质每个朝向只剩**一条** path，
// d 字符串长归长，那不是 DOM。体素颗粒感由 pattern 网格与两条接缝线补回来，
// pattern 的重复同样不增加节点。

import type { CSSProperties } from "react";
import { useMemo } from "react";
import { seamPatternId } from "./VoxelStage";
import { MATERIALS, fillOf } from "./materials";
import { compileField, depthOf } from "./projection";
import type { MaterialId, VoxelField } from "./types";

/**
 * 顶面/侧面接缝线的暗度。材质各自的 occlusion 只用在正面网格上。
 *
 * 压到 0.11 是有理由的：一片海面每行有上百条列边界线，
 * 照 §4.3 上限 0.16 画出来会变成一层斜向交叉的织物纹，把水面盖成布。
 * 格子看得出来就够了，不需要看得清。
 */
const EDGE_SEAM_OPACITY = 0.11;

interface VoxelClusterProps {
  field: VoxelField;
  /** 深度向量长度，缺省取颗粒的一半。必须 ≤ 颗粒，否则三趟绘制顺序不再成立 */
  depth?: number;
  /** 正面网格的浓淡倍率。远景可以调低，避免密集格线在小尺寸下糊成一片噪点 */
  seamScale?: number;
  className?: string;
  style?: CSSProperties;
}

/**
 * 正面接缝的不透明度。取该场里出现过的材质 occlusion 的中位数——
 * 一片正面往往横跨好几种材质，为每种材质单独铺一层 pattern 只是徒增节点。
 */
function frontSeamOpacity(materials: Set<MaterialId>): number {
  const values = [...materials].map((id) => MATERIALS[id].occlusion).sort((a, b) => a - b);
  return values.length ? values[values.length >> 1] : 0.12;
}

export default function VoxelCluster({ field, depth, seamScale = 1, className, style }: VoxelClusterProps) {
  const compiled = useMemo(() => {
    if (process.env.NODE_ENV !== "production") {
      // 接缝 pattern 从用户空间原点 (0,0) 起铺，原点不对齐颗粒的话，
      // 格线会和面片错开半格，远看就是一层脏网
      if (field.originX % field.grain !== 0 || field.originY % field.grain !== 0) {
        console.warn(
          `[VoxelCluster] 体素场原点 (${field.originX}, ${field.originY}) 不是颗粒 ${field.grain} 的整数倍，接缝会错位`,
        );
      }
    }
    return compileField(field, depth ?? depthOf(field.grain));
  }, [field, depth]);

  const seamOpacity = useMemo(() => {
    const used = new Set<MaterialId>();
    for (const f of compiled.faces) used.add(f.material);
    return frontSeamOpacity(used) * seamScale;
  }, [compiled, seamScale]);

  const frontD = useMemo(
    () =>
      compiled.faces
        .filter((f) => f.face === "front")
        .map((f) => f.d)
        .join(""),
    [compiled],
  );

  const pattern = `url(#${seamPatternId(field.grain)})`;

  return (
    <g className={className} style={style}>
      {/* compileField 保证每个 (材质, 朝向) 组合只出现一次，所以这个 key 是稳定唯一的 */}
      {compiled.faces.map((f) => (
        <path key={`${f.material}-${f.face}`} d={f.d} style={{ fill: fillOf(f.material, f.face) }} />
      ))}

      {/* 侧面与顶面的接缝线穿插在各自那一趟之后就够了：它们只覆盖自己那些面，
          而后续趟次的正面本来就该把它们盖住，顺序自然是对的 */}
      {compiled.sideSeamD && (
        <path
          d={compiled.sideSeamD}
          fill="none"
          stroke="#000"
          strokeWidth={Math.max(0.35, field.grain * 0.05)}
          opacity={EDGE_SEAM_OPACITY}
          shapeRendering="geometricPrecision"
        />
      )}
      {compiled.topSeamD && (
        <path
          d={compiled.topSeamD}
          fill="none"
          stroke="#000"
          strokeWidth={Math.max(0.35, field.grain * 0.05)}
          opacity={EDGE_SEAM_OPACITY}
          shapeRendering="geometricPrecision"
        />
      )}

      {/* 正面网格：**所有材质的正面拼成一条**覆盖路径，pattern 负责把它切成格子。
          拼成一条而不是每种材质一条，是为了省节点：海面有二十几行、每行三四种材质，
          分开画就是上百个只干同一件事的 path。
          §4.3 要求接缝是 8% ~ 16% 的暗边而不是大面积黑影，所以只压不透明度、不加投影 */}
      {frontD && <path d={frontD} fill={pattern} opacity={seamOpacity} />}
    </g>
  );
}
