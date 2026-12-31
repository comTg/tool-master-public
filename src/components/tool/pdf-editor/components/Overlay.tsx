// 页面上的矢量覆盖层：悬停描边、选择框与手柄、绘制中的批注、框选、查找高亮。
import type { Mat, PageInfo, Point, RGB, Rect } from "@/lib/pdf-editor/protocol";
import { useEditor, useEditorState } from "../editor";
import { apply, corners, mul } from "../geom";
import { handleDown, measureLabel, stampRect } from "../interaction";
import { type Item, frameOf, isFixedSize, isMarkup, selectedItems, selectionFrame, widgetAnnot } from "../items";
import type { Draft } from "../model";

export const css = (c: RGB, a = 1) => `rgb(${c.map((v) => Math.round(v * 255)).join(" ")} / ${a})`;

const poly = (m: Mat) =>
  corners(m)
    .map((p) => p.join(","))
    .join(" ");
const path = (s: Point[]) => (s.length === 1 ? `M${s[0]}l0.01 0` : "M" + s.map((p) => p.join(" ")).join("L"));

const center = (pts: Point[]): Point => [
  pts.reduce((a, p) => a + p[0], 0) / pts.length,
  pts.reduce((a, p) => a + p[1], 0) / pts.length,
];

/** 沿多边形边线铺一圈向外鼓的弧 */
function cloudPath(points: Point[]): string {
  if (points.length < 3) return path(points);
  const area = points.reduce((sum, [x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    return sum + x * v - u * y;
  }, 0);
  const sweep = area > 0 ? 1 : 0;
  let d = `M${points[0]}`;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 14));
    const r = (Math.hypot(b[0] - a[0], b[1] - a[1]) / n) * 0.55;
    for (let k = 1; k <= n; k++)
      d += `A${r} ${r} 0 0 ${sweep} ${a[0] + ((b[0] - a[0]) * k) / n} ${a[1] + ((b[1] - a[1]) * k) / n}`;
  });
  return d;
}

export function DraftShape({ draft }: { draft: Draft }) {
  const { type, style, rect, rects, strokes, label } = draft;
  const color = css(style.color);
  const stroke = {
    stroke: color,
    strokeWidth: style.width,
    fill: "none",
    opacity: style.opacity,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  const fill = style.fill ? css(style.fill, 0.45) : "none";
  if (rects) {
    return (
      <g>
        {rects.map((r, i) => {
          if (type === "highlight")
            return (
              <rect
                key={i}
                x={r.x}
                y={r.y}
                width={r.w}
                height={r.h}
                fill={color}
                style={{ mixBlendMode: "multiply" }}
                opacity={style.opacity * 0.6}
              />
            );
          if (type === "redact")
            return <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} className="draft-redact" />;
          const y = r.y + r.h * (type === "strikeout" ? 0.55 : 0.92);
          return (
            <line
              key={i}
              x1={r.x}
              x2={r.x + r.w}
              y1={y}
              y2={y}
              stroke={color}
              strokeWidth={1}
              strokeDasharray={type === "squiggly" ? "2 1.5" : undefined}
            />
          );
        })}
      </g>
    );
  }
  if (rect) {
    return type === "circle" ? (
      <ellipse
        cx={rect.x + rect.w / 2}
        cy={rect.y + rect.h / 2}
        rx={rect.w / 2}
        ry={rect.h / 2}
        {...stroke}
        fill={fill}
      />
    ) : (
      <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} {...stroke} fill={fill} />
    );
  }
  if (!strokes?.[0]?.length) return null;
  const first = strokes[0];
  let head: string | null = null;
  if (type === "arrow" && first.length === 2) {
    const [a, b] = first;
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const len = 4 + style.width * 3;
    const at = (d: number) => `${b[0] - len * Math.cos(angle + d)},${b[1] - len * Math.sin(angle + d)}`;
    head = `${b[0]},${b[1]} ${at(0.45)} ${at(-0.45)}`;
  }
  const closed = (type === "polygon" || type === "area") && first.length > 2;
  // 荧光笔的粗细以 pt 计，不能跟着覆盖层的 non-scaling-stroke
  const thick = type === "highlight" || style.opacity < 0.5;
  const mid = center(first);
  return (
    <g opacity={thick ? 1 : style.opacity} style={type === "highlight" ? { mixBlendMode: "multiply" } : undefined}>
      {type === "cloud" ? (
        <path d={cloudPath(first)} {...stroke} fill={fill} />
      ) : (
        strokes.map((s, i) => (
          <path
            key={i}
            d={path(s) + (closed ? "Z" : "")}
            {...stroke}
            fill={closed ? fill : "none"}
            opacity={thick ? style.opacity * (type === "highlight" ? 0.7 : 1) : 1}
            style={thick ? { vectorEffect: "none" } : undefined}
          />
        ))
      )}
      {type === "distance" &&
        first.map(([x, y], i) => {
          const [a, b] = [first[0], first[first.length - 1]];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          const n: Point = [(-(b[1] - a[1]) / len) * 5, ((b[0] - a[0]) / len) * 5];
          return <line key={i} x1={x - n[0]} y1={y - n[1]} x2={x + n[0]} y2={y + n[1]} {...stroke} />;
        })}
      {head && <polygon points={head} fill={color} />}
      {label && (
        <text x={mid[0]} y={mid[1] - 4} className="measure-label" fill={color}>
          {label}
        </text>
      )}
    </g>
  );
}

const HANDLES: [number, number][] = [
  [0, 0],
  [0.5, 0],
  [1, 0],
  [1, 0.5],
  [1, 1],
  [0.5, 1],
  [0, 1],
  [0, 0.5],
];
const CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];

export function Overlay({
  page,
  hover,
  draft,
  marquee,
  pointer,
}: { page: PageInfo; hover: Item | null; draft: Draft | null; marquee: Rect | null; pointer: Point | null }) {
  const editor = useEditor();
  const zoom = useEditorState((s) => s.zoom);
  const sel = useEditorState((s) => (s.sel?.key === page.key ? s.sel : null));
  const drag = useEditorState((s) => (s.drag?.key === page.key ? s.drag : null));
  const content = useEditorState((s) => s.contents[page.key]);
  const version = useEditorState((s) => s.doc?.version);
  const tool = useEditorState((s) => s.tool);
  const hits = useEditorState((s) => s.find?.hits);
  const index = useEditorState((s) => s.find?.index);
  const pathDraft = useEditorState((s) => (s.path?.key === page.key ? s.path : null));
  const textSel = useEditorState((s) => (s.textSel?.key === page.key ? s.textSel : null));
  const crop = useEditorState((s) => (s.crop?.key === page.key ? s.crop.rect : null));
  const styles = useEditorState((s) => s.styles);
  const stamp = useEditorState((s) => s.stamp);
  const u = 1 / zoom;
  // 提交变换期间旧内容已过期，但选框要继续停在新位置上
  const usable = content && (content.version === version || drag?.committing) ? content.data : null;
  const items = sel && usable ? selectedItems(sel, usable) : [];
  const delta = drag?.delta;
  const moved = (m: Mat) => (delta ? mul(m, delta) : m);
  const base = selectionFrame(items);
  const frame = base && moved(base);
  const handles = frame && !isFixedSize(items) && !items.every((it) => it.kind === "annot" && isMarkup(it.annot));
  const rotatable =
    handles &&
    items.every(
      (it) => it.kind !== "annot" || it.annot.type === "ink" || it.annot.type === "line" || it.annot.type === "arrow",
    );

  let knob: Point | null = null;
  let top: Point | null = null;
  if (frame) {
    top = apply(frame, 0.5, 0);
    const bottom = apply(frame, 0.5, 1);
    const len = Math.hypot(top[0] - bottom[0], top[1] - bottom[1]) || 1;
    knob = [top[0] + ((top[0] - bottom[0]) / len) * 22 * u, top[1] + ((top[1] - bottom[1]) / len) * 22 * u];
  }

  const begin = (handle: [number, number] | "rotate") => (e: React.PointerEvent) => {
    const el = (e.target as Element).closest(".page");
    if (sel && base && el) handleDown(editor, page.key, sel, base, handle, e, el);
  };

  // 手指点不准 8px 的手柄：粗指针下在下面垫一块看不见的大热区
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const pad = (key: string, [x, y]: Point, handle: [number, number] | "rotate") =>
    coarse && <circle key={key} cx={x} cy={y} r={14 * u} className="handle-pad" onPointerDown={begin(handle)} />;

  let building: Draft | null = null;
  if (pathDraft) {
    const style = styles[pathDraft.tool];
    const points = pathDraft.hover ? [...pathDraft.points, pathDraft.hover] : pathDraft.points;
    building = {
      type: pathDraft.tool as Draft["type"],
      style,
      strokes: [points],
      label: measureLabel(pathDraft.tool, points, style),
    };
  }
  const ghostStamp = tool === "stamp" && stamp && pointer ? stampRect(editor, pointer) : null;

  return (
    <svg className="overlay" viewBox={`0 0 ${page.w} ${page.h}`}>
      {hits?.map(
        (h, i) =>
          h.page === page.index &&
          h.rects.map((r, j) => (
            <rect
              key={`${i}.${j}`}
              x={r.x}
              y={r.y}
              width={r.w}
              height={r.h}
              className={i === index ? "hit current" : "hit"}
            />
          )),
      )}
      {tool.startsWith("field-") &&
        usable?.widgets.map((w) => (
          <polygon
            key={w.id}
            points={poly(frameOf({ kind: "annot", annot: widgetAnnot(w) }))}
            className="widget-outline"
          />
        ))}
      {tool === "link-edit" &&
        usable?.annots
          .filter((a) => a.type === "link")
          .map((a) => (
            <rect key={a.id} x={a.rect.x} y={a.rect.y} width={a.rect.w} height={a.rect.h} className="link-area" />
          ))}
      {textSel?.rects.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} className="text-selected" />
      ))}
      {hover && !items.length && <polygon points={poly(frameOf(hover))} className="hover" />}
      {items.length > 1 &&
        items.map((it, i) => <polygon key={i} points={poly(moved(frameOf(it)))} className="hover" />)}
      {draft && <DraftShape draft={draft} />}
      {building && <DraftShape draft={building} />}
      {pathDraft?.points.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={3 * u} className="vertex" />
      ))}
      {ghostStamp && stamp && (
        <g className="ghost-stamp" style={{ color: "color" in stamp ? css(stamp.color) : "#666" }}>
          <rect x={ghostStamp.x} y={ghostStamp.y} width={ghostStamp.w} height={ghostStamp.h} rx={4} />
          {"text" in stamp && (
            <text x={ghostStamp.x + ghostStamp.w / 2} y={ghostStamp.y + (stamp.date ? 22 : 22)}>
              {stamp.text}
            </text>
          )}
        </g>
      )}
      {tool === "eraser" && pointer && (
        <circle cx={pointer[0]} cy={pointer[1]} r={styles.eraser.radius ?? 8} className="eraser-ring" />
      )}
      {crop && (
        <>
          <path
            className="crop-shade"
            fillRule="evenodd"
            d={`M0 0H${page.w}V${page.h}H0Z M${crop.x} ${crop.y}v${crop.h}h${crop.w}v${-crop.h}Z`}
          />
          <rect x={crop.x} y={crop.y} width={crop.w} height={crop.h} className="selection" />
        </>
      )}
      {marquee && <rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} className="marquee" />}
      {frame && (
        <g>
          <polygon points={poly(frame)} className="selection" />
          {handles && HANDLES.map(([hx, hy]) => pad(`pad${hx}${hy}`, apply(frame, hx, hy), [hx, hy]))}
          {rotatable && knob && top && (
            <>
              {pad("pad-rotate", knob, "rotate")}
              <line x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} className="selection" />
              <circle cx={knob[0]} cy={knob[1]} r={4.5 * u} className="handle rotate" onPointerDown={begin("rotate")}>
                <title>旋转</title>
              </circle>
            </>
          )}
          {handles &&
            HANDLES.map(([hx, hy]) => {
              const [x, y] = apply(frame, hx, hy);
              const [cx, cy] = apply(frame, 0.5, 0.5);
              // 光标方向跟着手柄相对中心的实际方位走
              const dir = Math.round((((Math.atan2(y - cy, x - cx) * 180) / Math.PI + 360) % 180) / 45) % 4;
              return (
                <rect
                  key={`${hx}${hy}`}
                  x={x - 4 * u}
                  y={y - 4 * u}
                  width={8 * u}
                  height={8 * u}
                  className="handle"
                  style={{ cursor: CURSORS[dir] }}
                  onPointerDown={begin([hx, hy])}
                />
              );
            })}
        </g>
      )}
    </svg>
  );
}
