"use client";

// 草原主体改用透明写实资源；近景草浪与夜间萤火虫保留轻量动态。

import { mulberry32 } from "@/lib/prng";
import RasterLandscape from "./RasterLandscape";
import type { SceneProps } from "./_shared";

const GRASSLAND_SRC = "/sky-scenes/grassland.webp";

const FIREFLIES = (() => {
  const random = mulberry32(0x9a5504);
  return Array.from({ length: 22 }, (_, index) => ({
    id: `fly-${index}`,
    left: random() * 100,
    top: 66 + random() * 29,
    size: 2 + random() * 3,
    duration: 4 + random() * 6,
    delay: -random() * 10,
  }));
})();

export default function Grassland({ render, quality, animate }: SceneProps) {
  const night = render.palette.stars;

  return (
    <>
      <RasterLandscape
        render={render}
        src={GRASSLAND_SRC}
        exposure={0.94}
        warmGlow={0.48}
        mobilePosition="62% bottom"
      />

      {quality === "full" && animate && (
        <div
          aria-hidden
          className="sky-grass-photo-breeze pointer-events-none absolute inset-0 mix-blend-soft-light"
          style={{
            backgroundImage: `url("${GRASSLAND_SRC}")`,
            backgroundPosition: "center bottom",
            backgroundRepeat: "no-repeat",
            backgroundSize: "cover",
            opacity: 0.16,
            WebkitMaskImage: "linear-gradient(to bottom, transparent 70%, #000 90%)",
            maskImage: "linear-gradient(to bottom, transparent 70%, #000 90%)",
          }}
        />
      )}

      {quality === "full" && animate && night > 0.3 && (
        <div aria-hidden className="pointer-events-none absolute inset-0" style={{ opacity: night }}>
          {FIREFLIES.map((firefly) => (
            <span
              key={firefly.id}
              className="sky-firefly absolute rounded-full"
              style={{
                left: `${firefly.left}%`,
                top: `${firefly.top}%`,
                width: `${firefly.size}px`,
                height: `${firefly.size}px`,
                background: "#e8ff9a",
                boxShadow: "0 0 7px 2px rgba(200,255,120,0.75)",
                animationDuration: `${firefly.duration}s`,
                animationDelay: `${firefly.delay}s`,
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}
