import { useState } from "react";
import { useEditor, useEditorState } from "../editor";
import { defaultTool } from "../tools";

/** 裁剪工具的确认栏 */
export function CropBar() {
  const editor = useEditor();
  const tool = useEditorState((s) => s.tool);
  const tab = useEditorState((s) => s.tab);
  const crop = useEditorState((s) => s.crop);
  const [all, setAll] = useState(false);
  if (tool !== "crop") return null;
  return (
    <div className="cropbar" role="toolbar" aria-label="裁剪">
      <div className="segmented">
        <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>
          仅本页
        </button>
        <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
          全部页
        </button>
      </div>
      <button type="button" className="primary" disabled={!crop} onClick={() => void editor.cropPages(crop!.rect, all)}>
        裁剪
      </button>
      <button type="button" onClick={() => void editor.cropPages(null, all)}>
        恢复原尺寸
      </button>
      <button type="button" onClick={() => editor.setTool(defaultTool(tab))}>
        取消
      </button>
    </div>
  );
}
