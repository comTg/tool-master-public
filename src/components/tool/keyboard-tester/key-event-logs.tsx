"use client";

import { useEffect, useRef } from "react";
import { Card } from "@/components/ui/card";

export interface KeyEvent {
  type: "keydown" | "keyup";
  code: string;
  key: string;
  timestamp: number;
}

interface KeyEventLogsProps {
  events: KeyEvent[];
  maxEvents?: number;
}

export function KeyEventLogs({ events, maxEvents = 8 }: KeyEventLogsProps) {
  const logsEndRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (logsEndRef.current && containerRef.current) {
      // 检查是否应该自动滚动
      const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
      const isScrolledToBottom = scrollTop + clientHeight >= scrollHeight - 10;
      
      // 只有当用户已经滚动到底部或接近底部时才自动滚动
      if (isScrolledToBottom) {
        logsEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
      }
    }
  }, [events]);

  const lastEvents = events.slice(-maxEvents);

  return (
    <Card className="w-full h-full bg-gray-900 text-white overflow-hidden border-gray-700 flex flex-col">
      <div className="p-4 pb-2 border-b border-gray-700">
        <h3 className="text-lg font-semibold">键盘事件记录</h3>
      </div>
      <div ref={containerRef} className="p-4 flex-1 overflow-y-auto custom-scrollbar">
        {lastEvents.length === 0 ? (
          <div className="text-gray-500 text-center py-4">暂无事件记录</div>
        ) : (
          lastEvents.map((event, index) => (
            <div key={index} className="mb-2 flex items-center text-xs">
              <div className="w-20 text-gray-400">
                {new Date(event.timestamp).toLocaleTimeString("zh-CN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </div>
              <div
                className={`w-20 ${
                  event.type === "keydown" ? "text-green-400" : "text-red-400"
                }`}
              >
                {event.type === "keydown" ? "KeyDown" : "KeyUp"}
              </div>
              <div className="w-16 px-2 py-1 bg-gray-800 rounded text-center">
                {event.key}
              </div>
              <div className="w-24 ml-2 text-gray-400">{event.code}</div>
            </div>
          ))
        )}
        <div ref={logsEndRef} />
      </div>
    </Card>
  );
} 