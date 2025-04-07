"use client";

// 按需导入图标，而不是一次性导入所有
import dynamic from 'next/dynamic';
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import ToolApp from "@/data/tools";

// 懒加载 AppItem 组件
const AppItem = dynamic(() => import("@/components/tool/AppItem"), {
  loading: () => <div className="h-32 bg-gray-50 animate-pulse rounded-lg"></div>,
  ssr: false
});

// 按需导入图标


// 将工具数据移到这里，后续可以考虑移到单独文件


export default function ToolHome() {
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    // 标记组件已加载完成
    setIsLoaded(true);
    
    // 初始页面加载时处理hash
    const hash = window.location.hash.substring(1);
    if (hash && sectionRefs.current[hash]) {
      // 滚动到元素位置
      sectionRefs.current[hash]?.scrollIntoView({ behavior: "smooth" });
    }

    // 监听hash变更事件
    const handleHashChange = () => {
      const newHash = window.location.hash.substring(1);
      if (newHash && sectionRefs.current[newHash]) {
        sectionRefs.current[newHash]?.scrollIntoView({ behavior: "smooth" });
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    
    // 清理函数
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  // 添加加载状态
  if (!isLoaded) {
    return (
      <div className="mx-auto p-6">
        <div className="flex flex-col gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="rounded-xl mb-4">
              <div className="h-6 w-32 bg-gray-200 rounded mb-4"></div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((j) => (
                  <div key={j} className="h-32 bg-gray-100 animate-pulse rounded-lg"></div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto p-6">
      <div className="flex flex-col gap-4">
        {ToolApp.map((item) => (
          <div 
            key={item.id} 
            id={item.id}
            className="rounded-xl mb-4"
            ref={(el: HTMLDivElement | null) => { sectionRefs.current[item.id] = el; }}
          >
            <h2 className="text-lg font-bold mb-4">{item.title}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {item.list.map((app) => (
                <Suspense key={app.href} fallback={<div className="h-32 bg-gray-50 animate-pulse rounded-lg"></div>}>
                  <AppItem key={app.href} {...app} />
                </Suspense>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
