"use client";

import { useEffect, useState } from "react";
import { KeyboardDisplay } from "@/components/tool/keyboard-tester/keyboard-display";
import { KeyEventLogs, KeyEvent } from "@/components/tool/keyboard-tester/key-event-logs";
import { APMStats } from "@/components/tool/keyboard-tester/apm-stats";
import { StatusLegend } from "@/components/tool/keyboard-tester/status-legend";
import { Card } from "@/components/ui/card";

type KeyStatus = "active" | "pressed" | "never";

export default function KeyboardTesterPage() {
  const [keyEvents, setKeyEvents] = useState<KeyEvent[]>([]);
  const [keyStatusMap, setKeyStatusMap] = useState<Record<string, KeyStatus>>({});
  const [keyPressCount, setKeyPressCount] = useState(0);
  const [isBrowserSupported, setIsBrowserSupported] = useState(true);

  useEffect(() => {
    // 检查浏览器支持
    if (typeof window === "undefined") {
      return;
    }

    // 检查键盘事件API是否可用
    if (!("addEventListener" in window)) {
      setIsBrowserSupported(false);
      return;
    }

    // 处理按键按下事件
    const handleKeyDown = (e: KeyboardEvent) => {
      // 防止事件冒泡和默认行为
      e.preventDefault();
      e.stopPropagation();

      // 更新按键状态
      setKeyStatusMap((prev) => ({
        ...prev,
        [e.code]: "pressed",
      }));

      // 记录按键事件
      const newEvent: KeyEvent = {
        type: "keydown",
        code: e.code,
        key: e.key,
        timestamp: Date.now(),
      };

      setKeyEvents((prev) => [...prev, newEvent]);
      setKeyPressCount((prev) => prev + 1);
    };

    // 处理按键释放事件
    const handleKeyUp = (e: KeyboardEvent) => {
      // 防止事件冒泡和默认行为
      e.preventDefault();
      e.stopPropagation();

      // 更新按键状态
      setKeyStatusMap((prev) => ({
        ...prev,
        [e.code]: "active",
      }));

      // 记录按键事件
      const newEvent: KeyEvent = {
        type: "keyup",
        code: e.code,
        key: e.key,
        timestamp: Date.now(),
      };

      setKeyEvents((prev) => [...prev, newEvent]);
    };

    // 防止页面滚动的处理函数
    const preventScroll = (e: Event) => {
      e.preventDefault();
    };

    // 添加事件监听器
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    
    // 防止滚动，确保视口稳定
    document.addEventListener("wheel", preventScroll, { passive: false });
    document.addEventListener("touchmove", preventScroll, { passive: false });

    // 清理函数
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      document.removeEventListener("wheel", preventScroll);
      document.removeEventListener("touchmove", preventScroll);
    };
  }, []);

  // 浏览器不支持时显示警告
  if (!isBrowserSupported) {
    return (
      <div className="p-6">
        <Card className="p-6 bg-red-100 text-red-800">
          <h2 className="text-xl font-bold mb-2">浏览器不支持</h2>
          <p>您的浏览器不支持键盘事件API，无法使用键盘测试功能。</p>
          <p>请使用最新版本的Chrome、Firefox、Safari或Edge浏览器。</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6  overflow-hidden">
      <div className="mb-6">
        <h1 className="text-3xl font-bold mb-2">键盘测试工具</h1>
        <p className="text-gray-500">
          按下键盘上的任何键查看响应。每个按键会根据其状态显示不同的颜色。
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 h-[calc(100%-80px)] mb-3">
        <div className="lg:col-span-4">
          <div className="h-full flex flex-col">
            <div className="overflow-auto mb-3">
              <KeyboardDisplay keyStatusMap={keyStatusMap} />
            </div>
            <div className="flex justify-center bg-gray-900 rounded-lg">
              <StatusLegend />
              <APMStats keyPressCount={keyPressCount} />
            </div>
          </div>
        </div>
        
        <div className="flex flex-col space-y-4 h-full">
          <div className="flex-1">
            <KeyEventLogs events={keyEvents} />
          </div>
        </div>
      </div>

      <Card className="bg-gray-900 text-white border-gray-700">
        <div className="p-4">
          <h3 className="text-lg font-semibold mb-2">使用说明</h3>
          <ul className="list-disc list-inside text-sm space-y-2">
            <li>按下键盘上的任意键来测试</li>
            <li>右侧记录显示最近的按键事件</li>
            <li>APM计数器显示每分钟按键次数</li>
            <li>白色表示键已激活，灰色表示从未按下</li>
          </ul>
        </div>
      </Card>
    </div>
  );
}
