"use client";
// 工作台页。支持 /workspace?open=<toolId> 直接打开某个工具（供首页/侧边栏跳转联动）。
import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { Workspace } from "@/components/workspace/Workspace";
import { useWorkspace } from "@/store/workspace";
import { getTool } from "@/data/tool-registry";

function OpenFromQuery() {
  const params = useSearchParams();
  const openTool = useWorkspace((s) => s.openTool);
  const open = params.get("open");
  useEffect(() => {
    if (!open) return;
    const tool = getTool(open);
    if (tool) openTool(tool.id, tool.defaultSize);
  }, [open, openTool]);
  return null;
}

export default function WorkspacePage() {
  return (
    <div className="h-full min-h-0">
      <Suspense fallback={null}>
        <OpenFromQuery />
      </Suspense>
      <Workspace />
    </div>
  );
}
