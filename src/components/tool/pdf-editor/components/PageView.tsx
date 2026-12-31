import type { PageInfo, Point, Rect } from "@/lib/pdf-editor/protocol";
import { memo, useEffect, useMemo, useState } from "react";
import { hideSignature, useEditor, useEditorState } from "../editor";
import { inRect } from "../geom";
import { type Layer, itemAt, pageDoubleClick, pagePointerDown, pointOn } from "../interaction";
import { type Item, hitTest } from "../items";
import type { Draft, Ghost } from "../model";
import { isFieldTool } from "../tools";
import { FormLayer } from "./FormLayer";
import { InlineInput } from "./InlineInput";
import { DraftShape, Overlay } from "./Overlay";
import { BitmapView, PageCanvas } from "./PageCanvas";
import { TextEditor } from "./TextEditor";

const cssMatrix = (m: number[], zoom: number) =>
  `matrix(${m[0]},${m[1]},${m[2]},${m[3]},${m[4] * zoom},${m[5] * zoom})`;

function GhostLayer({ ghost, page, zoom }: { ghost: Ghost; page: PageInfo; zoom: number }) {
  if (ghost.float) {
    return (
      <div className="float" style={ghost.float.m && { transform: cssMatrix(ghost.float.m, zoom) }}>
        <BitmapView bitmap={ghost.float.bitmap} rect={ghost.float.rect} zoom={zoom} />
      </div>
    );
  }
  return ghost.draft ? (
    <svg className="overlay passive" viewBox={`0 0 ${page.w} ${page.h}`}>
      <DraftShape draft={ghost.draft} />
    </svg>
  ) : null;
}

function DragFloat({ pageKey, zoom }: { pageKey: string; zoom: number }) {
  const drag = useEditorState((s) => (s.drag?.key === pageKey ? s.drag : null));
  // 底图抠掉原对象之后浮层才出现
  const ready = useEditorState((s) => s.drawn[pageKey]?.hide === hideSignature(s, pageKey));
  if (!drag?.float || !ready) return null;
  return (
    <div className="float" style={{ transform: cssMatrix(drag.delta, zoom) }}>
      <BitmapView bitmap={drag.float.bitmap} rect={drag.float.rect} zoom={zoom} />
    </div>
  );
}

export const PageView = memo(function PageView({ page, near }: { page: PageInfo; near: boolean }) {
  const editor = useEditor();
  const zoom = useEditorState((s) => s.zoom);
  const tool = useEditorState((s) => s.tool);
  const version = useEditorState((s) => s.doc?.version);
  const session = useEditorState((s) => (s.session?.key === page.key ? s.session : null));
  const allGhosts = useEditorState((s) => s.ghosts);
  const ghosts = useMemo(() => allGhosts.filter((g) => g.key === page.key), [allGhosts, page.key]);
  const [hover, setHover] = useState<Item | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [pointer, setPointer] = useState<Point | null>(null);
  const inline = useEditorState((s) => (s.inline?.key === page.key ? s.inline : null));
  const layer = useMemo<Layer>(() => ({ setDraft, setMarquee }), []);
  const dpr = window.devicePixelRatio || 1;

  useEffect(() => {
    setHover(null);
    if (near) void editor.ensureContent(page.key);
  }, [near, version, page.key, tool]);

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const p = pointOn(editor, el, e);
    // 光标跟随类的工具需要指针位置
    if (tool === "eraser" || tool === "stamp") setPointer(p);
    if (editor.s.path?.key === page.key) editor.hoverPath(p);
    const hoverable =
      tool === "edit" ||
      tool === "select" ||
      tool === "pick" ||
      tool === "text" ||
      tool === "link-edit" ||
      isFieldTool(tool);
    if (e.buttons || !hoverable) return setHover(null);
    let item = itemAt(editor, page.key, p);
    if (tool === "text") {
      const content = editor.fresh(page.key);
      item = content ? hitTest({ ...content, annots: [], objects: [] }, p, 4 / zoom) : null;
    }
    setHover(item);
    const link =
      tool === "select" && editor.fresh(page.key)?.annots.some((a) => a.type === "link" && inRect(a.rect, p));
    el.dataset.hover = item?.kind === "block" && item.block.editable ? "text" : item ? "move" : link ? "link" : "";
  };

  return (
    <div
      className="page"
      data-page={page.index}
      data-tool={tool}
      style={{ width: page.w * zoom, height: page.h * zoom }}
      onPointerDown={(e) => {
        setHover(null);
        pagePointerDown(editor, page.key, e, layer);
      }}
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        setHover(null);
        setPointer(null);
      }}
      onDoubleClick={(e) => pageDoubleClick(editor, page.key, e)}
    >
      {near && (
        <>
          <PageCanvas pageKey={page.key} scale={zoom * dpr} priority={0} main />
          {ghosts.map((g) => (
            <GhostLayer key={g.id} ghost={g} page={page} zoom={zoom} />
          ))}
          <DragFloat pageKey={page.key} zoom={zoom} />
          <Overlay page={page} hover={hover} draft={draft} marquee={marquee} pointer={pointer} />
          <FormLayer pageKey={page.key} />
          {session && <TextEditor session={session} pageKey={page.key} />}
          {inline && <InlineInput inline={inline} />}
        </>
      )}
    </div>
  );
});
