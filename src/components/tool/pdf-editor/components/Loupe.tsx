// 放大镜：指针周围 2.5 倍，直接向引擎要这一小块的高清渲染。
import { type RefObject, useEffect, useRef } from "react";
import { useEditor } from "../editor";
import { draw } from "./PageCanvas";

const SIZE = 220;
const FACTOR = 2.5;

export function Loupe({ scroller }: { scroller: RefObject<HTMLDivElement | null> }) {
  const editor = useEditor();
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = scroller.current!;
    const lens = ref.current!;
    let busy = false;
    let next: { page: number; x: number; y: number } | null = null;
    const pump = async () => {
      if (busy || !next) return;
      busy = true;
      const { page, x, y } = next;
      next = null;
      const zoom = editor.s.zoom * FACTOR;
      const span = SIZE / zoom;
      try {
        const bitmap = await editor.kernel.call("render", {
          page,
          scale: zoom * (window.devicePixelRatio || 1),
          clip: { x: x - span / 2, y: y - span / 2, w: span, h: span },
        });
        draw(lens, bitmap);
      } catch (e) {
        console.error("loupe", e);
      }
      busy = false;
      void pump();
    };
    const move = (e: PointerEvent) => {
      const el = (e.target as Element).closest<HTMLElement>(".page");
      lens.hidden = !el;
      if (!el) return;
      lens.style.left = `${e.clientX - SIZE / 2}px`;
      lens.style.top = `${e.clientY - SIZE / 2}px`;
      const r = el.getBoundingClientRect();
      next = {
        page: Number(el.dataset.page),
        x: (e.clientX - r.left) / editor.s.zoom,
        y: (e.clientY - r.top) / editor.s.zoom,
      };
      void pump();
    };
    const leave = () => {
      lens.hidden = true;
    };
    root.addEventListener("pointermove", move);
    root.addEventListener("pointerleave", leave);
    return () => {
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", leave);
    };
  }, []);

  return <canvas ref={ref} className="loupe" style={{ width: SIZE, height: SIZE }} hidden />;
}
