import type { Anchor9, Background, Bates, DecoKind, HeaderFooter, RGB, Watermark } from "@/lib/pdf-editor/protocol";
// 水印、页面背景、页眉页脚、贝茨页码：左侧实时预览，右侧参数。
// 预览用 SVG 近似，几何规则与 engine/doc-deco.ts 保持一致。
import { ChevronLeft, ChevronRight, ImagePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { draw } from "../components/PageCanvas";
import { NumberField } from "../components/controls";
import { useEditor, useEditorState } from "../editor";
import { pickFile, readImage } from "../files";
import {
  Check,
  Colors,
  INKS,
  Problem,
  Range,
  Row,
  Segmented,
  Shell,
  baseName,
  hex,
  usePageRange,
  useTask,
} from "./common";

const TITLES: Record<DecoKind, string> = {
  watermark: "水印",
  background: "页面背景",
  headerFooter: "页眉页脚",
  bates: "贝茨页码",
};
const FONT = 'Arial, "Noto Sans SC", "Microsoft YaHei", sans-serif';
const PAPERS: RGB[] = [
  [0.94, 0.97, 1],
  [0.94, 0.98, 0.93],
  [1, 0.97, 0.87],
  [0.99, 0.93, 0.93],
  [0.93, 0.94, 0.95],
  [0.16, 0.18, 0.21],
];

let measurer: CanvasRenderingContext2D | null = null;
/** 字号为 1 时的宽度 */
function widthOf(text: string) {
  measurer ??= document.createElement("canvas").getContext("2d")!;
  measurer.font = `100px ${FONT}`;
  return measurer.measureText(text).width / 100;
}

interface Picture {
  bytes: Uint8Array;
  mime: string;
  width: number;
  height: number;
  url: string;
  name: string;
}

function usePicture() {
  const editor = useEditor();
  const [picture, setPicture] = useState<Picture | null>(null);
  useEffect(
    () => () => {
      if (picture) URL.revokeObjectURL(picture.url);
    },
    [picture],
  );
  const pick = () =>
    void pickFile("image/*").then(async (f) => {
      if (!f) return;
      try {
        const img = await readImage(f);
        setPicture({
          ...img,
          name: f.name,
          url: URL.createObjectURL(new Blob([img.bytes as Uint8Array<ArrayBuffer>], { type: img.mime })),
        });
      } catch {
        editor.toast("读不了这张图片", "warn");
      }
    });
  const button = (
    <button type="button" className="dlg-file" onClick={pick}>
      <ImagePlus size={14} />
      <span>{picture?.name ?? "选择图片"}</span>
    </button>
  );
  return { picture, button };
}

function Preview({
  pages,
  under,
  children,
}: {
  /** 可翻看的页 */
  pages: number[];
  under?: boolean;
  children: (page: { w: number; h: number; index: number; nth: number }) => React.ReactNode;
}) {
  const editor = useEditor();
  const [at, setAt] = useState(() => Math.max(0, pages.indexOf(editor.s.current)));
  const nth = Math.min(at, pages.length - 1);
  const index = pages[nth] ?? editor.s.current;
  const page = editor.s.doc!.pages[index];
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setRoom({ w: e.contentRect.width, h: e.contentRect.height }));
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, []);
  const k = Math.max(0, Math.min(room.w / page.w, room.h / page.h));
  useEffect(() => {
    if (!k) return;
    let live = true;
    void editor.ask("render", { page: index, scale: k * (window.devicePixelRatio || 1) }).then((bitmap) => {
      if (live && bitmap) draw(canvas.current!, bitmap);
    });
    return () => {
      live = false;
    };
  }, [index, page.key, k]);

  return (
    <div className="dlg-preview">
      <div className="dlg-stage" ref={stage}>
        <div className="dlg-paper" style={{ width: page.w * k, height: page.h * k }}>
          <canvas ref={canvas} />
          {/* 垫底内容在白纸上等价于正片叠底 */}
          <svg viewBox={`0 0 ${page.w} ${page.h}`} style={under ? { mixBlendMode: "multiply" } : undefined}>
            {children({ w: page.w, h: page.h, index, nth })}
          </svg>
        </div>
      </div>
      <div className="dlg-pager">
        <button type="button" className="icon" aria-label="上一页" disabled={nth <= 0} onClick={() => setAt(nth - 1)}>
          <ChevronLeft size={15} />
        </button>
        <span>
          {index + 1} / {editor.s.doc!.pages.length}
        </span>
        <button
          type="button"
          className="icon"
          aria-label="下一页"
          disabled={nth >= pages.length - 1}
          onClick={() => setAt(nth + 1)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}

/** 有同类装饰时的移除按钮，加上统一的取消 / 应用 */
function useDeco(kind: DecoKind, preset?: number[]) {
  const editor = useEditor();
  const range = usePageRange(preset);
  const task = useTask();
  const [existing, setExisting] = useState<number[]>([]);
  useEffect(() => {
    void editor.ask("decoInfo", {}).then((info) => info && setExisting(info[kind]));
  }, [kind]);
  const all = useEditorState((s) => s.doc?.pages.length ?? 0);

  const finish = async (run: () => Promise<unknown>) => {
    if (await task.run(run)) editor.closeDialog();
  };
  const foot = (ready: boolean, apply: (pages: number[]) => Promise<unknown>) => (
    <>
      {existing.length > 0 && (
        <button
          type="button"
          className="dlg-remove"
          disabled={task.busy}
          onClick={() => void finish(() => editor.act("decoRemove", { pages: existing, kind }))}
        >
          移除现有{TITLES[kind]}（{existing.length} 页）
        </button>
      )}
      <Problem text={task.error} />
      <button type="button" onClick={() => editor.closeDialog()}>
        取消
      </button>
      <button
        type="button"
        className="primary"
        disabled={!ready || !range.pages || task.busy}
        onClick={() => void finish(() => apply(range.pages!))}
      >
        应用到 {range.pages?.length ?? 0} 页
      </button>
    </>
  );
  const previewPages = range.pages ?? Array.from({ length: all }, (_, i) => i);
  return { range, foot, previewPages };
}

const Frame = ({
  kind,
  foot,
  preview,
  children,
}: { kind: DecoKind; foot: React.ReactNode; preview: React.ReactNode; children: React.ReactNode }) => (
  <Shell title={TITLES[kind]} size="wide" foot={foot}>
    <div className="dlg-deco">
      {preview}
      <div className="dlg-params">{children}</div>
    </div>
  </Shell>
);

const percent = (v: number) => `${Math.round(v * 100)}%`;

// ---------------------------------------------------------------- 水印

const ANCHORS: [Anchor9, string][] = [
  ["tl", "左上"],
  ["tc", "上中"],
  ["tr", "右上"],
  ["ml", "左中"],
  ["mc", "居中"],
  ["mr", "右中"],
  ["bl", "左下"],
  ["bc", "下中"],
  ["br", "右下"],
];

function AnchorGrid({
  value,
  disabled,
  rows,
  onChange,
}: { value: Anchor9; disabled?: boolean; rows?: string; onChange: (a: Anchor9) => void }) {
  return (
    <div className="dlg-anchors" role="group" aria-label="位置">
      {ANCHORS.filter(([a]) => !rows || rows.includes(a[0])).map(([a, label]) => (
        <button
          key={a}
          type="button"
          aria-label={label}
          title={label}
          aria-pressed={a === value}
          disabled={disabled}
          onClick={() => onChange(a)}
        >
          <i />
        </button>
      ))}
    </div>
  );
}

function WatermarkDialog({ pages }: { pages?: number[] }) {
  const editor = useEditor();
  const { range, foot, previewPages } = useDeco("watermark", pages);
  const [type, setType] = useState<"text" | "image">("text");
  const [text, setText] = useState("内部资料");
  const [fontSize, setFontSize] = useState(48);
  const [imageWidth, setImageWidth] = useState(200);
  const [color, setColor] = useState<RGB>(INKS[1]);
  const [opacity, setOpacity] = useState(0.3);
  const [angle, setAngle] = useState(45);
  const [at, setAt] = useState<Anchor9>("mc");
  const [tile, setTile] = useState(false);
  const [under, setUnder] = useState(false);
  const { picture, button } = usePicture();
  const image = type === "image";
  const ready = image ? !!picture : !!text.trim();

  const mark = (): Watermark => ({
    ...(image ? { image: { bytes: picture!.bytes, mime: picture!.mime } } : { text }),
    size: image ? imageWidth : fontSize,
    color,
    opacity,
    angle,
    at,
    tile,
    under,
  });

  const overlay = (page: { w: number; h: number }) => {
    if (!ready) return null;
    const lines = text.split("\n");
    const size = image ? imageWidth : fontSize;
    const w = image ? size : Math.max(...lines.map(widthOf)) * size;
    const h = image ? (size * picture!.height) / picture!.width : lines.length * 1.2 * size;
    const th = (angle * Math.PI) / 180;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const bw = Math.abs(w * c) + Math.abs(h * s);
    const bh = Math.abs(w * s) + Math.abs(h * c);
    const centers: [number, number][] = [];
    if (tile) {
      const gap = Math.max(36, Math.min(bw, bh) * 0.6);
      const sx = bw + gap;
      const sy = bh + gap;
      const nx = Math.min(30, Math.ceil(page.w / sx) + 1);
      const ny = Math.min(30, Math.ceil(page.h / sy) + 1);
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++)
          centers.push([page.w / 2 + (x - (nx - 1) / 2) * sx, page.h / 2 + (y - (ny - 1) / 2) * sy]);
    } else {
      centers.push([
        at[1] === "l" ? 24 + bw / 2 : at[1] === "r" ? page.w - 24 - bw / 2 : page.w / 2,
        at[0] === "t" ? 24 + bh / 2 : at[0] === "b" ? page.h - 24 - bh / 2 : page.h / 2,
      ]);
    }
    return (
      <g opacity={opacity} fill={hex(color)} fontFamily={FONT} fontSize={size}>
        {centers.map(([x, y], i) => (
          <g key={i} transform={`translate(${x} ${y}) rotate(${-angle})`}>
            {image ? (
              <image href={picture!.url} x={-w / 2} y={-h / 2} width={w} height={h} preserveAspectRatio="none" />
            ) : (
              lines.map((l, k) => (
                <text
                  key={k}
                  x={(-widthOf(l) * size) / 2}
                  y={-h / 2 + (k * 1.2 + 0.95) * size}
                  textLength={widthOf(l) * size || undefined}
                  xmlSpace="preserve"
                >
                  {l}
                </text>
              ))
            )}
          </g>
        ))}
      </g>
    );
  };

  return (
    <Frame
      kind="watermark"
      foot={foot(ready, (p) => editor.act("watermark", { pages: p, mark: mark() }))}
      preview={
        <Preview pages={previewPages} under={under}>
          {overlay}
        </Preview>
      }
    >
      <Segmented
        label="水印类型"
        value={type}
        options={[
          ["text", "文字"],
          ["image", "图片"],
        ]}
        onChange={setType}
      />
      {image ? (
        <>
          {button}
          <Row label="宽度">
            <NumberField
              label=""
              value={imageWidth}
              min={8}
              max={3000}
              step={10}
              suffix="pt"
              onCommit={setImageWidth}
            />
          </Row>
        </>
      ) : (
        <>
          <textarea
            rows={2}
            aria-label="水印文字"
            placeholder="水印文字"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Row label="字号">
            <NumberField label="" value={fontSize} min={6} max={400} step={2} suffix="pt" onCommit={setFontSize} />
          </Row>
          <Row label="颜色">
            <Colors label="水印颜色" value={color} presets={INKS} onChange={setColor} />
          </Row>
        </>
      )}
      <Row label="不透明">
        <Range label="不透明度" value={opacity} min={0.05} max={1} step={0.05} format={percent} onChange={setOpacity} />
      </Row>
      <Row label="角度">
        <Range label="角度" value={angle} min={-90} max={90} step={5} format={(v) => `${v}°`} onChange={setAngle} />
      </Row>
      <Row label="位置">
        <div className="dlg-place">
          <AnchorGrid value={at} disabled={tile} onChange={setAt} />
          <Check label="平铺" checked={tile} onChange={setTile} />
          <Check label="置于内容下方" checked={under} onChange={setUnder} />
        </div>
      </Row>
      <Row label="页面">{range.node}</Row>
    </Frame>
  );
}

// ---------------------------------------------------------------- 背景

function BackgroundDialog({ pages }: { pages?: number[] }) {
  const editor = useEditor();
  const { range, foot, previewPages } = useDeco("background", pages);
  const [type, setType] = useState<"color" | "image">("color");
  const [color, setColor] = useState<RGB>(PAPERS[0]);
  const [opacity, setOpacity] = useState(1);
  const { picture, button } = usePicture();
  const image = type === "image";
  const ready = !image || !!picture;
  const bg = (): Background =>
    image ? { image: { bytes: picture!.bytes, mime: picture!.mime }, opacity } : { color, opacity };

  return (
    <Frame
      kind="background"
      foot={foot(ready, (p) => editor.act("background", { pages: p, bg: bg() }))}
      preview={
        <Preview pages={previewPages} under>
          {(page) => (
            <g opacity={opacity}>
              {!image ? (
                <rect width={page.w} height={page.h} fill={hex(color)} />
              ) : (
                picture && (
                  <image href={picture.url} width={page.w} height={page.h} preserveAspectRatio="xMidYMid slice" />
                )
              )}
            </g>
          )}
        </Preview>
      }
    >
      <Segmented
        label="背景类型"
        value={type}
        options={[
          ["color", "颜色"],
          ["image", "图片"],
        ]}
        onChange={setType}
      />
      {image ? (
        button
      ) : (
        <Row label="颜色">
          <Colors label="背景颜色" value={color} presets={PAPERS} onChange={setColor} />
        </Row>
      )}
      <Row label="不透明">
        <Range label="不透明度" value={opacity} min={0.05} max={1} step={0.05} format={percent} onChange={setOpacity} />
      </Row>
      <Row label="页面">{range.node}</Row>
    </Frame>
  );
}

// ---------------------------------------------------------------- 页眉页脚

const VARIABLES = [
  ["{page}", "页码"],
  ["{pages}", "总页数"],
  ["{date}", "日期"],
  ["{title}", "标题"],
] as const;
const PLACES = ["左", "中", "右"];

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function HeaderFooterDialog({ pages }: { pages?: number[] }) {
  const editor = useEditor();
  const { range, foot, previewPages } = useDeco("headerFooter", pages);
  /** 0–2 页眉，3–5 页脚 */
  const [cells, setCells] = useState(["", "", "", "", "{page} / {pages}", ""]);
  const [size, setSize] = useState(9);
  const [color, setColor] = useState<RGB>(INKS[1]);
  const [margin, setMargin] = useState(24);
  const [start, setStart] = useState(1);
  const [title, setTitle] = useState("");
  const last = useRef<HTMLInputElement | null>(null);
  const total = useEditorState((s) => s.doc?.pages.length ?? 0);
  const fileName = useEditorState((s) => s.fileName);

  // 引擎用文档属性里的标题；安全模块没就绪时预览就用文件名顶替
  useEffect(() => {
    editor.kernel.call("metaInspect", {}).then(
      (m) => setTitle(m.info.Title ?? ""),
      () => setTitle(baseName(fileName)),
    );
  }, []);

  const set = (i: number, v: string) => setCells((c) => c.map((old, k) => (k === i ? v : old)));
  const insert = (token: string) => {
    const el = last.current;
    const i = el ? Number(el.dataset.cell) : 4;
    const from = el?.selectionStart ?? cells[i].length;
    const to = el?.selectionEnd ?? from;
    set(i, cells[i].slice(0, from) + token + cells[i].slice(to));
    if (el)
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(from + token.length, from + token.length);
      });
  };
  const hf = (): HeaderFooter => ({
    header: [cells[0], cells[1], cells[2]],
    footer: [cells[3], cells[4], cells[5]],
    size,
    color,
    margin,
    start,
  });

  const overlay = (page: { w: number; h: number; index: number }) => {
    const vars: Record<string, string> = {
      page: String(page.index + start),
      pages: String(total + start - 1),
      date: today(),
      title,
    };
    return (
      <g fill={hex(color)} fontFamily={FONT} fontSize={size}>
        {cells.map(
          (raw, i) =>
            raw.trim() && (
              <text
                key={i}
                x={i % 3 === 0 ? margin : i % 3 === 2 ? page.w - margin : page.w / 2}
                y={i < 3 ? margin + 0.88 * size : page.h - margin - 0.22 * size}
                textAnchor={i % 3 === 0 ? "start" : i % 3 === 2 ? "end" : "middle"}
                xmlSpace="preserve"
              >
                {raw.replace(/\{(page|pages|date|title)\}/g, (_, k: string) => vars[k])}
              </text>
            ),
        )}
      </g>
    );
  };

  const row = (from: number, label: string) => (
    <Row label={label}>
      <div className="dlg-three">
        {PLACES.map((place, k) => (
          <input
            key={place}
            data-cell={from + k}
            aria-label={`${label}${place}`}
            placeholder={place}
            value={cells[from + k]}
            onFocus={(e) => {
              last.current = e.currentTarget;
            }}
            onChange={(e) => set(from + k, e.target.value)}
          />
        ))}
      </div>
    </Row>
  );

  return (
    <Frame
      kind="headerFooter"
      foot={foot(
        cells.some((c) => c.trim()),
        (p) => editor.act("headerFooter", { pages: p, hf: hf() }),
      )}
      preview={<Preview pages={previewPages}>{overlay}</Preview>}
    >
      {row(0, "页眉")}
      {row(3, "页脚")}
      <Row label="插入">
        <div className="dlg-chips">
          {VARIABLES.map(([token, label]) => (
            <button
              key={token}
              type="button"
              title={token}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(token)}
            >
              {label}
            </button>
          ))}
        </div>
      </Row>
      <Row label="字号">
        <NumberField label="" value={size} min={5} max={72} suffix="pt" onCommit={setSize} />
      </Row>
      <Row label="颜色">
        <Colors label="文字颜色" value={color} presets={INKS} onChange={setColor} />
      </Row>
      <Row label="边距">
        <NumberField label="" value={margin} min={0} max={200} step={2} suffix="pt" onCommit={setMargin} />
      </Row>
      <Row label="起始页码">
        <NumberField label="" value={start} min={0} max={100000} onCommit={(v) => setStart(Math.trunc(v))} />
      </Row>
      <Row label="页面">{range.node}</Row>
    </Frame>
  );
}

// ---------------------------------------------------------------- 贝茨页码

function BatesDialog({ pages }: { pages?: number[] }) {
  const editor = useEditor();
  const { range, foot, previewPages } = useDeco("bates", pages);
  const [bates, setBates] = useState<Bates>({
    prefix: "",
    suffix: "",
    digits: 6,
    start: 1,
    at: "br",
    size: 10,
    color: INKS[0],
    margin: 24,
  });
  const patch = (p: Partial<Bates>) => setBates((b) => ({ ...b, ...p }));
  const number = (nth: number) =>
    `${bates.prefix}${String(bates.start + nth).padStart(bates.digits, "0")}${bates.suffix}`;

  return (
    <Frame
      kind="bates"
      foot={foot(true, (p) => editor.act("bates", { pages: p, bates }))}
      preview={
        <Preview pages={previewPages}>
          {(page) => (
            <text
              fill={hex(bates.color)}
              fontFamily={FONT}
              fontSize={bates.size}
              x={bates.at[1] === "l" ? bates.margin : bates.at[1] === "r" ? page.w - bates.margin : page.w / 2}
              y={
                bates.at[0] === "t"
                  ? bates.margin + 0.88 * bates.size
                  : bates.at[0] === "b"
                    ? page.h - bates.margin - 0.22 * bates.size
                    : page.h / 2 + 0.33 * bates.size
              }
              textAnchor={bates.at[1] === "l" ? "start" : bates.at[1] === "r" ? "end" : "middle"}
              xmlSpace="preserve"
            >
              {number(page.nth)}
            </text>
          )}
        </Preview>
      }
    >
      <Row label="前缀">
        <input aria-label="前缀" value={bates.prefix} onChange={(e) => patch({ prefix: e.target.value })} />
      </Row>
      <Row label="后缀">
        <input aria-label="后缀" value={bates.suffix} onChange={(e) => patch({ suffix: e.target.value })} />
      </Row>
      <Row label="位数">
        <NumberField
          label=""
          value={bates.digits}
          min={1}
          max={15}
          onCommit={(v) => patch({ digits: Math.trunc(v) })}
        />
      </Row>
      <Row label="起始号">
        <NumberField
          label=""
          value={bates.start}
          min={0}
          max={1e12}
          onCommit={(v) => patch({ start: Math.trunc(v) })}
        />
      </Row>
      <Row label="位置">
        <AnchorGrid value={bates.at} rows="tb" onChange={(at) => patch({ at })} />
      </Row>
      <Row label="字号">
        <NumberField label="" value={bates.size} min={5} max={72} suffix="pt" onCommit={(size) => patch({ size })} />
      </Row>
      <Row label="颜色">
        <Colors label="文字颜色" value={bates.color} presets={INKS} onChange={(color) => patch({ color })} />
      </Row>
      <Row label="边距">
        <NumberField
          label=""
          value={bates.margin}
          min={0}
          max={200}
          step={2}
          suffix="pt"
          onCommit={(margin) => patch({ margin })}
        />
      </Row>
      <Row label="页面">{range.node}</Row>
    </Frame>
  );
}

export function DecoDialog({ kind, pages }: { kind: DecoKind; pages?: number[] }) {
  if (kind === "watermark") return <WatermarkDialog pages={pages} />;
  if (kind === "background") return <BackgroundDialog pages={pages} />;
  if (kind === "headerFooter") return <HeaderFooterDialog pages={pages} />;
  return <BatesDialog pages={pages} />;
}
