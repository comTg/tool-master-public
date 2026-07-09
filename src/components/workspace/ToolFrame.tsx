"use client";
// 按注册表的渲染模式挂载工具：component 模式懒加载组件并用 Suspense 兜底；
// iframe 模式渲染 /tool/xxx?bare=1（裸壳，无侧边栏）实现完全隔离。
import { Suspense } from "react";
import { getTool } from "@/data/tool-registry";
import { LoaderCircle } from "lucide-react";

function Loading() {
  return (
    <div className="flex h-full w-full items-center justify-center text-muted-foreground">
      <LoaderCircle className="h-6 w-6 animate-spin" />
    </div>
  );
}

export function ToolFrame({ toolId }: { toolId: string }) {
  const tool = getTool(toolId);

  if (!tool) {
    return (
      <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
        未知工具：{toolId}
      </div>
    );
  }

  if (tool.mode === "component" && tool.Component) {
    const Component = tool.Component;
    return (
      <Suspense fallback={<Loading />}>
        <Component />
      </Suspense>
    );
  }

  return (
    <iframe
      src={tool.src}
      title={tool.title}
      className="h-full w-full border-0 bg-background"
      // 允许剪贴板等常见能力（工具多需复制/下载）。
      allow="clipboard-read; clipboard-write; fullscreen"
    />
  );
}
