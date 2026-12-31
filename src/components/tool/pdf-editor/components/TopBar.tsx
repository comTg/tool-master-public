// 第一行：文件菜单与撤销、分类标签、查找/导出。
import { ChevronDown, Download, FilePlus, FolderOpen, Redo2, Search, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditor, useEditorState } from "../editor";
import { isPdf, pickFile } from "../files";
import { Icon } from "../icons";
import { TABS } from "../tools";
import { IconButton } from "./controls";

export function openPdfDialog(open: (bytes: Uint8Array, name: string) => void) {
  void pickFile("application/pdf,.pdf").then(async (f) => {
    if (f && isPdf(f)) open(new Uint8Array(await f.arrayBuffer()), f.name);
  });
}

function FileMenu() {
  const editor = useEditor();
  const name = useEditorState((s) => s.fileName);
  const hasDoc = useEditorState((s) => !!s.doc);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current!.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open]);
  const item = (label: string, Glyph: typeof FolderOpen, keys: string, run: () => void, disabled?: boolean) => (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        setOpen(false);
        run();
      }}
    >
      <Glyph size={15} strokeWidth={1.75} />
      <span>{label}</span>
      <kbd>{keys}</kbd>
    </button>
  );

  return (
    <div
      className="file-menu"
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        className="file-name"
        aria-haspopup="menu"
        aria-expanded={open}
        title={name || "文件"}
        onClick={() => setOpen(!open)}
      >
        <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
          <path fill="var(--pe-accent)" d="M3 1h7l4 4v10H3z" />
          <path fill="var(--pe-accent-ink)" d="M5 7h6v1H5zm0 3h6v1H5z" />
        </svg>
        <span>{name || "文件"}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="menu" role="menu">
          {item("打开", FolderOpen, "Ctrl+O", () => openPdfDialog((b, n) => void editor.open(b, n)))}
          {item("新建空白", FilePlus, "", () => void editor.openBlank())}
          {item("导出", Download, "Ctrl+S", () => void editor.exportPdf(), !hasDoc)}
        </div>
      )}
    </div>
  );
}

export function TopBar() {
  const editor = useEditor();
  const doc = useEditorState((s) => s.doc);
  const tab = useEditorState((s) => s.tab);
  const inSession = useEditorState((s) => !!s.session);
  const finding = useEditorState((s) => !!s.find);

  return (
    <header className="topbar">
      <div className="group start">
        <FileMenu />
        <span className="divider" />
        <IconButton
          keep
          icon={Undo2}
          label={doc?.history.undo ? `撤销 ${doc.history.undo} (Ctrl+Z)` : "撤销 (Ctrl+Z)"}
          disabled={!inSession && !doc?.history.undo}
          onClick={() => void editor.undo()}
        />
        <IconButton
          keep
          icon={Redo2}
          label={doc?.history.redo ? `重做 ${doc.history.redo} (Ctrl+Y)` : "重做 (Ctrl+Y)"}
          disabled={!inSession && !doc?.history.redo}
          onClick={() => void editor.redo()}
        />
      </div>
      <nav className="tabstrip" role="tablist" aria-label="工具分类">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            title={t.label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.setTab(t.id)}
          >
            <Icon name={t.icon} size={17} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <div className="group end">
        <IconButton
          icon={Search}
          label="查找与替换 (Ctrl+F)"
          active={finding}
          disabled={!doc}
          onClick={() => (finding ? editor.closeFind() : editor.openFind())}
        />
        <button
          type="button"
          className="primary export"
          disabled={!doc}
          aria-label="导出"
          title="导出 (Ctrl+S)"
          onClick={() => void editor.exportPdf()}
        >
          <Download size={15} strokeWidth={1.9} />
          <span>导出</span>
        </button>
      </div>
    </header>
  );
}
