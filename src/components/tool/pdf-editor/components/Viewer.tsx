// 画布：连续 / 单页 / 双页；只给视口附近的页挂内容；缩放以指针为锚点。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEditor, useEditorState } from "../editor";
import { PX_PER_PT } from "../model";
import { Loupe } from "./Loupe";
import { PageView } from "./PageView";

export const MIN_ZOOM = 0.2,
  MAX_ZOOM = 8;
const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

interface Anchor {
  page: number;
  x: number;
  y: number;
  cx: number;
  cy: number;
}

export function Viewer() {
  const editor = useEditor();
  const doc = useEditorState((s) => s.doc);
  const zoom = useEditorState((s) => s.zoom);
  const fit = useEditorState((s) => s.fit);
  const scrollTo = useEditorState((s) => s.scrollTo);
  const tool = useEditorState((s) => s.tool);
  const view = useEditorState((s) => s.view);
  const night = useEditorState((s) => s.night);
  const loupe = useEditorState((s) => s.loupe);
  const current = useEditorState((s) => s.current);
  const spaceHand = useEditorState((s) => s.spaceHand);
  const scroller = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState<Set<number>>(() => new Set([0]));
  const anchor = useRef<Anchor | null>(null);
  const lastZoom = useRef(zoom);
  const flipped = useRef(0);
  /** 跳转后停在的位置；用户自己滚开之前，当前页就是跳转的目标，不按可见面积重算 */
  const held = useRef<number | null>(null);
  const single = view === "single";
  const shown = !doc ? [] : single ? doc.pages.slice(current, current + 1) : doc.pages;
  const hand = tool === "hand" || spaceHand;

  const pageEls = () => [...scroller.current!.querySelectorAll<HTMLElement>(".page")];
  const pageEl = (i: number) => scroller.current!.querySelector<HTMLElement>(`.page[data-page="${i}"]`);

  /** 记住屏幕上某点对应的页面坐标，缩放后把它挪回原处 */
  const anchorAt = (cx: number, cy: number): Anchor | null => {
    let best: HTMLElement | null = null;
    let dist = Number.POSITIVE_INFINITY;
    for (const el of pageEls()) {
      const r = el.getBoundingClientRect();
      const d = Math.max(r.top - cy, cy - r.bottom, 0) + Math.max(r.left - cx, cx - r.right, 0);
      if (d < dist) {
        dist = d;
        best = el;
      }
    }
    if (!best) return null;
    const r = best.getBoundingClientRect();
    return {
      page: Number(best.dataset.page),
      x: (cx - r.left) / editor.s.zoom,
      y: (cy - r.top) / editor.s.zoom,
      cx,
      cy,
    };
  };

  // 换版面或从网格视图切回来时停在当前页；要赶在滚动事件之前，否则当前页已经被改掉
  useLayoutEffect(() => {
    const el = pageEl(editor.s.current);
    if (el) scroller.current!.scrollTop = Math.max(0, el.offsetTop - 16);
    held.current = scroller.current!.scrollTop;
  }, [view]);

  useLayoutEffect(() => {
    if (lastZoom.current === zoom) return;
    lastZoom.current = zoom;
    const a = anchor.current;
    anchor.current = null;
    const el = a && pageEl(a.page);
    if (!a || !el) return;
    const r = el.getBoundingClientRect();
    scroller.current!.scrollLeft += r.left + a.x * zoom - a.cx;
    scroller.current!.scrollTop += r.top + a.y * zoom - a.cy;
    if (held.current !== null) held.current = scroller.current!.scrollTop;
  }, [zoom]);

  useEffect(() => {
    const el = scroller.current!;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const next = clampZoom(editor.s.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.004));
        anchor.current = anchorAt(e.clientX, e.clientY);
        editor.store.set({ zoom: next, fit: false });
        return;
      }
      if (editor.s.view !== "single" || !editor.s.doc) return;
      // 单页模式：滚到头再滚就翻页
      const down = e.deltaY > 0;
      const edge = down ? el.scrollTop + el.clientHeight >= el.scrollHeight - 2 : el.scrollTop <= 1;
      const next = editor.s.current + (down ? 1 : -1);
      if (!edge || !e.deltaY || next < 0 || next >= editor.s.doc.pages.length) return;
      e.preventDefault();
      if (e.timeStamp - flipped.current < 350) return;
      flipped.current = e.timeStamp;
      editor.store.set({ current: next });
      requestAnimationFrame(() => {
        el.scrollTop = down ? 0 : el.scrollHeight;
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    editor.viewCenter = () => {
      const r = el.getBoundingClientRect();
      const a = anchorAt(r.left + r.width / 2, r.top + r.height / 2);
      const page = a && editor.s.doc?.pages[a.page];
      return page
        ? { key: page.key, point: [Math.max(0, Math.min(page.w, a.x)), Math.max(0, Math.min(page.h, a.y))] }
        : null;
    };
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // 触屏双指：平移并以两指中点缩放（页面上单指可能在画东西，浏览器自带的手势关掉了）
  useEffect(() => {
    const el = scroller.current!;
    let last: { x: number; y: number; d: number } | null = null;
    const read = ([a, b]: TouchList | Touch[]) => ({
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
      d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
    });
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      last = read(e.touches);
      // 第一根手指已经开始的手势作废
      window.dispatchEvent(new PointerEvent("pointercancel"));
    };
    const move = (e: TouchEvent) => {
      if (!last || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const now = read(e.touches);
      el.scrollLeft -= now.x - last.x;
      el.scrollTop -= now.y - last.y;
      const ratio = now.d / last.d;
      if (Math.abs(ratio - 1) > 0.01) {
        anchor.current = anchorAt(now.x, now.y);
        editor.store.set({ zoom: clampZoom(editor.s.zoom * ratio), fit: false });
        last = now;
      } else last = { x: now.x, y: now.y, d: last.d };
    };
    const end = () => {
      last = null;
    };
    el.addEventListener("touchstart", start, { passive: false });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, []);

  // 适合宽度
  useEffect(() => {
    const el = scroller.current!;
    if (!fit || !doc) return;
    const apply = () => {
      const widest = Math.max(...editor.s.doc!.pages.map((p) => p.w));
      const columns = editor.s.view === "spread" ? 2 : 1;
      // 页面两侧的留白，窄屏下收紧（见 styles.css）
      const margin = editor.s.narrow ? 16 : 48;
      const next = clampZoom(
        Math.min((el.clientWidth - margin - (columns - 1) * 16) / (widest * columns), PX_PER_PT * 1.5),
      );
      if (next > 0 && Math.abs(next - editor.s.zoom) > 0.001) {
        const r = el.getBoundingClientRect();
        anchor.current = anchorAt(r.left + r.width / 2, r.top + 40);
        editor.store.set({ zoom: next });
      }
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fit, doc?.pages, view]);

  useEffect(() => {
    const root = scroller.current!;
    const visible = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.page);
          if (e.isIntersecting) visible.add(i);
          else visible.delete(i);
        }
        setNear(new Set(visible));
      },
      { root, rootMargin: "600px 0px" },
    );
    for (const el of pageEls()) observer.observe(el);
    return () => observer.disconnect();
  }, [doc?.pages, view, single && current]);

  useEffect(() => {
    if (!scrollTo) return;
    const el = pageEl(scrollTo.page);
    const root = scroller.current!;
    if (!el) return;
    const top = el.offsetTop + (scrollTo.rect ? scrollTo.rect.y * editor.s.zoom - root.clientHeight / 3 : -16);
    root.scrollTop = Math.max(0, top);
    held.current = root.scrollTop;
  }, [scrollTo?.nonce]);

  // 预览位图跟上缩放
  useEffect(() => {
    if (!editor.s.session) return;
    const timer = setTimeout(() => editor.refreshPreview(), 200);
    return () => clearTimeout(timer);
  }, [zoom]);

  const onScroll = () => {
    if (single) return;
    const root = scroller.current!;
    if (held.current !== null && Math.abs(root.scrollTop - held.current) < 2) return;
    held.current = null;
    // 露出比例最大的那页；几页都完整可见时取最靠前的
    const r = root.getBoundingClientRect();
    let current = editor.s.current;
    let best = 0;
    for (const el of pageEls()) {
      const b = el.getBoundingClientRect();
      const shown = (Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top)) / Math.min(b.height, r.height);
      if (shown > best + 0.01) {
        best = shown;
        current = Number(el.dataset.page);
      }
    }
    if (current !== editor.s.current) editor.store.set({ current });
  };

  /** 抓手：拖动画布本身，页面上的工具收不到这次按下 */
  const pan = (e: React.PointerEvent) => {
    // 手指滚动交给浏览器
    if (!hand || e.button !== 0 || e.pointerType === "touch") return;
    e.preventDefault();
    e.stopPropagation();
    const el = scroller.current!;
    const from = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.dataset.panning = "true";
    const move = (ev: PointerEvent) => {
      el.scrollLeft = from.left - (ev.clientX - from.x);
      el.scrollTop = from.top - (ev.clientY - from.y);
    };
    const up = () => {
      delete el.dataset.panning;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  return (
    <>
      <div
        className="viewer"
        ref={scroller}
        data-tool={tool}
        data-view={view}
        data-night={night || undefined}
        data-hand={hand || undefined}
        onScroll={onScroll}
        onPointerDownCapture={pan}
        onPointerDown={(e) => {
          // 点在纸外：提交编辑、取消选择
          if (e.target !== e.currentTarget && !(e.target as Element).classList.contains("pages")) return;
          if (e.clientX - e.currentTarget.getBoundingClientRect().left >= e.currentTarget.clientWidth) return;
          editor.commitInline();
          void editor.commitText();
          editor.select(null);
          editor.store.set({ textSel: null });
        }}
      >
        <div className="pages">
          {shown.map((p) => (
            <PageView key={p.key} page={p} near={single || near.has(p.index)} />
          ))}
        </div>
      </div>
      {loupe && <Loupe scroller={scroller} />}
    </>
  );
}
