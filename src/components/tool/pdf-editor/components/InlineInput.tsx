// 页面上的就地输入：文本框/引线标注是一个贴在外框上的 textarea，替换与插入符是插入点下方的小输入框。
import { useLayoutEffect, useRef } from "react";
import { useEditor, useEditorState } from "../editor";
import type { Inline } from "../model";
import { css } from "./Overlay";

export function InlineInput({ inline }: { inline: Inline }) {
  const editor = useEditor();
  const zoom = useEditorState((s) => s.zoom);
  const style = useEditorState((s) => s.styles[inline.kind]);
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [inline.nonce]);

  const boxed = inline.kind === "freetext" || inline.kind === "callout";
  const { rect, rects } = inline;
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    // 校对修订：选中后直接按删除键就是删除线
    if (inline.kind === "proof" && !inline.text && (e.key === "Delete" || e.key === "Backspace") && rects) {
      e.preventDefault();
      return editor.strike(inline.key, rects);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      return boxed ? editor.commitInline() : editor.cancelInline();
    }
    if (e.key === "Enter" && (!boxed || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      editor.commitInline();
    }
  };
  const props = {
    ref,
    value: inline.text,
    spellCheck: false,
    onKeyDown,
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => editor.setInlineText(e.target.value),
  };
  if (boxed) {
    const size = style?.size ?? 12;
    return (
      <textarea
        {...props}
        className="inline-box"
        aria-label={inline.kind === "callout" ? "引线标注" : "文本框"}
        style={{
          left: rect.x * zoom,
          top: rect.y * zoom,
          width: rect.w * zoom,
          height: rect.h * zoom,
          fontSize: size * zoom,
          color: css(style?.color ?? [0, 0, 0]),
        }}
      />
    );
  }
  return (
    <>
      {rects?.map((r, i) => (
        <div
          key={i}
          className="inline-target"
          style={{ left: r.x * zoom, top: r.y * zoom, width: r.w * zoom, height: r.h * zoom }}
        />
      ))}
      {!rects && (
        <div
          className="inline-caret"
          style={{ left: (rect.x + rect.w / 2) * zoom, top: (rect.y - rect.h) * zoom, height: rect.h * 2 * zoom }}
        />
      )}
      <input
        {...props}
        className="inline-line"
        aria-label={inline.kind === "replace" || (inline.kind === "proof" && rects) ? "替换为" : "插入文字"}
        placeholder={rects ? "替换为" : "插入"}
        style={{ left: rect.x * zoom, top: (rect.y + rect.h) * zoom + 4 }}
      />
    </>
  );
}
