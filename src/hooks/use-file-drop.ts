"use client";
// 整窗接收拖入的文件，规范见 AGENTS.md「文件拖入」。
import { useWindowContext } from "@/components/workspace/WindowContext";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/** 处理中拖入时遮罩和提示用的文案 */
export const FILE_DROP_BUSY_HINT = "正在处理，完成后再拖入";

/**
 * 整窗接收从外部拖进来的文件：独立页面拖到窗口任意位置都算（含侧边栏），
 * 工作台组件模式下拖到本工具的浮窗内才算（同一页面里可能开着好几个工具）。
 *
 * 返回的 dragging 表示正有文件拖在接收范围上方，dropTarget 是遮罩要挂的元素（独立页面是 body，
 * 工作台里是浮窗内容区），两者交给 FileDropOverlay。在工具的哪个组件里调用都行，不用传 ref；
 * 但一个工具同一时刻只能有一处在用，否则同一次拖放会被处理两遍（分标签页的工具放进各自的标签页组件，
 * 没激活的标签页不挂载）。onFiles 的第二个参数是原始 DataTransfer，要从里面另取图片数据时用。
 *
 * busy：处理中（工具自己的「选择 / 重新选择」按钮此时是禁用的）照样接住拖放，免得浏览器把整页导航到文件，
 * 但不交给 onFiles，只提示稍后再拖；FileDropOverlay 传同一个 busy，遮罩会换成同样的提示。
 *
 * 监听挂在 document 上：React 的事件委托也在 document 上、注册得更早，所以工具里的 React 拖放区先执行，
 * 它们 preventDefault 接手了的这里就不再处理，迁移时保留旧的小框也不会把同一个文件加两次。
 *
 * 几处容易踩的坑：
 * - dragenter 也要 preventDefault：拖动跨进另一个元素的那一拍，浏览器只发 dragenter、不发 dragover，
 *   不取消的话这一拍算「没人接」，恰好在这时松手文件就丢了。
 * - dragleave 看 relatedTarget：在子元素之间移动也会触发 dragleave，移到范围外（拖出窗口时是 null）才算离开。
 * - 显式设 dropEffect = "copy"：不设的话，从资源管理器拖进来默认按「移动」处理。
 * - 页面自己拖出来的东西（缩略图、选中的文字）不算添加文件，靠 dragstart / dragend 区分。
 */
export function useFileDrop(
  onFiles: (files: File[], transfer: DataTransfer) => void,
  { busy = false }: { busy?: boolean } = {},
) {
  const [dragging, setDragging] = useState(false);
  const [dropTarget, setDropTarget] = useState<HTMLElement | null>(null);
  const { instanceId } = useWindowContext();
  const latest = useRef({ onFiles, busy });

  useEffect(() => {
    latest.current = { onFiles, busy };
  });

  useEffect(() => {
    // 工作台浮窗的内容区带 data-tool-window（见 FloatingWindow），以它为接收范围；独立页面不限范围
    const scope = instanceId
      ? document.querySelector<HTMLElement>(`[data-tool-window="${CSS.escape(instanceId)}"]`)
      : null;
    if (instanceId && !scope) return;
    setDropTarget(scope ?? document.body);
    let internal = false;
    const inScope = (node: EventTarget | null) => node instanceof Node && (!scope || scope.contains(node));
    const accepts = (event: DragEvent) =>
      !internal && inScope(event.target) && Boolean(event.dataTransfer?.types.includes("Files"));
    const onEnterOrOver = (event: DragEvent) => {
      if (!accepts(event)) return;
      setDragging(true);
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onLeave = (event: DragEvent) => {
      if (inScope(event.target) && !inScope(event.relatedTarget)) setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!accepts(event) || !event.dataTransfer) return;
      setDragging(false);
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (latest.current.busy) toast.info(FILE_DROP_BUSY_HINT);
      else latest.current.onFiles(Array.from(event.dataTransfer.files), event.dataTransfer);
    };
    const listen = (type: string, handler: (event: DragEvent) => void) => {
      document.addEventListener(type, handler as EventListener);
      return () => document.removeEventListener(type, handler as EventListener);
    };
    const unlisten = [
      listen("dragstart", () => {
        internal = true;
      }),
      listen("dragend", () => {
        internal = false;
      }),
      listen("dragenter", onEnterOrOver),
      listen("dragover", onEnterOrOver),
      listen("dragleave", onLeave),
      listen("drop", onDrop),
    ];
    return () => {
      for (const off of unlisten) off();
    };
  }, [instanceId]);

  return { dragging, dropTarget };
}
