"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

// 动态导入 Monaco 编辑器组件，防止 SSR 问题
const MonacoEditor = dynamic(
  () => import("@monaco-editor/react").then((mod) => mod.default),
  { 
    ssr: false,
    loading: () => (
      <Skeleton className="w-full h-[400px] rounded-md" />
    )
  }
);

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language?: string;
  height?: string;
}

export default function CodeEditor({
  value,
  onChange,
  language = "javascript",
  height = "400px"
}: CodeEditorProps) {
  const [mounted, setMounted] = useState(false);
  const [editorKey, setEditorKey] = useState(Date.now());

  // 避免水合作用不匹配问题
  useEffect(() => {
    setMounted(true);
  }, []);

  // 监听全局尺寸变化，强制重新渲染编辑器
  useEffect(() => {
    const handleResize = () => {
      setEditorKey(Date.now()); // 强制重新渲染编辑器
    };

    window.addEventListener('resize', handleResize);
    
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  if (!mounted) {
    return <Skeleton className="w-full h-[400px] rounded-md" />;
  }

  return (
    <div className="border rounded-md overflow-hidden w-full max-w-full h-full flex flex-col">
      <MonacoEditor
        key={editorKey}
        height={height}
        language={language}
        value={value}
        theme="vs-dark"
        options={{
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          fontSize: 14,
          tabSize: 2,
          autoIndent: "full",
          formatOnPaste: true,
          formatOnType: true,
          suggestOnTriggerCharacters: true,
          wordBasedSuggestions: "allDocuments",
          scrollbar: {
            vertical: "auto",
            horizontal: "auto",
          },
          automaticLayout: true, // 自动调整布局
          fixedOverflowWidgets: true, // 防止提示框被裁剪
        }}
        onChange={(value) => {
          if (value !== undefined) {
            onChange(value);
          }
        }}
      />
    </div>
  );
} 