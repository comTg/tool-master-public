"use client";

// 冰川主体改用透明写实资源；夜间极光仍随星空可见度渐入，并保持低频缓动。

import RasterLandscape from "./RasterLandscape";
import type { SceneProps } from "./_shared";

export default function Glacier({ render, quality, animate }: SceneProps) {
  const auroraOpacity = render.palette.stars * 0.38;

  return (
    <>
      {quality === "full" && auroraOpacity > 0.02 && (
        <div
          aria-hidden
          className={
            animate
              ? "sky-aurora pointer-events-none absolute inset-x-0 top-0 blur-[10px]"
              : "pointer-events-none absolute inset-x-0 top-0 blur-[10px]"
          }
          style={{
            height: "70%",
            opacity: auroraOpacity,
            background:
              "linear-gradient(104deg, transparent 7%, rgba(112,255,196,.54) 21%, transparent 34%, rgba(81,210,191,.42) 49%, rgba(120,147,255,.2) 60%, transparent 72%, rgba(98,242,190,.36) 84%, transparent 96%)",
            maskImage: "linear-gradient(to bottom, rgba(0,0,0,.8), transparent 88%)",
            mixBlendMode: "screen",
            animationDuration: animate ? "38s" : undefined,
          }}
        />
      )}

      <RasterLandscape
        render={render}
        src="/sky-scenes/glacier.webp"
        exposure={1.02}
        warmGlow={0.38}
        mobilePosition="27% bottom"
      />
    </>
  );
}
