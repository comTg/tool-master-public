"use client";

// 按需导入图标，而不是一次性导入所有
import dynamic from 'next/dynamic';
import { Suspense, useEffect, useRef, useState } from "react";
import ToolApp from "@/data/tools";

// 懒加载 AppItem 组件
const AppItem = dynamic(() => import("@/components/tool/AppItem"), {
  loading: () => <div className="h-32 bg-gray-50 animate-pulse rounded-lg"></div>,
  ssr: false
});

interface IframeState {
  visible: boolean;
  src: string;
  width?: string | number;
  height?: string | number;
  title?: string;
}

export default function ToolHome() {
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [isLoaded, setIsLoaded] = useState(false);
  const [iframeState, setIframeState] = useState<IframeState>({ visible: false, src: '' });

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

  const handleOpenIframe = (src: string, width?: string | number, height?: string | number, title?: string) => {
    setIframeState({ visible: true, src, width: width || '80%', height: height || '80%', title });
  };

  const handleCloseIframe = () => {
    setIframeState({ visible: false, src: '', width: undefined, height: undefined, title: undefined });
  };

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
                  <AppItem
                    key={app.href}
                    {...app}
                    onIframeOpen={app.isIframe ? () => handleOpenIframe(app.href, app.width, app.height, app.title) : undefined}
                  />
                </Suspense>
              ))}
            </div>
          </div>
        ))}
      </div>

      {iframeState.visible && (
        <div className="fixed bottom-6 right-6 z-50">
          <div 
            className="bg-white rounded-lg shadow-xl relative flex flex-col overflow-hidden"
            style={{
                width: typeof iframeState.width === 'number' ? `${iframeState.width}px` : iframeState.width,
                height: typeof iframeState.height === 'number' ? `${iframeState.height}px` : iframeState.height,
                maxWidth: '90vw',
                maxHeight: '90vh',
            }}
          >
            <div className="flex justify-between items-center p-3 py-0 border-b">
                <h3 className="text-md font-semibold truncate pr-2">{iframeState.title || '工具预览'}</h3>
                <button 
                    onClick={handleCloseIframe} 
                    className="text-gray-500 cursor-pointer hover:text-gray-700 text-xl p-1 rounded-full hover:bg-gray-100 flex-shrink-0"
                    aria-label="关闭弹窗"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
            </div>
            <iframe
              src={iframeState.src}
              className="w-full h-full block"
              title={iframeState.title || '工具内容'}
              allowFullScreen
            />
          </div>
        </div>
      )}
    </div>
  );
}
