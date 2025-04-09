"use client";

import React, { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { Loader2 } from 'lucide-react';

// 为简单文本组件创建类型
interface SimpleTextCompareProps {
  leftCode: string;
  rightCode: string;
  onLeftCodeChange: (code: string) => void;
  onRightCodeChange: (code: string) => void;
}

// 使用动态导入隔离CodeMirror的依赖
const DynamicCodeCompareEditor = dynamic(
  () => import('./CodeCompareEditor'),
  { 
    ssr: false,
    loading: () => (
      <div className="flex items-center justify-center w-full h-[70vh] bg-muted/10 rounded-md">
        <div className="flex flex-col items-center space-y-4">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">正在加载编辑器组件...</p>
        </div>
      </div>
    )
  }
);

// 故障回退组件：简单的文本区域
function SimpleTextCompare({ leftCode, rightCode, onLeftCodeChange, onRightCodeChange }: SimpleTextCompareProps) {
  return (
    <div className="flex w-full h-[70vh] gap-4">
      <div className="flex-1 flex flex-col">
        <p className="text-sm mb-1">原始文本:</p>
        <textarea 
          value={leftCode}
          onChange={e => onLeftCodeChange(e.target.value)}
          className="flex-1 w-full p-3 font-mono text-sm border rounded-md resize-none"
        />
      </div>
      <div className="flex-1 flex flex-col">
        <p className="text-sm mb-1">目标文本:</p>
        <textarea 
          value={rightCode}
          onChange={e => onRightCodeChange(e.target.value)}
          className="flex-1 w-full p-3 font-mono text-sm border rounded-md resize-none"
        />
      </div>
    </div>
  );
}

// 主组件，用于加载并隔离CodeMirror
export default function ModuleLoader(props: any) {
  const [error, setError] = useState<Error | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  // 清除错误状态的处理函数
  const handleRecovery = () => {
    setError(null);
    setLoadFailed(false);
  };

  // 错误边界，捕获子组件异常
  useEffect(() => {
    const errorHandler = (event: ErrorEvent) => {
      console.error("捕获全局错误:", event.error);
      if (event.error && event.error.message && event.error.message.includes("@codemirror/state")) {
        setError(event.error);
        setLoadFailed(true);
      }
    };

    window.addEventListener('error', errorHandler);
    return () => window.removeEventListener('error', errorHandler);
  }, []);

  // 当出现错误时回退到简单编辑器
  if (loadFailed || error) {
    return (
      <div className="flex flex-col space-y-4">
        {error && (
          <div className="bg-destructive/10 p-3 rounded-md text-sm text-destructive mb-4">
            <p className="font-medium">编辑器加载失败</p>
            <p className="text-xs mt-1">{error.message}</p>
            <button 
              onClick={handleRecovery}
              className="mt-2 text-xs underline"
            >
              重试加载
            </button>
          </div>
        )}
        <SimpleTextCompare 
          leftCode={props.leftCode} 
          rightCode={props.rightCode} 
          onLeftCodeChange={props.onLeftCodeChange} 
          onRightCodeChange={props.onRightCodeChange} 
        />
      </div>
    );
  }

  // 正常渲染
  return <DynamicCodeCompareEditor {...props} />;
} 