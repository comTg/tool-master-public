"use client";

// 雪山主体改用透明写实资源；日照金山仍由实时太阳高度与方位驱动。

import RasterLandscape from "./RasterLandscape";
import type { SceneProps } from "./_shared";

export default function SnowMountain({ render }: SceneProps) {
  return <RasterLandscape render={render} src="/sky-scenes/snow-mountain.webp" exposure={1.04} warmGlow={0.68} />;
}
