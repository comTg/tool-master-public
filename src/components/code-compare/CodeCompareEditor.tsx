"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Clipboard, Copy, Code, Loader2, RefreshCw } from "lucide-react";
import * as diffLib from "diff";

// CodeMirror 导入
import { EditorState, Extension, Compartment } from "@codemirror/state";
import { EditorView, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { markdown } from "@codemirror/lang-markdown";
import { oneDark } from "@codemirror/theme-one-dark";
import { syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { MergeView } from "@codemirror/merge";
import { useCodeMirror } from "./CodeMirrorProvider";

// MergeView 类型定义
interface IMergeView {
  editor: EditorView;
  original: EditorView;
  destroy(): void;
}

// CodeMirror 6 并没有完全的类型声明，下面是基于实际使用自定义的接口
interface DirectMergeConfig {
  a: string;
  b: string;
  parent: HTMLElement;
  highlightChanges?: boolean;
  gutter?: boolean;
  collapseUnchanged?: {
    margin: number;
  };
  revertControls?: "a-to-b" | "b-to-a";
  lineNumbers?: boolean;
  extensions?: any[];
  originalExtensions?: any[];
}

interface CodeCompareEditorProps {
  leftCode: string;
  rightCode: string;
  onLeftCodeChange: (code: string) => void;
  onRightCodeChange: (code: string) => void;
  onPasteLeft: () => void;
  onPasteRight: () => void;
  onCopyLeft: () => void;
  onCopyRight: () => void;
  language?: string;
  height?: string | number;
  showLineNumbers?: boolean;
  showDiffHighlight?: boolean;
  showInlineDiff?: boolean;
}

// 添加示例代码集合
const exampleCodes = {
  javascript: {
    left: `// 示例JavaScript代码 - 原始版本
function calculateSum(numbers) {
  let sum = 0;
  for (let i = 0; i < numbers.length; i++) {
    sum += numbers[i];
  }
  return sum;
}

// 使用示例
const result = calculateSum([1, 2, 3, 4, 5]);
console.log("总和是:", result);`,
    right: `// 示例JavaScript代码 - 改进版本
function calculateSum(numbers) {
  // 使用reduce方法简化求和
  return numbers.reduce((sum, current) => sum + current, 0);
}

// 使用示例
const numbers = [1, 2, 3, 4, 5];
const result = calculateSum(numbers);
console.log(\`数组 [\${numbers}] 的总和是: \${result}\`);`
  },
  typescript: {
    left: `// 示例TypeScript代码 - 原始版本
function greet(name: string): string {
  return "Hello, " + name;
}

interface User {
  id: number;
  name: string;
}

const user: User = {
  id: 1,
  name: "张三"
};

console.log(greet(user.name));`,
    right: `// 示例TypeScript代码 - 改进版本
function greet(name: string, title?: string): string {
  return \`Hello, \${title ? title + ' ' : ''}\${name}\`;
}

interface User {
  id: number;
  name: string;
  title?: string;
}

const user: User = {
  id: 1,
  name: "张三",
  title: "工程师"
};

console.log(greet(user.name, user.title));`
  },
  react: {
    left: `// 示例React组件 - 原始版本
import React, { useState } from 'react';

function Counter() {
  const [count, setCount] = useState(0);
  
  return (
    <div>
      <h1>计数器: {count}</h1>
      <button onClick={() => setCount(count + 1)}>
        增加
      </button>
    </div>
  );
}

export default Counter;`,
    right: `// 示例React组件 - 改进版本
import React, { useState, useCallback } from 'react';

function Counter() {
  const [count, setCount] = useState(0);
  
  const increment = useCallback(() => {
    setCount(prev => prev + 1);
  }, []);
  
  const decrement = useCallback(() => {
    setCount(prev => prev - 1);
  }, []);
  
  return (
    <div className="counter-container">
      <h1>计数器: {count}</h1>
      <div className="button-group">
        <button onClick={decrement}>减少</button>
        <button onClick={increment}>增加</button>
      </div>
    </div>
  );
}

export default Counter;`
  }
};

// 语言映射
const languageExtensions: Record<string, any> = {
  javascript: javascript(),
  typescript: javascript({typescript: true}),
  html: html(),
  css: css(),
  json: json(),
  python: python(),
  java: java(),
  cpp: cpp(),
  markdown: markdown(),
  plaintext: []
};

export default function CodeCompareEditor({
  leftCode,
  rightCode,
  onLeftCodeChange,
  onRightCodeChange,
  onPasteLeft,
  onPasteRight,
  onCopyLeft,
  onCopyRight,
  language = "javascript",
  height = "70vh",
  showLineNumbers = true,
  showDiffHighlight = true,
  showInlineDiff = true,
}: CodeCompareEditorProps) {
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mergeViewRef = useRef<IMergeView | null>(null);
  const mergeContainerRef = useRef<HTMLDivElement>(null);
  const lineNumbersConfig = new Compartment();
  const attemptRef = useRef(0);
  
  // 尝试获取CodeMirror上下文，如果不可用，则使用默认实现
  let cm;
  try {
    cm = useCodeMirror();
  } catch (e) {
    console.warn("CodeMirrorProvider未找到，使用默认实现:", e);
    // 使用默认实现，但会警告这可能导致实例问题
    cm = {
      createMergeView: (config: any) => new MergeView(config),
      createEditorState: (config: any) => EditorState.create(config),
      createExtension: (extensions: Extension[]) => extensions,
      EditorView: EditorView
    };
  }
  
  // 初始化 CodeMirror MergeView
  const initializeMergeView = useCallback(() => {
    if (!mergeContainerRef.current) {
      setError("容器DOM元素未找到");
      return;
    }
    
    // 递增尝试次数
    attemptRef.current += 1;
    
    // 清理先前的实例
    if (mergeViewRef.current) {
      try {
        mergeViewRef.current.destroy();
      } catch (err) {
        console.error("销毁旧实例时出错:", err);
      }
      mergeViewRef.current = null;
    }
    
    // 清空容器内容
    mergeContainerRef.current.innerHTML = '';
    
    setLoading(true);
    setError(null);
    
    try {
      console.log("初始化 MergeView, 尝试次数:", attemptRef.current);
      console.log("容器元素:", mergeContainerRef.current);
      
      // 安全获取语言扩展
      let langExtension;
      try {
        langExtension = languageExtensions[language] || languageExtensions.plaintext;
      } catch (langError) {
        console.warn("获取语言扩展失败，使用空扩展:", langError);
        langExtension = [];
      }
      
      const isDarkTheme = document.documentElement.classList.contains('dark');
      
      // 使用try-catch单独包装每个扩展创建
      let historyExt, keyMapExt, historyKeyMapExt, highlightExt, syntaxExt, themeExt;
      try {
        historyExt = history();
      } catch (e) {
        console.warn("创建history扩展失败:", e);
        historyExt = [];
      }
      
      try {
        keyMapExt = defaultKeymap;
      } catch (e) {
        console.warn("创建keyMap扩展失败:", e);
        keyMapExt = [];
      }
      
      try {
        historyKeyMapExt = historyKeymap;
      } catch (e) {
        console.warn("创建historyKeyMap扩展失败:", e);
        historyKeyMapExt = [];
      }
      
      try {
        highlightExt = highlightActiveLine();
      } catch (e) {
        console.warn("创建highlight扩展失败:", e);
        highlightExt = [];
      }
      
      try {
        syntaxExt = syntaxHighlighting(defaultHighlightStyle);
      } catch (e) {
        console.warn("创建syntax扩展失败:", e);
        syntaxExt = [];
      }
      
      try {
        themeExt = cm.EditorView.theme({
          "&": {
            height: typeof height === 'number' ? `${height}px` : height,
            fontSize: "14px"
          },
          ".cm-content": {
            fontFamily: "monospace"
          }
        });
      } catch (e) {
        console.warn("创建theme扩展失败:", e);
        themeExt = [];
      }
      
      // 基础扩展 - 使用过滤方法移除可能的无效扩展
      let baseExtensions: Extension[] = [
        historyExt,
        keyMapExt, 
        historyKeyMapExt,
        highlightExt,
        syntaxExt,
        langExtension,
        themeExt
      ].filter(ext => ext !== null && ext !== undefined);
      
      // 添加暗色主题（如果需要）
      if (isDarkTheme) {
        try {
          baseExtensions.push(oneDark);
        } catch (e) {
          console.warn("添加暗色主题失败:", e);
        }
      }
      
      // 行号扩展（可切换）
      try {
        const lineNumberExt = showLineNumbers ? lineNumbers() : [];
        const lineNumberCompartment = lineNumbersConfig.of(lineNumberExt);
        baseExtensions.push(lineNumberCompartment);
      } catch (e) {
        console.warn("创建行号扩展失败:", e);
      }
      
      // 使用Context中的实例创建监听器
      let leftUpdateListener, rightUpdateListener;
      try {
        leftUpdateListener = cm.EditorView.updateListener.of(update => {
          if (update.docChanged) {
            onLeftCodeChange(update.state.doc.toString());
          }
        });
      } catch (e) {
        console.warn("创建左侧更新监听器失败:", e);
        leftUpdateListener = [];
      }
      
      try {
        rightUpdateListener = cm.EditorView.updateListener.of(update => {
          if (update.docChanged) {
            onRightCodeChange(update.state.doc.toString());
          }
        });
      } catch (e) {
        console.warn("创建右侧更新监听器失败:", e);
        rightUpdateListener = [];
      }
      
      console.log("创建 MergeView 参数:", {
        a: { doc: leftCode.length, extensions: baseExtensions.length },
        b: { doc: rightCode.length, extensions: baseExtensions.length },
        parent: mergeContainerRef.current,
        highlightChanges: showDiffHighlight,
        gutter: showDiffHighlight,
        collapseUnchanged: showInlineDiff
      });
      
      // 使用Context创建MergeView实例
      try {
        // 创建极简配置，降低失败几率
        const minimalConfig = {
          a: {
            doc: leftCode,
            extensions: []
          },
          b: {
            doc: rightCode,
            extensions: []
          },
          parent: mergeContainerRef.current
        };
        
        // 尝试使用完整配置
        const fullConfig = {
          a: {
            doc: leftCode,
            extensions: [...baseExtensions, leftUpdateListener]
          },
          b: {
            doc: rightCode,
            extensions: [...baseExtensions, rightUpdateListener]
          },
          parent: mergeContainerRef.current,
          highlightChanges: showDiffHighlight,
          gutter: showDiffHighlight,
          collapseUnchanged: showInlineDiff ? { margin: 5 } : undefined,
          revertControls: "a-to-b"
        };
        
        // 首先尝试完整配置
        let mergeView;
        try {
          mergeView = cm.createMergeView(fullConfig);
        } catch (fullConfigError) {
          console.warn("使用完整配置创建失败，尝试最小配置:", fullConfigError);
          // 回退到最小配置
          mergeView = cm.createMergeView(minimalConfig);
        }
        
        console.log("MergeView 创建成功:", mergeView);
        
        mergeViewRef.current = mergeView as unknown as IMergeView;
        setLoading(false);
      } catch (mergeViewError) {
        console.error("创建 MergeView 实例失败，回退到基本文本区域:", mergeViewError);
        
        // 回退：使用简单的textarea作为应急方案
        if (mergeContainerRef.current) {
          try {
            const leftTextarea = document.createElement('textarea');
            leftTextarea.value = leftCode;
            leftTextarea.style.width = '48%';
            leftTextarea.style.height = '100%';
            leftTextarea.style.resize = 'none';
            leftTextarea.style.margin = '0 1%';
            leftTextarea.addEventListener('input', (e) => {
              onLeftCodeChange((e.target as HTMLTextAreaElement).value);
            });
            
            const rightTextarea = document.createElement('textarea');
            rightTextarea.value = rightCode;
            rightTextarea.style.width = '48%';
            rightTextarea.style.height = '100%';
            rightTextarea.style.resize = 'none';
            rightTextarea.style.margin = '0 1%';
            rightTextarea.addEventListener('input', (e) => {
              onRightCodeChange((e.target as HTMLTextAreaElement).value);
            });
            
            const container = document.createElement('div');
            container.style.display = 'flex';
            container.style.width = '100%';
            container.style.height = '100%';
            container.appendChild(leftTextarea);
            container.appendChild(rightTextarea);
            
            mergeContainerRef.current.innerHTML = '';
            mergeContainerRef.current.appendChild(container);
            
            setLoading(false);
            setError(null);
            return;
          } catch (fallbackError) {
            console.error("创建回退文本区域也失败:", fallbackError);
          }
        }
        
        throw new Error(`创建编辑器失败: ${mergeViewError instanceof Error ? mergeViewError.message : String(mergeViewError)}`);
      }
      
    } catch (err) {
      console.error("创建 CodeMirror MergeView 时出错:", err);
      setError(`创建编辑器失败: ${err instanceof Error ? err.message : String(err)}`);
      setLoading(false);
    }
  }, [leftCode, rightCode, language, height, showLineNumbers, showDiffHighlight, showInlineDiff, onLeftCodeChange, onRightCodeChange, cm]);
  
  // 避免水合作用不匹配问题，并初始化
  useEffect(() => {
    setMounted(true);
    
    // 使用一个小延迟确保 DOM 已经完全渲染
    const timer = setTimeout(() => {
      initializeMergeView();
    }, 100);
    
    return () => {
      clearTimeout(timer);
      if (mergeViewRef.current) {
        try {
          mergeViewRef.current.destroy();
        } catch (e) {
          console.error("组件卸载时清理出错:", e);
        }
        mergeViewRef.current = null;
      }
    };
  }, [initializeMergeView]);
  
  // 监听主题变化
  useEffect(() => {
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.attributeName === 'class' && 
            document.documentElement.classList.contains('dark') !== 
            document.documentElement.classList.contains('light')) {
          // 主题发生变化，重新初始化编辑器
          console.log("主题变化，重新初始化编辑器");
          initializeMergeView();
        }
      });
    });
    
    observer.observe(document.documentElement, { attributes: true });
    
    return () => {
      observer.disconnect();
    };
  }, [initializeMergeView]);
  
  // 更新行号显示
  useEffect(() => {
    if (!mergeViewRef.current) return;
    
    try {
      const leftView = mergeViewRef.current.original;
      const rightView = mergeViewRef.current.editor;
      
      leftView.dispatch({
        effects: lineNumbersConfig.reconfigure(showLineNumbers ? lineNumbers() : [])
      });
      
      rightView.dispatch({
        effects: lineNumbersConfig.reconfigure(showLineNumbers ? lineNumbers() : [])
      });
    } catch (err) {
      console.error("更新行号显示时出错:", err);
    }
  }, [showLineNumbers]);
  
  // 当代码或配置变化时重新初始化
  useEffect(() => {
    if (mounted && mergeContainerRef.current) {
      // 在下一个事件循环执行，确保状态更新已经完成
      const timer = setTimeout(() => {
        initializeMergeView();
      }, 0);
      
      return () => clearTimeout(timer);
    }
  }, [leftCode, rightCode, language, showDiffHighlight, showInlineDiff, mounted, initializeMergeView]);

  // 加载示例代码的函数
  const loadExampleCode = (exampleType: string) => {
    // 确保示例代码类型存在
    if (exampleCodes[exampleType as keyof typeof exampleCodes]) {
      const example = exampleCodes[exampleType as keyof typeof exampleCodes];
      onLeftCodeChange(example.left);
      onRightCodeChange(example.right);
    }
  };

  if (!mounted) {
    return <Skeleton className="w-full h-[70vh] rounded-md" />;
  }

  return (
    <div className="flex flex-col w-full h-full relative">
      <div className="flex items-center space-x-2 absolute top-0 left-0 right-0 z-10 bg-background/50 backdrop-blur-sm p-2 rounded-t-md">
        <div className="flex space-x-2 justify-between w-full">
          <div className="flex space-x-2">
            <Button 
              variant="outline" 
              size="sm" 
              onClick={() => loadExampleCode("javascript")}
              className="h-7 px-2 cursor-pointer"
            >
              <Code className="h-3.5 w-3.5 mr-1" />
              JavaScript
            </Button>
            <Button 
              variant="outline" 
              size="sm" 
              onClick={() => loadExampleCode("typescript")}
              className="h-7 px-2 cursor-pointer"
            >
              <Code className="h-3.5 w-3.5 mr-1" />
              TypeScript
            </Button>
            <Button 
              variant="outline" 
              size="sm" 
              onClick={() => loadExampleCode("react")}
              className="h-7 px-2 cursor-pointer"
            >
              <Code className="h-3.5 w-3.5 mr-1" />
              React
            </Button>
          </div>
          
          <div className="flex space-x-2">
            <Button 
              variant="outline" 
              size="sm" 
              onClick={onPasteLeft}
              className="h-7 px-2 cursor-pointer"
            >
              <Clipboard className="h-3.5 w-3.5 mr-1" />
              粘贴左侧
            </Button>
            <Button 
              variant="outline" 
              size="sm" 
              onClick={onCopyLeft}
              className="h-7 px-2 cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5 mr-1" />
              复制左侧
            </Button>
          </div>
          
          <div className="flex space-x-2">
            <Button 
              variant="outline" 
              size="sm" 
              onClick={onPasteRight}
              className="h-7 px-2 cursor-pointer"
            >
              <Clipboard className="h-3.5 w-3.5 mr-1" />
              粘贴右侧
            </Button>
            <Button 
              variant="outline" 
              size="sm" 
              onClick={onCopyRight}
              className="h-7 px-2 cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5 mr-1" />
              复制右侧
            </Button>
          </div>
        </div>
      </div>
      
      <div 
        ref={mergeContainerRef} 
        className="w-full mt-12 border border-border rounded-md" 
        style={{
          height: typeof height === 'number' ? `${height}px` : height,
          minHeight: "300px",
          position: "relative"
        }}
      />
      
      {/* 加载状态和错误提示 */}
      {(loading || error || !mergeViewRef.current) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center mt-12 text-muted-foreground">
          {loading && (
            <div className="flex items-center space-x-2">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>正在加载编辑器...</span>
            </div>
          )}
          
          {error && (
            <div className="text-destructive flex flex-col items-center">
              <p className="mb-2">错误: {error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={initializeMergeView}
                className="mt-2"
              >
                <RefreshCw className="h-4 w-4 mr-1" />
                重试
              </Button>
            </div>
          )}
          
          {!loading && !error && !mergeViewRef.current && (
            <div className="flex flex-col items-center">
              <p className="mb-2">编辑器加载异常</p>
              <Button
                variant="outline"
                size="sm"
                onClick={initializeMergeView}
                className="mt-2"
              >
                <RefreshCw className="h-4 w-4 mr-1" />
                重试
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
} 