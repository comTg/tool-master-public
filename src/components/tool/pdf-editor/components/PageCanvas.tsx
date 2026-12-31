import type { Bitmap, Rect } from "@/lib/pdf-editor/protocol";
import { useEffect, useLayoutEffect, useRef } from "react";
import { hideSignature, useEditor, useEditorState } from "../editor";

const MAX_PIXELS = 16e6;

export function draw(canvas: HTMLCanvasElement, bmp: Bitmap) {
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  if (bmp.width && bmp.height)
    canvas.getContext("2d")!.putImageData(new ImageData(bmp.data, bmp.width, bmp.height), 0, 0);
}

export function BitmapView({ bitmap, rect, zoom }: { bitmap: Bitmap; rect: Rect; zoom: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    draw(ref.current!, bitmap);
  }, [bitmap]);
  return (
    <canvas
      ref={ref}
      className="bitmap"
      style={{ left: rect.x * zoom, top: rect.y * zoom, width: rect.w * zoom, height: rect.h * zoom }}
    />
  );
}

/**
 * 页面底图。旧位图一直留着直到新的画好（缩放时被 CSS 拉伸）。
 * main 表示主画布：它按需抠掉正在编辑/拖动的对象，并回报画到了哪个版本。
 */
export function PageCanvas({
  pageKey,
  scale,
  priority,
  main,
}: { pageKey: string; scale: number; priority: number; main?: boolean }) {
  const editor = useEditor();
  const rev = useEditorState((s) => s.revs[pageKey] ?? 0);
  const hide = useEditorState((s) => (main ? hideSignature(s, pageKey) : ""));
  const canvas = useRef<HTMLCanvasElement>(null);
  const owner = useRef({}).current;
  const drawn = useRef<{ rev: number; hide: string; scale: number } | null>(null);
  const want = useRef({ rev, hide });
  want.current = { rev, hide };
  const shape = useEditorState((s) => {
    const p = s.doc?.pages.find((x) => x.key === pageKey);
    return p ? `${p.w}x${p.h}` : "";
  });
  const lastShape = useRef(shape);

  // 裁剪、旋转改了纸张形状：旧位图拉伸过来是变形的，宁可先留白
  useLayoutEffect(() => {
    if (lastShape.current === shape) return;
    lastShape.current = shape;
    drawn.current = null;
    if (canvas.current) canvas.current.width = canvas.current.height = 0;
  }, [shape]);

  useEffect(() => {
    const run = () =>
      editor.renders.request(owner, priority, async () => {
        const page = editor.indexOf(pageKey);
        const info = editor.page(pageKey);
        if (!info || !canvas.current) return;
        const capped = Math.min(scale, Math.sqrt(MAX_PIXELS / (info.w * info.h)));
        const bmp = await editor.kernel.call("render", {
          page,
          scale: capped,
          version: editor.s.doc!.version,
          ...(hide ? { hide: JSON.parse(hide) } : {}),
        });
        // 引擎比界面先走了一步：等改动落到界面上再画
        if (bmp.stale)
          return void editor.settled(pageKey).then(() => {
            if (canvas.current && want.current.rev === rev && want.current.hide === hide) run();
          });
        // 期间文档或要抠掉的对象变了，这张就过期了
        if (!canvas.current || want.current.rev !== rev || want.current.hide !== hide) return;
        draw(canvas.current, bmp);
        drawn.current = { rev, hide, scale };
        if (main) editor.onDrawn(pageKey, rev, hide);
      });
    const d = drawn.current;
    if (d && d.rev === rev && d.hide === hide) {
      if (d.scale === scale) return;
      const timer = setTimeout(run, 140);
      return () => clearTimeout(timer);
    }
    run();
  }, [rev, hide, scale, pageKey, shape]);

  useEffect(
    () => () => {
      editor.renders.cancel(owner);
      drawn.current = null;
      if (main) editor.forgetPage(pageKey);
    },
    [pageKey],
  );

  return <canvas ref={canvas} className="page-bitmap" width={0} height={0} />;
}
