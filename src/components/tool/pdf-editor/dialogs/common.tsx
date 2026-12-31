import type { RGB } from "@/lib/pdf-editor/protocol";
// 对话框的公共外壳与表单零件。
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditor, useEditorState } from "../editor";
import "./dialogs.css";

export function Shell({
  title,
  size = "md",
  children,
  foot,
  onFiles,
}: {
  title: string;
  size?: "sm" | "md" | "wide";
  children: React.ReactNode;
  foot?: React.ReactNode;
  /** 给了就接受拖入文件 */
  onFiles?: (files: File[]) => void;
}) {
  const editor = useEditor();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    // showModal 默认聚焦第一个可聚焦元素，也就是标题栏的关闭按钮；改为落到第一个可输入的地方
    d.querySelector<HTMLElement>(
      ".dlg-body :is(input:not([type=range], [type=color], [type=checkbox], [type=radio], [type=file]), textarea):not(:disabled)",
    )?.focus();
  }, []);
  // 拖放事件一律截住，否则 App 会把拖进对话框的 PDF 当新文档打开
  const drag = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragover") e.dataTransfer.dropEffect = onFiles ? "copy" : "none";
    if (e.type === "drop") onFiles?.([...e.dataTransfer.files]);
  };
  return (
    <dialog
      ref={ref}
      className={`dlg dlg-${size}`}
      aria-label={title}
      onClose={() => editor.closeDialog()}
      onKeyDown={(e) => e.stopPropagation()}
      onDragEnter={drag}
      onDragLeave={drag}
      onDragOver={drag}
      onDrop={drag}
    >
      <header className="dlg-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon"
          aria-label="关闭"
          title="关闭 (Esc)"
          onClick={() => editor.closeDialog()}
        >
          <X size={15} />
        </button>
      </header>
      <div className="dlg-body">{children}</div>
      {foot && <footer className="dlg-foot">{foot}</footer>}
    </dialog>
  );
}

/**
 * editor.act / ask 失败时只弹提示条，而提示条被模态框挡在下面。
 * 这里把它接过来显示在对话框里。
 */
export function useTask() {
  const editor = useEditor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(fn: () => Promise<T | undefined>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    const before = editor.s.toast?.id;
    const value = await fn();
    if (value === undefined) {
      const toast = editor.s.toast;
      if (toast && toast.id !== before && toast.kind === "error") {
        editor.dismissToast();
        setError(toast.text);
      }
    }
    setBusy(false);
    return value;
  };
  return { busy, error, setError, run };
}

export const Problem = ({ text }: { text: string | null }) => (
  <span className="dlg-error" role="alert">
    {text}
  </span>
);

export function Row({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <div className="dlg-row">
      <span>{label}</span>
      <div>{children}</div>
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="dlg-seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export const Check = ({
  label,
  checked,
  onChange,
  disabled,
}: { label: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => (
  <label className="dlg-check">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

/** 拖动时就回调，预览要实时跟着变 */
export function Range({
  label,
  value,
  min,
  max,
  step = 1,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="dlg-range">
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <output>{format(value)}</output>
    </div>
  );
}

export const hex = (c: RGB) =>
  "#" +
  c
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
const unhex = (h: string): RGB => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as RGB;

export function Colors({
  label,
  value,
  presets,
  onChange,
}: { label: string; value: RGB; presets: RGB[]; onChange: (c: RGB) => void }) {
  const current = hex(value);
  return (
    <div className="swatches" role="group" aria-label={label}>
      {presets.map((c) => (
        <button
          key={hex(c)}
          type="button"
          className={hex(c) === current ? "swatch active" : "swatch"}
          style={{ background: hex(c) }}
          aria-label={`${label} ${hex(c)}`}
          onClick={() => onChange(c)}
        />
      ))}
      <input
        type="color"
        className={presets.some((c) => hex(c) === current) ? "swatch custom" : "swatch custom active"}
        aria-label={`${label}：自定义`}
        title="自定义"
        value={current}
        onChange={(e) => onChange(unhex(e.target.value))}
      />
    </div>
  );
}

export const INKS: RGB[] = [
  [0.08, 0.09, 0.11],
  [0.5, 0.52, 0.55],
  [0.86, 0.18, 0.16],
  [0.1, 0.25, 0.85],
  [0.1, 0.55, 0.3],
  [1, 1, 1],
];

// ---------------------------------------------------------------- 页面范围

export type RangeMode = "all" | "current" | "picked" | "custom";

/** "1-3,5" → [0,1,2,4]；写错或超出页数返回 null */
export function parsePages(text: string, count: number): number[] | null {
  const out = new Set<number>();
  for (const part of text.split(/[,，、;；\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:[-–~～](\d+))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]);
    const b = Number(m[2] ?? m[1]);
    if (Math.min(a, b) < 1 || Math.max(a, b) > count) return null;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i - 1);
  }
  return out.size ? [...out].sort((x, y) => x - y) : null;
}

export function usePageRange(preset?: number[]) {
  const editor = useEditor();
  const total = useEditorState((s) => s.doc?.pages.length ?? 0);
  const current = useEditorState((s) => s.current);
  const [picked] = useState(() =>
    preset?.length
      ? preset
      : editor.s.pageSel
          .map((k) => editor.indexOf(k))
          .filter((i) => i >= 0)
          .sort((a, b) => a - b),
  );
  // 缩略图里点一下就会选中一页，单页选择不当作有意为之
  const [mode, setMode] = useState<RangeMode>(() => (preset?.length || picked.length > 1 ? "picked" : "all"));
  const [text, setText] = useState("");
  const pages =
    mode === "all"
      ? Array.from({ length: total }, (_, i) => i)
      : mode === "current"
        ? [current]
        : mode === "picked"
          ? picked
          : parsePages(text, total);

  const options: [RangeMode, string][] = [
    ["all", "全部"],
    ["current", "当前页"],
    ...(picked.length ? [["picked", `所选 ${picked.length}`] as [RangeMode, string]] : []),
    ["custom", "自定义"],
  ];
  const node = (
    <div className="dlg-pages">
      <Segmented label="页面范围" value={mode} options={options} onChange={setMode} />
      {mode === "custom" && (
        <input
          autoFocus
          aria-label="页码范围"
          placeholder={`1-3,5（共 ${total} 页）`}
          aria-invalid={!!text && !pages}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}
    </div>
  );
  return { mode, pages: pages?.length ? pages : null, all: mode === "all", node };
}

// ---------------------------------------------------------------- 其他

export const baseName = (name: string) => (name || "document").replace(/\.pdf$/i, "");

export const fileSize = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
      : `${(n / 1048576).toFixed(n < 10485760 ? 2 : 1)} MB`;
