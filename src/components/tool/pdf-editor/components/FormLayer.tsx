import type { WidgetInfo } from "@/lib/pdf-editor/protocol";
// 直接在页面上填表。控件平时透明（外观由底图渲染），聚焦时才显示值。
import { useState } from "react";
import { useEditor, useEditorState } from "../editor";

function TextField({ widget, pageKey, zoom }: { widget: WidgetInfo; pageKey: string; zoom: number }) {
  const editor = useEditor();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== widget.value) editor.setWidget(pageKey, widget.id, draft);
    setDraft(null);
  };
  const props = {
    className: "field",
    "aria-label": widget.name,
    "aria-required": widget.required,
    readOnly: widget.readOnly,
    spellCheck: false,
    value: draft ?? widget.value,
    // 离开页面时据此判断有没有没提交的输入
    "data-value": widget.value,
    style: { fontSize: Math.min(widget.rect.h * 0.65, 12) * zoom },
    onFocus: () => {
      if (editor.s.session) void editor.commitText();
      setDraft(widget.value);
    },
    onBlur: commit,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(e.target.value),
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape") {
        setDraft(widget.value);
        const el = e.currentTarget;
        requestAnimationFrame(() => el.blur());
      } else if (e.key === "Enter" && (!widget.multiline || e.ctrlKey)) e.currentTarget.blur();
    },
  };
  return widget.multiline ? <textarea {...props} /> : <input {...props} />;
}

function Control({ widget, pageKey, zoom }: { widget: WidgetInfo; pageKey: string; zoom: number }) {
  const locked = useEditorState((s) => !!s.doc?.security?.locked);
  const w = locked ? { ...widget, readOnly: true } : widget;
  const editor = useEditor();
  const set = (value: string) => editor.setWidget(pageKey, w.id, value);
  switch (w.type) {
    case "text":
    case "barcode":
      return <TextField widget={w} pageKey={pageKey} zoom={zoom} />;
    case "date":
      return (
        <input
          type="date"
          aria-label={w.name}
          value={/^\d{4}-\d{2}-\d{2}$/.test(w.value) ? w.value : ""}
          disabled={w.readOnly}
          style={{ fontSize: Math.min(w.rect.h * 0.65, 12) * zoom }}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => e.currentTarget.showPicker?.()}
          onChange={(e) => set(e.target.value)}
        />
      );
    case "checkbox":
    case "radio":
      return (
        <button
          type="button"
          role={w.type}
          aria-label={w.name}
          aria-checked={w.value === w.on}
          disabled={w.readOnly}
          onClick={() => set(w.type === "checkbox" && w.value === w.on ? "Off" : (w.on ?? "Yes"))}
        />
      );
    case "choice":
    case "list":
      return (
        <select
          aria-label={w.name}
          value={w.value}
          disabled={w.readOnly}
          size={w.type === "list" ? Math.max(2, w.options?.length ?? 2) : undefined}
          style={
            w.type === "list"
              ? { fontSize: Math.min(11, (w.rect.h / Math.max(3, w.options?.length ?? 3)) * 0.7) * zoom }
              : undefined
          }
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => set(e.target.value)}
        >
          {!w.options?.some((o) => o.value === w.value) && <option value={w.value}>{w.value}</option>}
          {w.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "photo":
      return (
        <button
          type="button"
          aria-label={w.name}
          title="选择图片"
          disabled={w.readOnly}
          onClick={() => editor.widgetPhoto(pageKey, w.id)}
        />
      );
    case "signature":
      return w.signed || locked ? null : (
        <button
          type="button"
          aria-label={w.name}
          title="签名"
          onClick={() => editor.openDialog({ type: "sign", field: w.id, page: editor.indexOf(pageKey) })}
        />
      );
    default:
      return null;
  }
}

const INTERACTIVE = new Set(["select", "edit", "preview"]);

export function FormLayer({ pageKey }: { pageKey: string }) {
  const zoom = useEditorState((s) => s.zoom);
  const tool = useEditorState((s) => s.tool);
  const content = useEditorState((s) => s.contents[pageKey]);
  if (!INTERACTIVE.has(tool) || !content) return null;
  return (
    <>
      {content.data.widgets.map((w) => {
        if (w.type === "button" || (w.type === "signature" && w.signed)) return null;
        const style = { left: w.rect.x * zoom, top: w.rect.y * zoom, width: w.rect.w * zoom, height: w.rect.h * zoom };
        return (
          <div
            key={w.id}
            className={`widget ${w.type === "barcode" ? "text" : w.type}`}
            data-required={w.required || undefined}
            style={style}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <Control widget={w} pageKey={pageKey} zoom={zoom} />
          </div>
        );
      })}
    </>
  );
}
