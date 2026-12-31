import type { Align, AnnotInfo, ObjectInfo, RGB, StyleInfo, WidgetInfo } from "@/lib/pdf-editor/protocol";
// 右侧检查器：随会话 / 选中内容 / 当前工具切换，什么都没选时给页面属性。
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUpToLine,
  Bold,
  ChevronDown,
  ChevronUp,
  Download,
  ImageUp,
  Italic,
  Strikethrough,
  Trash2,
  Underline,
} from "lucide-react";
import { useEffect, useState } from "react";
import { type LocalFontData, useEditor, useEditorState } from "../editor";
import { pickFile } from "../files";
import { boundsOf, corners } from "../geom";
import { type Item, isFixedSize, isMarkup, selectedItems, selectionFrame } from "../items";
import { type MeasureUnit, type Session, type Tool, isTextBox, scaleOf } from "../model";
import { focusText } from "./TextEditor";
import { IconButton, NumberField, Slider, Swatches } from "./controls";

const percent = (v: number) => `${Math.round(v * 100)}%`;
const queryFonts = (window as { queryLocalFonts?: () => Promise<LocalFontData[]> }).queryLocalFonts;

function FontSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const editor = useEditor();
  const fonts = useEditorState((s) => s.fonts);
  const [local, setLocal] = useState<LocalFontData[] | null>(null);
  const [filter, setFilter] = useState("");
  // 同一款字体的多个子集共用一项
  const current = fonts.find((f) => f.id === value || f.aliases?.includes(value));
  const groups = [
    ["library", "字体"],
    ["local", "本机"],
    ["document", "文档内嵌"],
  ] as const;

  const choose = async (v: string) => {
    if (v !== "local…") return onChange(v);
    try {
      setLocal(await queryFonts!.call(window));
    } catch (e) {
      editor.toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  return (
    <div className="font">
      <select aria-label="字体" value={current?.id ?? value} onChange={(e) => void choose(e.target.value)}>
        {!current && <option value={value}>—</option>}
        {groups.map(([kind, label]) => {
          const list = fonts.filter((f) => f.kind === kind);
          return (
            list.length > 0 && (
              <optgroup key={kind} label={label}>
                {list.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </optgroup>
            )
          );
        })}
        {queryFonts && <option value="local…">本机字体…</option>}
      </select>
      {local && (
        <div className="font-list">
          <input
            autoFocus
            placeholder="搜索本机字体"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") setLocal(null);
            }}
          />
          <ul>
            {local
              .filter((f) => f.fullName.toLowerCase().includes(filter.toLowerCase()))
              .slice(0, 80)
              .map((f) => (
                <li key={f.postscriptName}>
                  <button
                    type="button"
                    onClick={async () => {
                      setLocal(null);
                      const id = await editor.addLocalFont(f);
                      if (id) onChange(id);
                    }}
                  >
                    {f.fullName}
                  </button>
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}

type CharStyle = Pick<StyleInfo, "font" | "size" | "bold" | "italic" | "color"> &
  Partial<Pick<StyleInfo, "underline" | "strike" | "letterSpacing">>;

function CharControls({ style, onChange }: { style: CharStyle; onChange: (p: Partial<StyleInfo>) => void }) {
  return (
    <>
      <FontSelect
        value={style.font}
        onChange={(font) => {
          onChange({ font });
          focusText();
        }}
      />
      <div className="row">
        <NumberField
          label="字号"
          value={style.size}
          min={1}
          max={400}
          onCommit={(size) => {
            onChange({ size });
            focusText();
          }}
        />
        <div className="buttons">
          <IconButton
            keep
            icon={Bold}
            label="粗体 (Ctrl+B)"
            active={style.bold}
            onClick={() => onChange({ bold: !style.bold })}
          />
          <IconButton
            keep
            icon={Italic}
            label="斜体 (Ctrl+I)"
            active={style.italic}
            onClick={() => onChange({ italic: !style.italic })}
          />
          {style.underline !== undefined && (
            <IconButton
              keep
              icon={Underline}
              label="下划线 (Ctrl+U)"
              active={style.underline}
              onClick={() => onChange({ underline: !style.underline })}
            />
          )}
          {style.strike !== undefined && (
            <IconButton
              keep
              icon={Strikethrough}
              label="删除线"
              active={style.strike}
              onClick={() => onChange({ strike: !style.strike })}
            />
          )}
        </div>
      </div>
      <Swatches
        label="颜色"
        value={style.color}
        onChange={(c) => {
          if (c) onChange({ color: c });
          focusText();
        }}
      />
    </>
  );
}

const ALIGNS: [Align, typeof AlignLeft, string][] = [
  ["left", AlignLeft, "左对齐"],
  ["center", AlignCenter, "居中"],
  ["right", AlignRight, "右对齐"],
  ["justify", AlignJustify, "两端对齐"],
];

function TextPanel({ session }: { session: Session }) {
  const editor = useEditor();
  const { model, anchor, focus, pending } = session;
  const start = Math.min(anchor, focus);
  // 光标时取左侧字符的样式（新输入会继承它），有选区时取起点
  const at = anchor === focus ? Math.max(0, start - 1) : start;
  const run = model.runs.find((r) => at >= r.start && at < r.end) ?? model.runs.at(-1);
  const defaults = useEditorState((s) => s.textStyle);
  const style: StyleInfo = {
    underline: false,
    strike: false,
    letterSpacing: 0,
    ...defaults,
    ...run?.style,
    ...pending,
  };
  return (
    <>
      <section>
        <h2>文字</h2>
        <CharControls style={style} onChange={(p) => editor.textStyle(p)} />
        <NumberField
          label="字距"
          value={style.letterSpacing}
          step={0.5}
          onCommit={(letterSpacing) => {
            editor.textStyle({ letterSpacing });
            focusText();
          }}
        />
      </section>
      <section>
        <h2>段落</h2>
        <div className="buttons">
          {ALIGNS.map(([a, icon, label]) => (
            <IconButton
              keep
              key={a}
              icon={icon}
              label={label}
              active={model.align === a}
              onClick={() => editor.textPara({ align: a })}
            />
          ))}
        </div>
        <NumberField
          label="行距"
          value={model.lineHeight}
          step={0.1}
          min={0.5}
          max={5}
          suffix="×"
          onCommit={(lineHeight) => {
            editor.textPara({ lineHeight });
            focusText();
          }}
        />
        <NumberField
          label="宽度"
          value={model.width}
          min={10}
          suffix="pt"
          onCommit={(width) => {
            editor.textPara({ width, wrap: true });
            focusText();
          }}
        />
      </section>
      {model.missing.length > 0 && (
        <p className="warn" role="alert">
          缺字 {model.missing.join(" ")}
        </p>
      )}
      <section>
        <button
          type="button"
          className="wide"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.deleteTextBlock()}
        >
          <Trash2 size={14} />
          删除文本块
        </button>
      </section>
    </>
  );
}

function Geometry({ items }: { items: Item[] }) {
  const editor = useEditor();
  const frame = selectionFrame(items);
  if (!frame) return null;
  const r = boundsOf(corners(frame));
  const set = (next: Partial<typeof r>) => {
    const t = { ...r, ...next };
    const sx = r.w > 0.01 ? t.w / r.w : 1;
    const sy = r.h > 0.01 ? t.h / r.h : 1;
    editor.transformSelection([sx, 0, 0, sy, t.x - r.x * sx, t.y - r.y * sy]);
  };
  return (
    <div className="grid">
      <NumberField label="X" value={r.x} onCommit={(x) => set({ x })} />
      <NumberField label="Y" value={r.y} onCommit={(y) => set({ y })} />
      {!isFixedSize(items) && (
        <>
          <NumberField label="宽" value={r.w} min={1} onCommit={(w) => set({ w })} />
          <NumberField label="高" value={r.h} min={1} onCommit={(h) => set({ h })} />
        </>
      )}
    </div>
  );
}

function ObjectControls({ object }: { object: ObjectInfo }) {
  const editor = useEditor();
  return (
    <section>
      {object.kind === "path" && (
        <>
          <Swatches label="填充" value={object.fill} onChange={(fill) => fill && editor.objectStyle({ fill })} />
          <Swatches
            label="描边"
            value={object.stroke}
            onChange={(stroke) => stroke && editor.objectStyle({ stroke })}
          />
          <NumberField
            label="线宽"
            value={object.lineWidth ?? 0}
            step={0.5}
            min={0}
            onCommit={(lineWidth) => editor.objectStyle({ lineWidth })}
          />
        </>
      )}
      <Slider
        label="不透明"
        value={object.opacity}
        min={0}
        max={1}
        step={0.05}
        format={percent}
        onCommit={(opacity) => editor.objectStyle({ opacity })}
      />
      <div className="buttons">
        <IconButton icon={ArrowUpToLine} label="移到顶层" onClick={() => editor.objectOrder("front")} />
        <IconButton icon={ArrowDownToLine} label="移到底层" onClick={() => editor.objectOrder("back")} />
        {object.kind === "image" && (
          <>
            <IconButton
              icon={ImageUp}
              label="替换图片"
              onClick={() => void pickFile("image/*").then((f) => f && editor.replaceImage(f))}
            />
            <IconButton icon={Download} label="另存图片" onClick={() => editor.extractImage()} />
          </>
        )}
      </div>
    </section>
  );
}

function ScaleFields({
  ratio,
  unit,
  onChange,
}: { ratio: number; unit: MeasureUnit; onChange: (ratio: number, unit: MeasureUnit) => void }) {
  return (
    <div className="row">
      <NumberField label="比例 1 :" value={ratio} min={0.001} onCommit={(v) => onChange(v, unit)} />
      <select aria-label="单位" value={unit} onChange={(e) => onChange(ratio, e.target.value as MeasureUnit)}>
        {["mm", "cm", "m", "in"].map((u) => (
          <option key={u} value={u}>
            {u}
          </option>
        ))}
      </select>
    </div>
  );
}

const STROKED = new Set<AnnotInfo["type"]>([
  "ink",
  "square",
  "circle",
  "line",
  "arrow",
  "polygon",
  "polyline",
  "cloud",
  "distance",
  "perimeter",
  "area",
  "freetext",
  "callout",
]);
const FILLED = new Set<AnnotInfo["type"]>(["square", "circle", "polygon", "cloud", "area", "freetext", "callout"]);
const PER_UNIT: Record<MeasureUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };

function AnnotControls({ annot }: { annot: AnnotInfo }) {
  const editor = useEditor();
  const [contents, setContents] = useState(annot.contents ?? "");
  useEffect(() => setContents(annot.contents ?? ""), [annot.id, annot.contents]);
  if (annot.type === "link") {
    const target = annot.link;
    return (
      <section>
        <p className="link-target">{!target ? "" : "uri" in target ? target.uri : `第 ${target.page + 1} 页`}</p>
        <button
          type="button"
          className="wide"
          onClick={() => {
            const key = editor.s.sel?.key;
            if (key) editor.openDialog({ type: "link", page: editor.indexOf(key), rect: annot.rect, id: annot.id });
          }}
        >
          修改链接
        </button>
      </section>
    );
  }
  if (annot.type === "redact" || annot.type === "other") return null;
  const unit = (annot.scale?.unit ?? "mm") as MeasureUnit;
  // perPt 反推比例：perPt = 25.4 / 72 × ratio / 每单位毫米数
  const ratio = annot.scale ? Math.round(((annot.scale.perPt * (PER_UNIT[unit] ?? 1)) / (25.4 / 72)) * 1000) / 1000 : 1;
  return (
    <section>
      {annot.measure && <p className="measure">{annot.measure}</p>}
      {annot.editable && (
        <>
          {annot.scale && (
            <ScaleFields
              ratio={ratio}
              unit={unit}
              onChange={(r, u) =>
                editor.updateAnnot({ scale: scaleOf({ color: [0, 0, 0], width: 1, opacity: 1, ratio: r, unit: u }) })
              }
            />
          )}
          {isTextBox(annot.type) ? (
            <>
              <Swatches
                label="文字"
                value={annot.look?.color}
                onChange={(color) => color && editor.updateAnnot({ look: { ...annot.look!, color } })}
              />
              <Swatches
                label="边框"
                none
                value={annot.width ? annot.color : undefined}
                onChange={(color) => editor.updateAnnot(color ? { color, width: annot.width || 1 } : { width: 0 })}
              />
            </>
          ) : (
            <Swatches label="颜色" value={annot.color} onChange={(color) => color && editor.updateAnnot({ color })} />
          )}
          {FILLED.has(annot.type) && (
            <Swatches
              label="填充"
              none
              value={annot.fill}
              onChange={(fill) => editor.updateAnnot({ fill: fill ?? null })}
            />
          )}
          {annot.look && (
            <NumberField
              label="字号"
              value={annot.look.size}
              min={4}
              max={200}
              onCommit={(size) => editor.updateAnnot({ look: { ...annot.look!, size } })}
            />
          )}
          {STROKED.has(annot.type) && (
            <NumberField
              label="线宽"
              value={annot.width ?? 1}
              step={0.5}
              min={0}
              max={40}
              onCommit={(width) => editor.updateAnnot({ width })}
            />
          )}
          <Slider
            label="不透明"
            value={annot.opacity}
            min={0.1}
            max={1}
            step={0.05}
            format={percent}
            onCommit={(opacity) => editor.updateAnnot({ opacity })}
          />
        </>
      )}
      <textarea
        data-contents
        aria-label="批注内容"
        placeholder="批注内容"
        rows={annot.type === "note" ? 5 : 2}
        value={contents}
        onChange={(e) => setContents(e.target.value)}
        onBlur={() => contents !== (annot.contents ?? "") && editor.updateAnnot({ contents })}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" || (e.key === "Enter" && e.ctrlKey)) e.currentTarget.blur();
        }}
      />
    </section>
  );
}

function WidgetControls({ widget, pageKey }: { widget: WidgetInfo; pageKey: string }) {
  const editor = useEditor();
  const listed = widget.type === "choice" || widget.type === "list";
  const [name, setName] = useState(widget.name);
  const [options, setOptions] = useState(widget.options?.map((o) => o.label).join("\n") ?? "");
  useEffect(() => {
    setName(widget.name);
    setOptions(widget.options?.map((o) => o.label).join("\n") ?? "");
  }, [widget.id, widget.name, widget.options]);
  const patch = (p: Parameters<typeof editor.updateWidget>[2]) => editor.updateWidget(pageKey, widget.id, p);
  const keys = (e: React.KeyboardEvent<HTMLElement>) => {
    e.stopPropagation();
    if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.currentTarget.tagName === "INPUT")))
      e.currentTarget.blur();
  };
  const check = (label: string, checked: boolean, set: (v: boolean) => void) => (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );

  return (
    <section>
      <label className="number">
        <span>名称</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== widget.name && patch({ name: name.trim() })}
          onKeyDown={keys}
        />
      </label>
      {listed && (
        <textarea
          aria-label="选项"
          rows={4}
          value={options}
          onChange={(e) => setOptions(e.target.value)}
          onKeyDown={keys}
          onBlur={() => {
            const list = options
              .split("\n")
              .map((v) => v.trim())
              .filter(Boolean);
            if (list.join("\n") !== widget.options?.map((o) => o.label).join("\n")) patch({ options: list });
          }}
        />
      )}
      {check("必填", !!widget.required, (required) => patch({ required }))}
      {check("只读", widget.readOnly, (readOnly) => patch({ readOnly }))}
      {widget.type === "text" && check("多行", widget.multiline, (multiline) => patch({ multiline }))}
    </section>
  );
}

const TITLES: Partial<Record<AnnotInfo["type"], string>> = {
  highlight: "高亮",
  underline: "下划线",
  strikeout: "删除线",
  squiggly: "波浪线",
  ink: "手绘",
  square: "矩形",
  circle: "椭圆",
  line: "直线",
  arrow: "箭头",
  note: "便签",
  stamp: "图章",
  link: "链接",
  redact: "密文标记",
  polygon: "多边形",
  polyline: "折线",
  cloud: "云状框",
  distance: "测距",
  perimeter: "周长",
  area: "面积",
  freetext: "文本框",
  callout: "引线标注",
  caret: "插入符",
  replace: "替换文本",
};

function SelectionPanel() {
  const editor = useEditor();
  const sel = useEditorState((s) => s.sel)!;
  const content = useEditorState((s) => s.contents[sel.key]);
  if (!content) return null;
  const items = selectedItems(sel, content.data);
  if (!items.length) return null;
  const one = items.length === 1 ? items[0] : null;
  const widget = one?.kind === "annot" ? content.data.widgets.find((w) => w.id === one.annot.id) : undefined;
  const title = !one
    ? `${items.length} 项`
    : widget
      ? "表单域"
      : one.kind === "block"
        ? "文本块"
        : one.kind === "object"
          ? one.object.kind === "image"
            ? "图片"
            : "图形"
          : (TITLES[one.annot.type] ?? "批注");
  const movable = !items.every((it) => it.kind === "annot" && isMarkup(it.annot));
  return (
    <>
      <section>
        <h2>{title}</h2>
        {movable && <Geometry items={items} />}
      </section>
      {one?.kind === "object" && <ObjectControls object={one.object} />}
      {one?.kind === "annot" && !widget && <AnnotControls key={one.annot.id} annot={one.annot} />}
      {widget && <WidgetControls key={widget.id} widget={widget} pageKey={sel.key} />}
      <section>
        <button type="button" className="wide" onClick={() => editor.deleteSelection()}>
          <Trash2 size={14} />
          删除
        </button>
      </section>
    </>
  );
}

const TOOL_TITLES: Partial<Record<Tool, string>> = {
  text: "文字",
  highlight: "高亮",
  "highlight-area": "区域高亮",
  "highlight-free": "手绘高亮",
  underline: "下划线",
  strikeout: "删除线",
  squiggly: "波浪线",
  replace: "替换文本",
  caret: "插入符",
  ink: "手绘笔",
  eraser: "橡皮擦",
  square: "矩形",
  circle: "椭圆",
  line: "直线",
  arrow: "箭头",
  polygon: "多边形",
  polyline: "折线",
  cloud: "云状框",
  note: "便签",
  freetext: "文本框",
  callout: "引线标注",
  distance: "测距",
  perimeter: "周长",
  area: "面积",
  "field-barcode": "条码域",
};

const WIDTH_TOOLS = new Set<Tool>([
  "ink",
  "highlight-free",
  "square",
  "circle",
  "line",
  "arrow",
  "polygon",
  "polyline",
  "cloud",
  "distance",
  "perimeter",
  "area",
]);
const FILL_TOOLS = new Set<Tool>(["square", "circle", "polygon", "cloud", "area", "freetext", "callout"]);

function ToolPanel({ tool }: { tool: Tool }) {
  const editor = useEditor();
  const styles = useEditorState((s) => s.styles);
  const textStyle = useEditorState((s) => s.textStyle);
  if (tool === "text") {
    return (
      <section>
        <h2>文字</h2>
        <CharControls
          style={textStyle}
          onChange={(p) => editor.store.set({ textStyle: { ...editor.s.textStyle, ...p } })}
        />
      </section>
    );
  }
  const style = styles[tool];
  if (!style) return null;
  const set = (p: Partial<typeof style>) => editor.setToolStyle(tool, p);
  const title = <h2>{TOOL_TITLES[tool]}</h2>;
  if (tool === "eraser")
    return (
      <section>
        {title}
        <Slider
          label="大小"
          value={style.radius ?? 8}
          min={2}
          max={40}
          step={1}
          format={(v) => `${v}`}
          onCommit={(radius) => set({ radius })}
        />
      </section>
    );
  if (tool === "field-barcode") {
    return (
      <section>
        {title}
        <select
          aria-label="码制"
          value={style.barcode}
          onChange={(e) => set({ barcode: e.target.value as "code128" | "qr" })}
        >
          <option value="code128">Code 128</option>
          <option value="qr">QR</option>
        </select>
      </section>
    );
  }
  return (
    <section>
      {title}
      {style.unit && (
        <ScaleFields ratio={style.ratio ?? 1} unit={style.unit} onChange={(ratio, unit) => set({ ratio, unit })} />
      )}
      <Swatches
        label={isTextBox(tool) ? "文字" : "颜色"}
        value={style.color}
        onChange={(color?: RGB) => color && set({ color })}
      />
      {isTextBox(tool) && <Swatches label="边框" none value={style.border} onChange={(border) => set({ border })} />}
      {FILL_TOOLS.has(tool) && <Swatches label="填充" none value={style.fill} onChange={(fill) => set({ fill })} />}
      {style.size !== undefined && (
        <NumberField label="字号" value={style.size} min={4} max={200} onCommit={(size) => set({ size })} />
      )}
      {WIDTH_TOOLS.has(tool) && (
        <NumberField
          label="线宽"
          value={style.width}
          step={0.5}
          min={0.25}
          max={40}
          onCommit={(width) => set({ width })}
        />
      )}
      {tool !== "note" && (
        <Slider
          label="不透明"
          value={style.opacity}
          min={0.1}
          max={1}
          step={0.05}
          format={percent}
          onCommit={(opacity) => set({ opacity })}
        />
      )}
    </section>
  );
}

/** 浮在画布右侧，有内容可调时才出现 */
export function Inspector() {
  const session = useEditorState((s) => s.session);
  const hasSelection = useEditorState((s) => !!s.sel);
  const tool = useEditorState((s) => s.tool);
  // 锁定时没有任何可改的属性
  const hasDoc = useEditorState((s) => !!s.doc && !s.doc.security?.locked);
  const body = !hasDoc ? null : session ? (
    <TextPanel session={session} />
  ) : hasSelection ? (
    <SelectionPanel />
  ) : TOOL_TITLES[tool] ? (
    <ToolPanel tool={tool} />
  ) : null;
  return body && <Drawer idle={!session && !hasSelection}>{body}</Drawer>;
}

/** 窄屏下是底部抽屉。只是拿着工具（还没选中东西）时先收起，把画布让出来；手动开合过就照用户的 */
function Drawer({ idle, children }: { idle: boolean; children: React.ReactNode }) {
  const [choice, setFolded] = useState<boolean | null>(null);
  const folded = choice ?? idle;
  return (
    <aside
      className="inspector"
      aria-label="属性"
      data-folded={folded || undefined}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button type="button" className="drawer-handle" aria-expanded={!folded} onClick={() => setFolded(!folded)}>
        {folded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        属性
      </button>
      {children}
    </aside>
  );
}
