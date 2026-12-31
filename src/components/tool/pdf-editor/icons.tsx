// 工具图标：24×24，线宽与圆角统一；彩色部件走 --ic-* 变量，让人一眼看出做出来是什么样。
import type { ReactNode } from "react";

const blue = "var(--pe-ic-blue)";
const green = "var(--pe-ic-green)";
const red = "var(--pe-ic-red)";
const amber = "var(--pe-ic-amber)";
const violet = "var(--pe-ic-violet)";
const cyan = "var(--pe-ic-cyan)";
const yellow = "var(--pe-ic-yellow)";
const soft = (c: string) => `color-mix(in srgb, ${c} 22%, transparent)`;

/** 高亮笔的笔身，下面那道色带各不相同 */
const marker = <path d="m14.5 4 4 4-7.5 7.5H7v-4L14.5 4ZM12.5 6l4 4" />;
const uShape = <path d="M7 4v6a5 5 0 0 0 10 0V4" />;
const cursor = <path d="M6 3.5 18.5 12l-5.6 1.2L10 18.5 6 3.5Z" fill={soft("currentColor")} />;
const miniCursor = <path d="m12.5 11.5 8 4.6-3.7.9-1.9 3.5-2.4-9Z" fill="var(--pe-surface)" />;
const bubble = (
  <path d="M4 5.5a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5v-9Z" />
);
const frame = (c: string) => <rect x="3" y="5" width="18" height="14" rx="2.5" stroke={c} fill={soft(c)} />;
const shield = "M12 3 5 6v5.5c0 4.3 3 7.7 7 9.5 4-1.8 7-5.2 7-9.5V6l-7-3Z";
const dot = (x: number, y: number, c: string) => (
  <rect x={x - 1.6} y={y - 1.6} width="3.2" height="3.2" rx="0.6" stroke={c} fill="var(--pe-surface)" />
);
const page = <path d="M13 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V8.5L13 3Z" />;

const paths = {
  select: cursor,
  hand: (
    <path
      d="M7 11.5V7a1.5 1.5 0 0 1 3 0v4m0-5.5a1.5 1.5 0 0 1 3 0V11m0-4.5a1.5 1.5 0 0 1 3 0V12m0-3a1.5 1.5 0 0 1 3 0v5c0 4-2.7 7-6.5 7-2.7 0-4.3-1.200-6-3.800L4.200 14c-.8-1.3 1-2.6 2.100-1.3L7 13.500"
      fill={soft("currentColor")}
    />
  ),
  edit: (
    <g stroke={blue}>
      <rect x="5" y="5" width="14" height="14" strokeDasharray="3 2" fill={soft(blue)} />
      {dot(5, 5, blue)}
      {dot(19, 5, blue)}
      {dot(5, 19, blue)}
      {dot(19, 19, blue)}
    </g>
  ),
  text: (
    <g stroke={blue}>
      {frame(blue)}
      <path d="M8.500 9h7M12 9v6.500" />
    </g>
  ),
  image: (
    <g stroke={green}>
      {frame(green)}
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4 17.500 5-4.500 4 3.500 3-2.500 4.500 4" />
    </g>
  ),
  "link-add": (
    <g stroke={cyan}>
      <path d="M10 15H7a3.500 3.500 0 0 1 0-7h3m4 0h3a3.500 3.500 0 0 1 3.400 2.700M8.500 11.500h6" />
      <path d="M18 14v6m-3-3h6" />
    </g>
  ),
  "link-edit": (
    <g stroke={cyan}>
      <rect x="4" y="5" width="16" height="14" rx="2" fill={soft(cyan)} />
      <path d="M10.500 15h-1a3 3 0 0 1 0-6h1m3 0h1a3 3 0 0 1 0 6h-1M9.500 12h5" />
      {dot(4, 5, cyan)}
      {dot(20, 19, cyan)}
    </g>
  ),
  crop: (
    <g stroke={amber}>
      <path d="M7 3v14h14" />
      <path d="M3 7h14v14" />
      <rect x="7" y="7" width="10" height="10" fill={soft(amber)} stroke="none" />
    </g>
  ),
  snapshot: (
    <g stroke={violet}>
      <path d="M4 8V5.500A1.500 1.500 0 0 1 5.500 4H8m8 0h2.500A1.500 1.500 0 0 1 20 5.500V8m0 8v2.500a1.500 1.500 0 0 1-1.500 1.500H16m-8 0H5.500A1.500 1.500 0 0 1 4 18.500V16" />
      <circle cx="12" cy="12" r="3.200" fill={soft(violet)} />
    </g>
  ),
  paperclip: (
    <path d="m19 11-7.300 7.300a4.500 4.500 0 0 1-6.400-6.400l8-8a3 3 0 0 1 4.300 4.300l-8 8a1.500 1.500 0 0 1-2.100-2.100L14.500 7" />
  ),
  highlight: (
    <>
      {marker}
      <path d="M4 20h16" stroke={yellow} strokeWidth="3.500" />
    </>
  ),
  underline: (
    <>
      {uShape}
      <path d="M5 20h14" stroke={green} strokeWidth="2.400" />
    </>
  ),
  squiggly: (
    <>
      {uShape}
      <path d="M4 20c1.300-2 2.700-2 4 0s2.700 2 4 0 2.700-2 4 0 2.700 2 4 0" stroke={red} />
    </>
  ),
  strikeout: (
    <>
      <path d="M16.500 7C15.800 5 14 4 12 4 9.500 4 7.500 5.500 7.500 7.700c0 5 9.500 3 9.500 8.300 0 2.500-2.200 4-5 4-2.500 0-4.500-1.300-5-3.500" />
      <path d="M3.500 12h17" stroke={red} strokeWidth="2.200" />
    </>
  ),
  "highlight-area": (
    <>
      <rect
        x="3.500"
        y="6"
        width="17"
        height="12"
        rx="1.500"
        fill={soft(yellow)}
        stroke={yellow}
        strokeDasharray="3 2"
      />
      <path d="M7 12h10" stroke={yellow} strokeWidth="3" />
    </>
  ),
  "highlight-free": (
    <>
      <path d="m15 3 4 4-7 7H8.500v-3.500L15 3Z" />
      <path d="M3 20c3-4 5 1.500 8.500-1s5.500 0 9.500-1" stroke={yellow} strokeWidth="3.200" />
    </>
  ),
  replace: (
    <>
      <path d="m4 12 4-8 4 8M5.300 9.500h5.400" />
      <path d="M3 9h10" stroke={red} strokeWidth="2" />
      <path d="m13 20 3.500-6 3.500 6" stroke={blue} strokeWidth="2" />
    </>
  ),
  caret: (
    <>
      <path d="M5 5h14M5 9h14" opacity=".55" />
      <path d="m7 20 5-8 5 8Z" stroke={blue} fill={soft(blue)} />
    </>
  ),
  proof: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2.500" fill={soft("currentColor")} />
      <path d="M7.500 9h9M7.500 13h4" />
      <path d="m12 15.500 2.500 2.500 5-5" stroke={green} strokeWidth="2.200" />
    </>
  ),
  note: (
    <>
      <path
        d="M4 5.500A1.500 1.500 0 0 1 5.500 4h13A1.500 1.500 0 0 1 20 5.500v9a1.500 1.500 0 0 1-1.500 1.500H10l-4.500 4v-4A1.500 1.500 0 0 1 4 14.500v-9Z"
        stroke={amber}
        fill={soft(yellow)}
      />
      <path d="M8 8.500h8M8 12h5" stroke={amber} />
    </>
  ),
  freetext: (
    <g stroke={red}>
      <rect x="3.500" y="5" width="17" height="14" rx="2" />
      <path d="M8.500 9.500h7M12 9.500V15" stroke="currentColor" />
    </g>
  ),
  callout: (
    <g stroke={red}>
      <rect x="7" y="3.500" width="14" height="11" rx="2" />
      <path d="M7 10 3 20m0 0 .2-4.200M3 20l3.700-2" />
      <path d="M11 7h6M14 7v4.500" stroke="currentColor" />
    </g>
  ),
  pick: (
    <>
      <path d="M3.500 4.500h13v9h-7l-3 2.800v-2.800h-3v-9Z" stroke={amber} fill={soft(amber)} />
      {miniCursor}
    </>
  ),
  square: <rect x="3.500" y="6" width="17" height="12" rx="1" stroke={red} />,
  circle: <ellipse cx="12" cy="12" rx="9" ry="6.500" stroke={red} />,
  line: <path d="M5 19 19 5" stroke={red} />,
  arrow: <path d="M5 19 19 5m-8 0h8v8" stroke={red} />,
  polygon: <path d="m12 3.500 9 6.500-3.500 10.500h-11L3 10l9-6.500Z" stroke={red} />,
  polyline: <path d="m3 18 6-11 4.500 8L21 6" stroke={red} />,
  cloud: (
    <path d="M7 18.500a4 4 0 0 1-.8-7.900A5.500 5.500 0 0 1 17 9.200a4.700 4.700 0 0 1-.5 9.300H7Z" stroke={red} />
  ),
  ink: (
    <>
      <path d="m15.500 3.500 4 4L9 18l-5 1 1-5L15.500 3.500ZM13.500 5.500l4 4" />
      <path d="M11 21h10" stroke={red} strokeWidth="2.400" />
    </>
  ),
  eraser: (
    <>
      <path
        d="m9 19-5-5a1.500 1.500 0 0 1 0-2l8.500-8.500a1.500 1.500 0 0 1 2 0l5.500 5.500a1.500 1.500 0 0 1 0 2L12 19H9Z"
        stroke={red}
      />
      <path d="m8.500 7.500 8 8" stroke={red} />
      <path d="M9 19h11" />
    </>
  ),
  stamp: (
    <>
      <path d="M9 4.500a3 3 0 0 1 6 0c0 2-1.500 2.500-1.500 5V12h-3V9.500c0-2.500-1.500-3-1.500-5Z" />
      <path d="M5 16.500c0-2.500 1.500-4.500 4-4.500h6c2.500 0 4 2 4 4.500H5Z" />
      <path d="M5 20.500h14" stroke={green} strokeWidth="2.400" />
    </>
  ),
  distance: (
    <g stroke={amber}>
      <path d="M3 7v10M21 7v10M3 12h18" />
      <path d="m7 9-4 3 4 3m10-6 4 3-4 3" />
    </g>
  ),
  perimeter: (
    <g stroke={amber}>
      <path d="M5 5h14v14H5V5Z" strokeDasharray="3.500 2.500" />
      {dot(5, 5, amber)}
      {dot(19, 5, amber)}
      {dot(19, 19, amber)}
      {dot(5, 19, amber)}
    </g>
  ),
  area: (
    <g stroke={amber}>
      <rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3.500 2.500" fill={soft(amber)} />
      <path d="m8 16 8-8M12 17l5-5M7 12l5-5" opacity=".7" />
    </g>
  ),
  signature: (
    <>
      <path d="m14 4 6 6-7 3.500-3.500-3.500L14 4Zm-4.500 6-3 6.500 6.500-3" stroke={cyan} fill={soft(cyan)} />
      <path d="M3 20.500c2-3 3.500 1.500 6 0s2.500-2 4 0 3.500-1 8 0" stroke={red} />
    </>
  ),
  certificate: (
    <g stroke={amber}>
      <circle cx="12" cy="9" r="5.500" fill={soft(amber)} />
      <path d="m9.500 9 1.800 1.800L15 7.500" />
      <path d="m8.500 14-2 7 5.500-3 5.500 3-2-7" />
    </g>
  ),
  "sign-slot": (
    <>
      <rect x="3.500" y="5.500" width="17" height="13" rx="2" strokeDasharray="3.500 2.500" />
      <path d="M7 14c1.500-4 3-4 3-1s1.500 2.500 3 0 2-1 4 0" />
    </>
  ),
  redact: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" fill={soft("currentColor")} />
      <path d="M7.500 12h9" stroke={red} strokeWidth="3" />
    </>
  ),
  "redact-search": (
    <>
      <circle cx="10.500" cy="10.500" r="6.500" stroke={red} fill={soft(red)} />
      <path d="m15.500 15.500 5 5M7.500 10.500h6" stroke={red} strokeWidth="2.200" />
    </>
  ),
  "meta-clean": (
    <g stroke={green}>
      <path d={shield} fill={soft(green)} />
      <path d="m8.500 12 2.500 2.500 4.500-5" />
    </g>
  ),
  lock: (
    <g stroke={amber}>
      <rect x="5" y="10.500" width="14" height="10" rx="2" fill={soft(amber)} />
      <path d="M8 10.500V8a4 4 0 0 1 8 0v2.500M12 14.500v2" />
    </g>
  ),
  "blank-page": (
    <g stroke={green}>
      {page}
      <path d="M13 3v5.500h5.500" />
      <path d="M12 11.500v6m-3-3h6" />
    </g>
  ),
  merge: (
    <g stroke={blue}>
      <rect x="3" y="3" width="11" height="13" rx="1.500" />
      <rect x="10" y="8" width="11" height="13" rx="1.500" fill={soft(blue)} />
    </g>
  ),
  watermark: (
    <g stroke={violet}>
      <rect x="4" y="4" width="16" height="16" rx="2.500" fill={soft(violet)} />
      <path d="m8 16 8-8" strokeWidth="2.200" />
    </g>
  ),
  background: (
    <g stroke={amber}>
      <rect x="4.500" y="3.500" width="15" height="17" rx="2" fill={soft(amber)} />
      <path d="M8 8.500h8M8 12h8M8 15.500h5" />
    </g>
  ),
  "header-footer": (
    <g stroke={blue}>
      <rect x="4.500" y="3.500" width="15" height="17" rx="2" />
      <path d="M4.500 8h15M4.500 16h15" />
      <rect x="7" y="5" width="10" height="1.500" fill={blue} stroke="none" />
      <rect x="7" y="17.500" width="10" height="1.500" fill={blue} stroke="none" />
    </g>
  ),
  bates: (
    <g stroke={blue}>
      <rect x="4" y="4" width="16" height="16" rx="2.500" fill={soft(blue)} />
      <path d="M10 9.500 12.500 8v8m-2.500 0h5" />
    </g>
  ),
  flatten: (
    <g stroke={amber}>
      <path d="m12 3 9 4.500-9 4.500-9-4.500L12 3Z" fill={soft(amber)} />
      <path d="m3 12 9 4.500 9-4.500M3 16.500 12 21l9-4.500" />
    </g>
  ),
  compress: (
    <g stroke={green}>
      <rect x="4" y="4" width="16" height="16" rx="2.500" fill={soft(green)} />
      <path d="m8 7 4 4 4-4M8 17l4-4 4 4" />
    </g>
  ),
  preview: (
    <>
      <path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12Z" />
      <circle cx="12" cy="12" r="3" fill={soft("currentColor")} />
    </>
  ),
  "field-text": (
    <g stroke={blue}>
      {frame(blue)}
      <path d="M7.500 9v6m0-3h5" />
    </g>
  ),
  "field-date": (
    <g stroke={blue}>
      <rect x="4" y="5" width="16" height="15" rx="2.500" />
      <path d="M4 10h16M8.500 3v4m7-4v4" />
      <rect x="7.500" y="13" width="3" height="3" fill={blue} stroke="none" />
    </g>
  ),
  "field-barcode": (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M6.500 8.500v7M9 8.500v7M12.500 8.500v7M15 8.500v7M17.500 8.500v7" />
    </>
  ),
  "field-checkbox": (
    <g stroke={green}>
      <rect x="4" y="4" width="16" height="16" rx="3" fill={soft(green)} />
      <path d="m8 12.200 2.800 2.800L16.500 9" strokeWidth="2.200" />
    </g>
  ),
  "field-radio": (
    <g stroke={green}>
      <circle cx="12" cy="12" r="8.500" fill={soft(green)} />
      <circle cx="12" cy="12" r="3.500" fill={green} stroke="none" />
    </g>
  ),
  "field-choice": (
    <g stroke={violet}>
      {frame(violet)}
      <path d="m9 10.500 3 3 3-3" />
    </g>
  ),
  "field-list": (
    <g stroke={violet}>
      <rect x="4.500" y="3.500" width="15" height="17" rx="2" fill={soft(violet)} />
      <path d="M8 8h8M8 12h8M8 16h8" />
    </g>
  ),
  "field-photo": (
    <g stroke={green}>
      <rect x="4" y="4" width="16" height="16" rx="2.500" fill={soft(green)} />
      <circle cx="12" cy="10" r="3" />
      <path d="M7 20c.6-3.5 2.500-5 5-5s4.400 1.500 5 5" />
    </g>
  ),
  "field-signature": (
    <g stroke={amber}>
      {frame(amber)}
      <path d="M7 14c1.500-4 3-4 3-1s1.500 2.500 3 0 2-1 4 0" />
    </g>
  ),

  // ---- 标签页与界面 ----
  "tab-home": (
    <path d="m12 3.500 2.600 5.500 6 .7-4.400 4.100 1.200 5.900-5.400-3-5.400 3 1.200-5.900-4.400-4.100 6-.7L12 3.500Z" />
  ),
  "tab-edit": (
    <>
      <rect x="3.500" y="4.500" width="17" height="15" rx="2.500" />
      <path d="M7 9h5M7 12h5M7 15h3.500M16.500 8v8m-1.500-8h3m-3 8h3" />
    </>
  ),
  "tab-comment": (
    <>
      {bubble}
      <path d="M8 8.500h8M8 12h5" />
    </>
  ),
  "tab-draw": <path d="m15.500 3.500 5 5L9 20l-6 1 1-6L15.500 3.500ZM13 6l5 5" />,
  "tab-pages": (
    <>
      <rect x="4" y="4" width="6.500" height="6.500" rx="1.500" />
      <rect x="13.500" y="4" width="6.500" height="6.500" rx="1.500" />
      <rect x="4" y="13.500" width="6.500" height="6.500" rx="1.500" />
      <rect x="13.500" y="13.500" width="6.500" height="6.500" rx="1.500" />
    </>
  ),
  "tab-forms": (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="m8 12 3 3 5.500-6" />
    </>
  ),
  "tab-protect": (
    <>
      <path d={shield} />
      <path d="m9 12 2 2 4-4.500" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="glyph"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
