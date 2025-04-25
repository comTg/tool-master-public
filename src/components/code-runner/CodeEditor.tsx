"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import type { editor } from 'monaco-editor';

// 本地存储的键名
const VIM_MODE_STORAGE_KEY = "editor-vim-mode-enabled";

// 动态导入Monaco编辑器组件，防止SSR问题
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
  vimModeEnabled?: boolean;
}

export default function CodeEditor({
  value,
  onChange,
  language = "javascript",
  height = "400px",
  vimModeEnabled = false
}: CodeEditorProps) {
  const [mounted, setMounted] = useState(false);
  const [editorKey, setEditorKey] = useState(Date.now());
  // 初始状态使用props值，后续会从localStorage读取
  const [isVimMode, setIsVimMode] = useState(vimModeEnabled);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const vimStatusBarRef = useRef<HTMLDivElement>(null);
  const vimInstanceRef = useRef<{dispose: () => void} | null>(null);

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

  // 使用useCallback包装vim模式切换函数，避免无限重新渲染
  const toggleVimMode = useCallback(() => {
    setIsVimMode(prevMode => {
      const newMode = !prevMode;
      // 保存到localStorage
      try {
        if (typeof window !== 'undefined') {
          localStorage.setItem(VIM_MODE_STORAGE_KEY, String(newMode));
        }
      } catch (error) {
        console.error('保存Vim模式设置失败:', error);
      }
      return newMode;
    });
  }, []);

  // 处理vim模式的开启/关闭
  useEffect(() => {
    if (!editorRef.current || !vimStatusBarRef.current || typeof window === 'undefined') return;

    let vimInstance: {dispose: () => void} | null = null;

    const initVimMode = async () => {
      try {
        // 清除之前的实例
        if (vimInstanceRef.current) {
          vimInstanceRef.current.dispose();
          vimInstanceRef.current = null;
        }
        
        if (isVimMode) {
          // 动态导入monaco-vim
          const monacoVim = await import('monaco-vim');
          
          // 创建新的vim实例
          vimInstance = monacoVim.initVimMode(
            editorRef.current, 
            vimStatusBarRef.current as HTMLElement
          );
          
          vimInstanceRef.current = vimInstance;
        }
      } catch (err) {
        console.error("Vim模式操作失败:", err);
      }
    };
    
    initVimMode();
    
    // 组件卸载或依赖项更改时清理
    return () => {
      if (vimInstanceRef.current) {
        try {
          vimInstanceRef.current.dispose();
          vimInstanceRef.current = null;
        } catch (err) {
          console.error("清理Vim模式失败:", err);
        }
      }
    };
  }, [isVimMode]);

  // 保存编辑器实例的引用
  const handleEditorDidMount = useCallback((editor: editor.IStandaloneCodeEditor) => {
    editorRef.current = editor;
    // 从localStorage读取Vim模式设置
    // 仅在客户端执行
    if (typeof window !== 'undefined') {
      try {
        const savedVimMode = localStorage.getItem(VIM_MODE_STORAGE_KEY);
        // 如果有保存的设置，则使用它
        if (savedVimMode !== null) {
          setIsVimMode(savedVimMode === 'true');
        }
      } catch (error) {
        console.error('读取Vim模式设置失败:', error);
      }
    }
  }, []);

  if (!mounted) {
    return <Skeleton className="w-full h-[400px] rounded-md" />;
  }

  return (
    <div className={`border rounded-md overflow-hidden w-full max-w-full flex flex-col min-h-[${height}]`}>
      <div className="bg-muted/30 border-b px-3 py-1.5 flex items-center text-sm">
        <div className="flex items-center gap-2">
          <Switch
            id="vim-mode"
            checked={isVimMode}
            onCheckedChange={toggleVimMode}
            className="cursor-pointer"
          />
          <Label htmlFor="vim-mode" className="cursor-pointer">Vim 模式</Label>
        </div>
        {/* vim 状态栏 */}
        <div 
          ref={vimStatusBarRef}
          className="ml-4 font-mono text-xs flex-1 h-5 flex items-center"
        />
      </div>
      <div className="">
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
          onMount={handleEditorDidMount}
        />
      </div>
    </div>
  );
} 