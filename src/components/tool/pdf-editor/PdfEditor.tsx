"use client";

// 样式放在最前：对话框、页面网格的样式文件要排在它后面
import "./styles.css";
import { Kernel } from "@/lib/pdf-editor/client";
import { useEffect, useRef, useState } from "react";
import { App } from "./App";
import { watchAssets } from "./assets";
import { Editor } from "./editor";
import { useWidthClasses } from "./layout";
import { useBackGuard, useLeaveGuard } from "./leave";

type Debug = Window & { pdfEditor?: Editor };

/** 编辑器的生命周期：挂载时起引擎，卸载时连同 Worker 一起收掉 */
export function PdfEditor() {
  const [editor, setEditor] = useState<Editor | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const kernel = new Kernel();
    const next = new Editor(kernel);
    const unwatch = watchAssets(kernel);
    // 界面实测（tests/pdf-editor/ui）从这里读状态
    (window as Debug).pdfEditor = next;
    setEditor(next);
    void next.loadFonts();
    return () => {
      Reflect.deleteProperty(window, "pdfEditor");
      unwatch();
      next.dispose();
      kernel.dispose();
    };
  }, []);
  useWidthClasses(root, editor);
  useLeaveGuard(editor, root);
  useBackGuard(editor);
  return (
    <div ref={root} className="pdf-editor h-full min-h-0">
      {editor && <App editor={editor} />}
    </div>
  );
}
