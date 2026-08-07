"use client";

import { useState } from "react";
import { recordToolUse } from "@/lib/recent-tools";

interface IframeLauncherProps {
  href: string;
  width?: string | number;
  height?: string | number;
  title?: string;
  children: React.ReactNode;
}

/**
 * iframe 类工具的交互 client 岛:接收服务端已渲染的卡片内容(children)+ 可序列化的 props,
 * 点击后在右下角弹出 iframe 预览。用 <button> 以保证键盘可聚焦/可激活(UI-04 a11y)。
 */
export function IframeLauncher({ href, width, height, title, children }: IframeLauncherProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          // 这类工具是纯静态页(如 /image-compress/index.html)，不经过 /tool 路由，
          // 记录只能在打开弹窗时补上。
          recordToolUse(href);
          setOpen(true);
        }}
        className="block w-full text-left"
        aria-label={`打开${title || "工具"}`}
      >
        {children}
      </button>
      {open && (
        <div className="fixed bottom-6 right-6 z-50">
          <div
            className="bg-white rounded-lg shadow-xl relative flex flex-col overflow-hidden"
            style={{
              width: typeof width === "number" ? `${width}px` : width,
              height: typeof height === "number" ? `${height}px` : height,
              maxWidth: "90vw",
              maxHeight: "90vh",
            }}
          >
            <div className="flex justify-between items-center p-3 py-0 border-b">
              <h3 className="text-md font-semibold truncate pr-2">{title || "工具预览"}</h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-gray-500 cursor-pointer hover:text-gray-700 text-xl p-1 rounded-full hover:bg-gray-100 flex-shrink-0"
                aria-label="关闭弹窗"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={1.5}
                  stroke="currentColor"
                  className="w-5 h-5"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <iframe
              src={href}
              className="w-full h-full block"
              title={title || "工具内容"}
              allowFullScreen
            />
          </div>
        </div>
      )}
    </>
  );
}
