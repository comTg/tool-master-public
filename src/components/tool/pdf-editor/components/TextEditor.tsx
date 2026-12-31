import type { Point } from "@/lib/pdf-editor/protocol";
// 就地文字编辑：隐藏的 textarea 收键盘与输入法，光标、选区、下划线都按 lines[].xs 自己画。
import { useLayoutEffect, useRef } from "react";
import { hideSignature, useEditor, useEditorState } from "../editor";
import { pointOn, track } from "../interaction";
import type { Session } from "../model";
import {
  type Affinity,
  caretAt,
  hitLine,
  hitText,
  lineAt,
  optimisticCaret,
  paragraphAt,
  rangeRects,
  toLocal,
  wordAt,
} from "../textGeom";
import { BitmapView } from "./PageCanvas";

export const focusText = () => document.querySelector<HTMLTextAreaElement>(".te-input")?.focus({ preventScroll: true });

const focusOf = (ta: HTMLTextAreaElement): [number, number] =>
  ta.selectionDirection === "backward" ? [ta.selectionEnd, ta.selectionStart] : [ta.selectionStart, ta.selectionEnd];

function select(ta: HTMLTextAreaElement, anchor: number, focus: number) {
  ta.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? "backward" : "forward");
}

export function TextEditor({ session, pageKey }: { session: Session; pageKey: string }) {
  const editor = useEditor();
  const zoom = useEditorState((s) => s.zoom);
  // 底图抠掉原文之后才叠预览，否则会重影
  const ready = useEditorState(
    (s) =>
      session.block === null ||
      (s.drawn[pageKey]?.hide === hideSignature(s, pageKey) && s.drawn[pageKey]?.rev === s.revs[pageKey]),
  );
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  /** 每次输入法组合递增；上屏那次 input 可能晚于 compositionend，所以结束后再清零 */
  const group = useRef({ id: 0, on: false });
  /** 上下移动时记住的目标 x */
  const goal = useRef<number | null>(null);
  // pointerdown 不带点击次数，自己数
  const clicks = useRef({ at: 0, x: 0, y: 0, n: 0 });
  const { model, text, anchor, focus, affinity, offset, composeStart } = session;
  const { frame } = model;
  const caret = optimisticCaret(model, text, focus, affinity);

  useLayoutEffect(() => {
    const ta = input.current!;
    ta.focus({ preventScroll: true });
    select(ta, anchor, focus);
  }, [session.opened]);

  useLayoutEffect(() => {
    const ta = input.current!;
    if (composing.current) return;
    if (ta.value !== text) {
      ta.value = text;
      select(ta, anchor, focus);
    }
  }, [text, anchor, focus]);

  const sync = () => {
    const ta = input.current!;
    if (ta.value !== editor.s.session?.text) return;
    const [a, f] = focusOf(ta);
    editor.textSelect(a, f);
  };

  const move = (index: number, extend: boolean, aff: Affinity) => {
    const ta = input.current!;
    const a = extend ? focusOf(ta)[0] : index;
    select(ta, a, index);
    editor.textSelect(a, index, aff);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    if (mod) {
      const k = key.toLowerCase();
      if (k === "z" || k === "y") {
        e.preventDefault();
        return k === "y" || e.shiftKey ? void editor.redo() : void editor.undo();
      }
      if (k === "s") {
        e.preventDefault();
        return void editor.exportPdf();
      }
      const toggle = k === "b" ? "bold" : k === "i" ? "italic" : k === "u" ? "underline" : null;
      if (toggle) {
        e.preventDefault();
        const at = Math.min(anchor, focus);
        const run = model.runs.find((r) => at >= r.start && at < r.end) ?? model.runs.at(-1);
        return editor.textStyle({ [toggle]: !(session.pending?.[toggle] ?? run?.style[toggle]) });
      }
    }
    if (key === "Escape") {
      e.preventDefault();
      return void editor.commitText();
    }
    if (key === "Tab" || key === "PageUp" || key === "PageDown") return e.preventDefault();
    const here = focusOf(input.current!)[1];
    if (key === "ArrowUp" || key === "ArrowDown") {
      e.preventDefault();
      const line = lineAt(model, here, affinity);
      const next = line + (key === "ArrowUp" ? -1 : 1);
      goal.current ??= caretAt(model, here, affinity).x;
      if (next < 0 || next >= model.lines.length)
        return move(key === "ArrowUp" ? 0 : text.length, e.shiftKey, key === "ArrowUp" ? "down" : "up");
      const hit = hitLine(model, next, goal.current);
      return move(hit.index, e.shiftKey, hit.affinity);
    }
    goal.current = null;
    if (key === "Home" || key === "End") {
      e.preventDefault();
      const home = key === "Home";
      if (mod) return move(home ? 0 : text.length, e.shiftKey, home ? "down" : "up");
      const l = model.lines[lineAt(model, here, affinity)];
      if (l) move(home ? l.start : l.end, e.shiftKey, home ? "down" : "up");
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    const page = (e.currentTarget as Element).closest(".page")!;
    const locate = (p: Point) => hitText(model, ...toLocal(model, p));
    const hit = locate(pointOn(editor, page, e));
    const ta = input.current!;
    ta.focus({ preventScroll: true });
    goal.current = null;
    const last = clicks.current;
    const again = e.timeStamp - last.at < 500 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 5;
    clicks.current = { at: e.timeStamp, x: e.clientX, y: e.clientY, n: again ? last.n + 1 : 1 };
    const unit = clicks.current.n === 2 ? wordAt : clicks.current.n >= 3 ? paragraphAt : null;
    const [u0, u1] = unit ? unit(text, hit.index) : [hit.index, hit.index];
    const start = e.shiftKey ? focusOf(ta)[0] : u0;
    const end = e.shiftKey ? hit.index : u1;
    select(ta, start, end);
    editor.textSelect(start, end, hit.affinity);
    track(editor, page, e, {
      move(q, _ev, moved) {
        if (!moved) return;
        const h = locate(q);
        let a = start;
        let f = h.index;
        if (unit) {
          const [s0, s1] = unit(text, h.index);
          a = h.index < u0 ? u1 : u0;
          f = h.index < u0 ? s0 : s1;
        }
        select(ta, a, f);
        editor.textSelect(a, f, h.affinity);
      },
    });
  };

  /** 边框拖动：移动整个框，或从左右两边改宽度 */
  const frameDrag = (side: "move" | "left" | "right") => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    const page = (e.currentTarget as Element).closest(".page")!;
    const p0 = pointOn(editor, page, e);
    const c = Math.cos(frame.angle);
    const s = Math.sin(frame.angle);
    const change = (q: Point) => {
      const dx = q[0] - p0[0];
      const dy = q[1] - p0[1];
      if (side === "move") return { dx, dy, width: undefined };
      const along = dx * c + dy * s;
      const width = Math.max(model.lines[0]?.size ?? 12, model.width + (side === "right" ? along : -along));
      const shift = side === "left" ? model.width - width : 0;
      return { dx: shift * c, dy: shift * s, width };
    };
    track(editor, page, e, {
      move(q, _ev, moved) {
        if (!moved) return;
        const d = change(q);
        if (side === "move") editor.textOffset([d.dx, d.dy]);
      },
      up(q, _ev, moved) {
        focusText();
        if (!moved) return;
        const d = change(q);
        editor.moveTextFrame(d.dx, d.dy, d.width);
      },
      cancel() {
        editor.textOffset([0, 0]);
      },
    });
  };

  const px = (r: { x: number; y: number; w: number; h: number }) => ({
    left: r.x * zoom,
    top: r.y * zoom,
    width: r.w * zoom,
    height: r.h * zoom,
  });
  const composition = composeStart === null ? [] : rangeRects(model, composeStart, Math.max(composeStart, focus));
  const w = Math.max(model.width, 4);
  const h = model.height;

  return (
    <div className="te" data-ready={ready}>
      {ready && model.preview && (
        <div className="te-preview" style={{ transform: `translate(${offset[0] * zoom}px, ${offset[1] * zoom}px)` }}>
          <BitmapView bitmap={model.preview.bitmap} rect={model.preview.rect} zoom={zoom} />
        </div>
      )}
      <div
        className="te-frame"
        style={{
          left: (frame.x + offset[0]) * zoom,
          top: (frame.y + offset[1]) * zoom,
          width: w * zoom,
          height: h * zoom,
          transform: `rotate(${frame.angle}rad)`,
        }}
      >
        <div className="te-hit" onPointerDown={onPointerDown} />
        {rangeRects(model, anchor, focus).map((r, i) => (
          <div key={i} className="te-selection" style={px(r)} />
        ))}
        {composition.map((r, i) => (
          <div key={i} className="te-composition" style={px(r)} />
        ))}
        <div className="te-border top" onPointerDown={frameDrag("move")} />
        <div className="te-border bottom" onPointerDown={frameDrag("move")} />
        <div className="te-border left" onPointerDown={frameDrag("move")} />
        <div className="te-border right" onPointerDown={frameDrag("move")} />
        <div className="te-width left" title="宽度" onPointerDown={frameDrag("left")} />
        <div className="te-width right" title="宽度" onPointerDown={frameDrag("right")} />
        {anchor === focus && (
          <div
            key={`${focus}:${text.length}`}
            className="te-caret"
            style={{ left: caret.x * zoom, top: caret.top * zoom, height: caret.height * zoom }}
          />
        )}
        <textarea
          ref={input}
          className="te-input"
          aria-label="编辑文字"
          defaultValue={text}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          style={{
            left: caret.x * zoom,
            top: caret.top * zoom,
            height: caret.height * zoom,
            fontSize: (model.lines[caret.line]?.size ?? 14) * zoom,
            lineHeight: `${caret.height * zoom}px`,
          }}
          onInput={(e) => {
            const ta = e.currentTarget;
            const prev: [number, number] = [Math.min(anchor, focus), Math.max(anchor, focus)];
            goal.current = null;
            editor.textInput(
              ta.value,
              ...focusOf(ta),
              composing.current ? undefined : prev,
              group.current.on ? group.current.id : undefined,
            );
          }}
          onSelect={sync}
          onKeyUp={sync}
          onKeyDown={onKeyDown}
          onCompositionStart={(e) => {
            composing.current = true;
            group.current = { id: group.current.id + 1, on: true };
            editor.textCompose(e.currentTarget.selectionStart);
          }}
          onCompositionEnd={() => {
            composing.current = false;
            setTimeout(() => {
              if (!composing.current) group.current.on = false;
            }, 0);
            editor.textCompose(null);
          }}
          onBeforeInput={(e) => {
            const type = (e.nativeEvent as InputEvent).inputType;
            if (type === "historyUndo" || type === "historyRedo") e.preventDefault();
          }}
        />
      </div>
    </div>
  );
}
