"use client";

// 沙漠主体改用透明写实资源；黄金时刻染色与正午热浪仍由实时日角驱动。

import RasterLandscape from "./RasterLandscape";
import type { SceneProps } from "./_shared";
import { withAlpha } from "./_shared";

export default function Desert({ render, quality, animate }: SceneProps) {
  const { light, palette } = render;
  const heat = Math.max(0, light.highFactor - 0.4) / 0.6;

  return (
    <>
      <RasterLandscape render={render} src="/sky-scenes/desert.webp" exposure={1} warmGlow={0.62} />

      {quality === "full" && heat > 0.05 && (
        <div
          aria-hidden
          className={
            animate ? "sky-heat pointer-events-none absolute inset-x-0" : "pointer-events-none absolute inset-x-0"
          }
          style={{
            top: "56%",
            height: "7%",
            opacity: heat * 0.42,
            background: `linear-gradient(to bottom, transparent, ${withAlpha(palette.horizon, 0.72)} 52%, transparent)`,
            filter: "blur(4px)",
          }}
        />
      )}
    </>
  );
}
