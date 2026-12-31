// 第二行：当前分类的工具，图标在上、文字在下。
import { type Editor, useEditor, useEditorState } from "../editor";
import { pickFile } from "../files";
import { Icon } from "../icons";
import { type Action, TABS, type ToolItem } from "../tools";

export function runAction(editor: Editor, action: Action) {
  switch (action) {
    case "image":
      return void pickFile("image/*").then((f) => f && editor.addImage(f));
    case "signature":
      return editor.openDialog({ type: "signature" });
    case "stamp":
      return editor.openDialog({ type: "stamp" });
    case "attachments":
      return editor.openSidebar("files");
    case "blank-page":
      return void editor.insertPage();
    case "merge":
      return editor.openDialog({ type: "merge" });
    case "watermark":
    case "background":
    case "headerFooter":
    case "bates":
      return editor.openDialog({ type: action, pages: editor.s.pageSel.length ? editor.targetPages() : undefined });
    case "flatten":
    case "compress":
    case "metadata":
    case "encrypt":
    case "redactSearch":
      return editor.openDialog({ type: action });
  }
}

export function ToolBar() {
  const editor = useEditor();
  const tab = useEditorState((s) => s.tab);
  const tool = useEditorState((s) => s.tool);
  const enabled = useEditorState((s) => !!s.doc);
  const locked = useEditorState((s) => !!s.doc?.security?.locked);
  const redacts = useEditorState((s) => Object.values(s.redacts).reduce((a, b) => a + b, 0));
  const items = TABS.find((t) => t.id === tab)!.tools;

  // 锁定时只留浏览类的
  const usable = (item: ToolItem) =>
    !locked ||
    (item.tool ? ["select", "hand", "preview", "snapshot"].includes(item.tool) : item.action === "attachments");

  const active = (item: ToolItem) => (item.tool ? item.tool === tool : item.action === "stamp" && tool === "stamp");

  return (
    <div className="toolbar" role="toolbar" aria-label="工具">
      <div className="tools">
        {items.map((item, i) =>
          item === "|" ? (
            <span key={i} className="divider" />
          ) : (
            <button
              key={item.label}
              type="button"
              className="tool"
              title={item.key ? `${item.label} (${item.key})` : item.label}
              aria-pressed={item.tool ? item.tool === tool : undefined}
              data-active={active(item) || undefined}
              disabled={!enabled || !usable(item)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => (item.tool ? editor.setTool(item.tool) : runAction(editor, item.action!))}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ),
        )}
      </div>
      {redacts > 0 && (
        <button type="button" className="danger apply-redact" onClick={() => void editor.applyRedactions()}>
          应用涂黑 <span>{redacts}</span>
        </button>
      )}
    </div>
  );
}
