import { FileDropOverlay } from "@/components/shared/FileDropOverlay";
import { useFileDrop } from "@/hooks/use-file-drop";
import { FolderOpen, Lock } from "lucide-react";
import { useEffect, useRef } from "react";
import { BottomBar } from "./components/BottomBar";
import { CropBar } from "./components/CropBar";
import { Dialogs } from "./components/Dialogs";
import { FindBar } from "./components/FindBar";
import { Inspector } from "./components/Inspector";
import { Sidebar } from "./components/Sidebar";
import { ToolBar, runAction } from "./components/ToolBar";
import { TopBar, openPdfDialog } from "./components/TopBar";
import { MAX_ZOOM, MIN_ZOOM, Viewer } from "./components/Viewer";
import { type Editor, EditorContext, useEditor, useEditorState } from "./editor";
import { isPdf } from "./files";
import { pointOn } from "./interaction";
import { emptySelection } from "./items";
import { PageGrid } from "./pages/PageGrid";
import { SHORTCUTS, defaultTool, isPathTool } from "./tools";

/** 命令面板、移动端侧栏这些站点浮层里的按键和粘贴不归编辑器 */
const outside = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest('[role="dialog"]') && !t.closest(".pdf-editor");

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  t.matches("input:not([type=checkbox]):not([type=range]):not([type=color]), textarea, select, [contenteditable]");

function useGlobalInput(editor: Editor) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (outside(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const s = editor.s;
      if (mod && k === "o") {
        e.preventDefault();
        return openPdfDialog((b, n) => void editor.open(b, n));
      }
      if (mod && k === "s") {
        e.preventDefault();
        return void (s.doc && editor.exportPdf());
      }
      if (mod && k === "f") {
        e.preventDefault();
        return void (s.doc && editor.openFind());
      }
      if (s.dialog || !s.doc) return;
      if (mod && (k === "=" || k === "+" || k === "-")) {
        e.preventDefault();
        const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, s.zoom * (k === "-" ? 1 / 1.2 : 1.2)));
        return editor.store.set({ zoom, fit: false });
      }
      if (mod && k === "0") {
        e.preventDefault();
        return editor.store.set({ fit: true });
      }
      if (typing(e.target)) return;
      // 逐点绘制中：回车完成，Esc / 退格撤一点
      if (s.path) {
        if (e.key === "Enter") {
          e.preventDefault();
          return editor.finishPath();
        }
        if (e.key === "Escape" || e.key === "Backspace") {
          e.preventDefault();
          return editor.popPath();
        }
      }
      if (mod && k === "c" && s.textSel) {
        e.preventDefault();
        return void editor.copyText(s.textSel.text);
      }
      if (mod && (k === "z" || k === "y")) {
        e.preventDefault();
        return void (k === "y" || e.shiftKey ? editor.redo() : editor.undo());
      }
      if (mod && k === "a") {
        e.preventDefault();
        const page = s.doc.pages[s.current];
        return void editor.ensureContent(page.key).then((c) => {
          if (!c) return;
          const annotsOnly = editor.s.tool !== "edit";
          editor.select({
            ...emptySelection(page.key),
            blocks: annotsOnly ? [] : c.blocks.map((b) => b.id),
            objects: annotsOnly ? [] : c.objects.map((o) => o.id),
            annots: c.annots.filter((a) => a.type !== "link").map((a) => a.id),
          });
        });
      }
      if (mod || e.altKey) return;
      if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        if (!s.spaceHand) editor.store.set({ spaceHand: true });
        return;
      }
      if (e.key === "Escape") {
        if (s.loupe) return editor.store.set({ loupe: false });
        if (s.textSel) return editor.store.set({ textSel: null });
        if (s.sel) return editor.select(null);
        if (s.find) return editor.closeFind();
        return editor.setTool(defaultTool(s.tab));
      }
      if ((e.key === "Delete" || e.key === "Backspace") && s.sel) {
        e.preventDefault();
        return editor.deleteSelection();
      }
      if (e.key.startsWith("Arrow") && s.sel) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        return editor.nudge(
          k === "arrowleft" ? -d : k === "arrowright" ? d : 0,
          k === "arrowup" ? -d : k === "arrowdown" ? d : 0,
        );
      }
      if (k === "i") return runAction(editor, "image");
      const hit = SHORTCUTS[k];
      if (hit) {
        // 当前分类里没有这个工具就切过去
        if (hit.tool !== "select" && hit.tool !== "hand" && hit.tool !== s.tool) editor.setTab(hit.tab);
        editor.setTool(hit.tool);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === " " && editor.s.spaceHand) editor.store.set({ spaceHand: false });
    };
    const blur = () => {
      if (editor.s.spaceHand) editor.store.set({ spaceHand: false });
    };

    const paste = (e: ClipboardEvent) => {
      if (outside(e.target) || typing(e.target) || editor.s.dialog) return;
      const file = [...(e.clipboardData?.items ?? [])]
        .find((i) => i.kind === "file" && i.type.startsWith("image/"))
        ?.getAsFile();
      if (!file) return;
      e.preventDefault();
      void editor.addImage(file);
    };

    const leave = (e: BeforeUnloadEvent) => {
      // leaving：已经在对话框里确认过放弃修改
      if (editor.leaving || !editor.unsaved()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      window.removeEventListener("paste", paste);
    };
  }, [editor]);
}

/** 拖进来的 PDF 直接打开；图片落到指针所在的页面位置 */
function useDrop(editor: Editor) {
  const busy = useEditorState((s) => s.busy);
  // useFileDrop 不给坐标，这里在它之前（捕获阶段）记下松手的位置
  const point = useRef({ clientX: 0, clientY: 0 });
  useEffect(() => {
    const record = (e: DragEvent) => {
      point.current = { clientX: e.clientX, clientY: e.clientY };
    };
    window.addEventListener("drop", record, true);
    return () => window.removeEventListener("drop", record, true);
  }, []);

  const drop = useFileDrop(
    async ([file]) => {
      // 对话框自己处理拖进去的文件
      if (!file || editor.s.dialog) return;
      if (isPdf(file)) return void editor.open(new Uint8Array(await file.arrayBuffer()), file.name);
      if (!file.type.startsWith("image/")) return editor.toast("只支持 PDF 和图片", "warn");
      const at = point.current;
      const el = document.elementFromPoint(at.clientX, at.clientY)?.closest<HTMLElement>(".pdf-editor .page");
      const page = el && editor.s.doc?.pages[Number(el.dataset.page)];
      void editor.addImage(file, page ? { key: page.key, point: pointOn(editor, el!, at) } : undefined);
    },
    { busy },
  );
  return { ...drop, busy };
}

/** 窄屏下属性面板占掉画布的下半截，把正在改的东西滚进可见范围 */
function useRevealSelection() {
  const stage = useRef<HTMLDivElement>(null);
  const narrow = useEditorState((s) => s.narrow);
  const sel = useEditorState((s) => s.sel);
  const session = useEditorState((s) => s.session?.key);
  useEffect(() => {
    if (!narrow || (!sel && !session)) return;
    const frame = requestAnimationFrame(() => {
      const target = stage.current?.querySelector(".te-frame, .overlay .selection");
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [narrow, sel, session]);
  return stage;
}

function LockBar() {
  const editor = useEditor();
  const locked = useEditorState((s) => !!s.doc?.security?.locked);
  if (!locked) return null;
  return (
    <div className="lockbar" role="status">
      <Lock size={14} />
      <span>作者限制了修改</span>
      <button type="button" onClick={() => editor.openDialog({ type: "unlock", wrong: false })}>
        输入权限密码
      </button>
    </div>
  );
}

function Layout() {
  const editor = useEditor();
  const hasDoc = useEditorState((s) => !!s.doc);
  const busy = useEditorState((s) => s.busy);
  // 页面分类下换成网格；裁剪要在画布上做
  const grid = useEditorState((s) => s.tab === "pages" && s.tool !== "crop" && !!s.doc);
  const pathing = useEditorState((s) => !!s.path || isPathTool(s.tool));
  const dialog = useEditorState((s) => !!s.dialog);
  useGlobalInput(editor);
  const drop = useDrop(editor);
  const stage = useRevealSelection();

  return (
    <div className="app" data-pathing={pathing || undefined}>
      <FileDropOverlay show={drop.dragging && !dialog} target={drop.dropTarget} busy={drop.busy}>
        {hasDoc ? "松开即可打开 PDF 或插入图片" : "松开即可打开 PDF"}
      </FileDropOverlay>
      <TopBar />
      <ToolBar />
      <div className="body">
        {!grid && <Sidebar />}
        <main
          className="center"
          onPointerDownCapture={() => {
            const { narrow, sidebar } = editor.s;
            if (narrow && sidebar.open) editor.store.set({ sidebar: { ...sidebar, open: false } });
          }}
        >
          <LockBar />
          <div className="stage" ref={stage}>
            {grid ? <PageGrid /> : <Viewer />}
            {!hasDoc && (
              <div className="empty">
                {busy ? (
                  <span className="spinner" aria-label="正在打开" />
                ) : (
                  <>
                    <div className="empty-actions">
                      <button
                        type="button"
                        className="primary"
                        onClick={() => openPdfDialog((b, n) => void editor.open(b, n))}
                      >
                        <FolderOpen size={15} />
                        打开 PDF
                      </button>
                      <button type="button" onClick={() => void editor.openBlank()}>
                        新建空白
                      </button>
                    </div>
                    <p>纯浏览器本地处理，不上传</p>
                  </>
                )}
              </div>
            )}
            {!grid && (
              <>
                <Inspector />
                <CropBar />
                <BottomBar />
              </>
            )}
            <FindBar />
          </div>
        </main>
      </div>
      <Dialogs />
    </div>
  );
}

export function App({ editor }: { editor: Editor }) {
  return (
    <EditorContext value={editor}>
      <Layout />
    </EditorContext>
  );
}
