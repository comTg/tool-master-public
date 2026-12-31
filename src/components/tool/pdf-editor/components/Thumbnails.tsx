import type { PageInfo } from "@/lib/pdf-editor/protocol";
// 缩略图：多选与拖拽排序。
import { useEffect, useRef, useState } from "react";
import { useEditor, useEditorState } from "../editor";
import { PageCanvas } from "./PageCanvas";

const BOX = 104;

function Thumb({
  page,
  selected,
  current,
  onPointerDown,
}: { page: PageInfo; selected: boolean; current: boolean; onPointerDown: (e: React.PointerEvent) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { rootMargin: "200px" });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (current) ref.current!.scrollIntoView({ block: "nearest" });
  }, [current]);
  const k = BOX / Math.max(page.w, page.h);
  return (
    <div
      ref={ref}
      className="thumb"
      role="option"
      aria-selected={selected}
      aria-label={`第 ${page.index + 1} 页`}
      data-current={current}
      data-thumb={page.index}
      tabIndex={0}
      onPointerDown={onPointerDown}
    >
      <div className="thumb-paper" style={{ width: page.w * k, height: page.h * k }}>
        {seen && <PageCanvas pageKey={page.key} scale={k * (window.devicePixelRatio || 1)} priority={2} />}
      </div>
      <span>{page.index + 1}</span>
    </div>
  );
}

export function Thumbnails() {
  const editor = useEditor();
  const doc = useEditorState((s) => s.doc);
  const picked = useEditorState((s) => s.pageSel);
  const current = useEditorState((s) => s.current);
  const list = useRef<HTMLDivElement>(null);
  /** 拖拽中的插入点 0..n */
  const [drop, setDrop] = useState<number | null>(null);
  const anchor = useRef(0);
  const pages = doc?.pages ?? [];

  /** 跳到某页；窄屏下侧栏盖着画布，跳完收起来 */
  const jump = (index: number) => {
    editor.store.set({ pageSel: [] });
    editor.goToPage(index);
    const { narrow, sidebar } = editor.s;
    if (narrow) editor.store.set({ sidebar: { ...sidebar, open: false } });
  };
  // 手指按下可能是要滚动列表，抬起来没挪动才算点按
  const tap = (page: PageInfo, e: React.PointerEvent) => {
    const { clientX, clientY } = e;
    const done = (ev: PointerEvent) => {
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", done);
      if (ev.type === "pointerup" && Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < 8) jump(page.index);
    };
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", done);
  };

  const down = (page: PageInfo) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (e.pointerType === "touch") return tap(page, e);
    e.preventDefault();
    void editor.commitText();
    editor.select(null);
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    let next: string[];
    if (e.shiftKey) {
      const [a, b] = [anchor.current, page.index].sort((x, y) => x - y);
      next = pages.slice(a, b + 1).map((p) => p.key);
    } else if (e.ctrlKey || e.metaKey) {
      next = picked.includes(page.key) ? picked.filter((k) => k !== page.key) : [...picked, page.key];
      anchor.current = page.index;
    } else {
      // 按在已选项上时先保留多选，方便整组拖走
      next = picked.includes(page.key) ? picked : [];
      anchor.current = page.index;
    }
    editor.store.set({ pageSel: next });
    const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey;
    const moving = next.includes(page.key) ? next : [page.key];
    const startY = e.clientY;
    const startX = e.clientX;
    let moved = false;
    let at: number | null = null;

    const insertAt = (y: number) => {
      const items = [...list.current!.querySelectorAll<HTMLElement>(".thumb")];
      const i = items.findIndex((el) => {
        const r = el.getBoundingClientRect();
        return y < r.top + r.height / 2;
      });
      return i < 0 ? items.length : i;
    };
    const move = (ev: PointerEvent) => {
      moved ||= Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4;
      if (!moved) return;
      const box = list.current!.getBoundingClientRect();
      if (ev.clientY < box.top + 30) list.current!.scrollTop -= 12;
      else if (ev.clientY > box.bottom - 30) list.current!.scrollTop += 12;
      at = insertAt(ev.clientY);
      setDrop(at);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDrop(null);
      if (ev.type === "pointercancel") return;
      if (moved && at !== null)
        editor.movePages(
          moving
            .map((k) => editor.indexOf(k))
            .filter((i) => i >= 0)
            .sort((a, b) => a - b),
          at,
        );
      // 单击只是跳转；留着选中会让水印之类的对话框悄悄只作用于这一页
      else if (plain) jump(page.index);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Delete" || e.key === "Backspace") void editor.deletePages();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a")
      editor.store.set({ pageSel: pages.map((p) => p.key) });
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const next = pages[current + (e.key === "ArrowUp" ? -1 : 1)];
      if (next) {
        editor.store.set({ pageSel: [] });
        editor.goToPage(next.index);
        list.current!.querySelector<HTMLElement>(`[data-thumb="${next.index}"]`)?.focus();
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="thumb-list" ref={list} role="listbox" aria-label="页面" aria-multiselectable onKeyDown={onKeyDown}>
      {pages.map((p) => (
        <div
          key={p.key}
          className="thumb-slot"
          data-drop={
            drop === p.index ? "before" : drop === pages.length && p.index === pages.length - 1 ? "after" : undefined
          }
        >
          <Thumb page={p} selected={picked.includes(p.key)} current={p.index === current} onPointerDown={down(p)} />
        </div>
      ))}
    </div>
  );
}
