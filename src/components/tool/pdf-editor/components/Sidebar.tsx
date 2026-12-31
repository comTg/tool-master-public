import type { AnnotInfo, Attachment, OutlineItem } from "@/lib/pdf-editor/protocol";
// 左侧栏：缩略图、目录、批注列表、附件列表。
import {
  ChevronRight,
  Download,
  LayoutGrid,
  List,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useEditor, useEditorState } from "../editor";
import { download, pickFile } from "../files";
import type { SidePanel } from "../model";
import { css } from "./Overlay";
import { Thumbnails } from "./Thumbnails";
import { IconButton } from "./controls";

/** 随文档版本重新读取的列表；引擎报错就原样显示那句话 */
function useList<T>(load: () => Promise<T>) {
  const version = useEditorState((s) => s.doc?.version);
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    if (version === undefined) return setState({});
    let alive = true;
    load().then(
      (data) => alive && setState({ data }),
      (e) => alive && setState({ error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
  }, [version]);
  return state;
}

const Hint = ({ children }: { children: string }) => <p className="side-empty">{children}</p>;

function Node({ item, depth }: { item: OutlineItem; depth: number }) {
  const editor = useEditor();
  const [open, setOpen] = useState(depth < 1);
  return (
    <li role="treeitem" aria-expanded={item.children.length ? open : undefined}>
      <div className="outline-row" style={{ paddingLeft: 6 + depth * 14 }}>
        <button
          type="button"
          className="twist"
          aria-label={open ? "收起" : "展开"}
          style={{ visibility: item.children.length ? "visible" : "hidden" }}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight size={13} />
        </button>
        <button
          type="button"
          className="outline-title"
          title={item.title}
          disabled={item.page === null}
          style={{ fontWeight: item.bold ? 700 : undefined, fontStyle: item.italic ? "italic" : undefined }}
          onClick={() => {
            editor.goToPage(item.page!, item.y === undefined ? undefined : { x: 0, y: item.y, w: 1, h: 1 });
            const { narrow, sidebar } = editor.s;
            if (narrow) editor.store.set({ sidebar: { ...sidebar, open: false } });
          }}
        >
          {item.title}
        </button>
        {item.page !== null && <span className="outline-page">{item.page + 1}</span>}
      </div>
      {open && item.children.length > 0 && (
        <ul role="group">
          {item.children.map((c, i) => (
            <Node key={i} item={c} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Outline() {
  const editor = useEditor();
  const { data, error } = useList(() => editor.kernel.call("outline", {}));
  if (error) return <Hint>{error}</Hint>;
  if (!data) return null;
  if (!data.length) return <Hint>没有目录</Hint>;
  return (
    <ul className="outline" role="tree">
      {data.map((c, i) => (
        <Node key={i} item={c} depth={0} />
      ))}
    </ul>
  );
}

const ANNOT_NAMES: Partial<Record<AnnotInfo["type"], string>> = {
  highlight: "高亮",
  underline: "下划线",
  strikeout: "删除线",
  squiggly: "波浪线",
  ink: "手绘",
  square: "矩形",
  circle: "椭圆",
  line: "直线",
  arrow: "箭头",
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
  note: "便签",
  stamp: "图章",
  redact: "密文标记",
  other: "批注",
};

function Comment({ annot, page }: { annot: AnnotInfo; page: number }) {
  const editor = useEditor();
  const selected = useEditorState((s) => !!s.sel?.annots.includes(annot.id));
  const locked = useEditorState((s) => !!s.doc?.security?.locked);
  const [draft, setDraft] = useState<string | null>(null);
  const name = ANNOT_NAMES[annot.type] ?? "批注";
  const commit = () => {
    if (draft !== null && draft !== (annot.contents ?? ""))
      void editor.act("annotUpdate", { page, id: annot.id, patch: { contents: draft } });
    setDraft(null);
  };
  return (
    <li className="comment" aria-current={selected}>
      <button
        type="button"
        className="comment-head"
        onClick={() => void editor.selectAnnot(page, annot.id)}
        onDoubleClick={() => !locked && setDraft(annot.contents ?? "")}
      >
        <i style={{ background: annot.color ? css(annot.color) : "var(--pe-muted)" }} />
        <b>{name}</b>
        {annot.author && <span>{annot.author}</span>}
        {annot.measure && <span>{annot.measure}</span>}
      </button>
      <IconButton
        icon={Trash2}
        label={`删除${name}`}
        disabled={locked}
        onClick={() => void editor.act("remove", { page, annots: [annot.id] })}
      />
      {draft === null ? (
        annot.contents && (
          <p
            onClick={() => void editor.selectAnnot(page, annot.id)}
            onDoubleClick={() => !locked && setDraft(annot.contents ?? "")}
          >
            {annot.contents}
          </p>
        )
      ) : (
        <textarea
          autoFocus
          aria-label="批注内容"
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") setDraft(null);
            else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commit();
          }}
        />
      )}
    </li>
  );
}

function Comments() {
  const editor = useEditor();
  const { data, error } = useList(() => editor.kernel.call("comments", {}));
  if (error) return <Hint>{error}</Hint>;
  if (!data) return null;
  const pages = data
    .map((p) => ({ ...p, annots: p.annots.filter((a) => a.type !== "link") }))
    .filter((p) => p.annots.length);
  if (!pages.length) return <Hint>没有批注</Hint>;
  return (
    <div className="comments">
      {pages.map((p) => (
        <section key={p.page}>
          <h3>第 {p.page + 1} 页</h3>
          <ul>
            {p.annots.map((a) => (
              <Comment key={a.id} annot={a} page={p.page} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const size = (n: number) =>
  n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`;

function Attachments() {
  const editor = useEditor();
  const hasDoc = useEditorState((s) => !!s.doc);
  const locked = useEditorState((s) => !!s.doc?.security?.locked);
  const { data, error } = useList(() => editor.kernel.call("attachments", {}));
  const add = () =>
    void pickFile("").then(async (f) => {
      if (!f) return;
      const bytes = new Uint8Array(await f.arrayBuffer());
      await editor.act("attachAdd", { name: f.name, bytes, mime: f.type || undefined });
    });
  const save = async (a: Attachment) => {
    const bytes = await editor.ask("attachGet", { id: a.id });
    if (bytes) download(bytes, a.name, "application/octet-stream");
  };
  return (
    <div className="files">
      <button type="button" className="wide" disabled={!hasDoc || locked} onClick={add}>
        <Plus size={14} />
        添加附件
      </button>
      {error ? (
        <Hint>{error}</Hint>
      ) : data && !data.length ? (
        <Hint>没有附件</Hint>
      ) : (
        <ul>
          {data?.map((a) => (
            <li key={a.id}>
              <div title={a.description ?? a.name}>
                <b>{a.name}</b>
                <span>{size(a.size)}</span>
              </div>
              <IconButton icon={Download} label={`另存 ${a.name}`} onClick={() => void save(a)} />
              <IconButton
                icon={Trash2}
                label={`删除 ${a.name}`}
                disabled={locked}
                onClick={() => void editor.act("attachRemove", { id: a.id })}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const PANELS: [SidePanel, typeof List, string][] = [
  ["thumbs", LayoutGrid, "缩略图"],
  ["outline", List, "目录"],
  ["comments", MessageSquare, "批注列表"],
  ["files", Paperclip, "附件"],
];

export function Sidebar() {
  const editor = useEditor();
  const { open, panel } = useEditorState((s) => s.sidebar);
  if (!open) {
    return (
      <button
        type="button"
        className="side-expand"
        title="展开侧栏"
        aria-label="展开侧栏"
        onClick={() => editor.store.set({ sidebar: { open: true, panel } })}
      >
        <PanelLeftOpen size={16} />
      </button>
    );
  }
  return (
    <aside className="sidebar">
      <div className="side-tabs" role="tablist">
        {PANELS.map(([id, icon, label]) => (
          <IconButton key={id} icon={icon} label={label} active={panel === id} onClick={() => editor.openSidebar(id)} />
        ))}
        <IconButton
          icon={PanelLeftClose}
          label="收起侧栏"
          onClick={() => editor.store.set({ sidebar: { open: false, panel } })}
        />
      </div>
      <div className="side-body">
        {panel === "thumbs" ? (
          <Thumbnails />
        ) : panel === "outline" ? (
          <Outline />
        ) : panel === "comments" ? (
          <Comments />
        ) : (
          <Attachments />
        )}
      </div>
    </aside>
  );
}
