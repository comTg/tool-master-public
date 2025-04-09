"use client";

import React, { createContext, useContext, useRef, useState, useEffect } from 'react';
import { Extension } from "@codemirror/state";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { MergeView } from "@codemirror/merge";

// 创建一个上下文来共享CodeMirror的实例和工厂方法
interface CodeMirrorContextType {
  createMergeView: (config: any) => any;
  createEditorState: (config: any) => EditorState;
  createExtension: (config: Extension[]) => Extension;
  EditorView: typeof EditorView;
}

const CodeMirrorContext = createContext<CodeMirrorContextType | null>(null);

// 安全地创建MergeView的函数，处理实例检查问题
function createSafeMergeView(config: any) {
  try {
    // 深度克隆配置对象，避免引用问题
    const safeConfig = JSON.parse(JSON.stringify({
      ...config,
      // 移除无法序列化的部分
      a: { 
        doc: config.a.doc,
        // 这里我们将扩展数组转换为字符串标识符，在后续单独处理
        extensionsId: "left-extensions"
      },
      b: { 
        doc: config.b.doc,
        extensionsId: "right-extensions"
      },
      // 保留其他基本配置
      highlightChanges: config.highlightChanges,
      gutter: config.gutter,
      collapseUnchanged: config.collapseUnchanged ? { margin: config.collapseUnchanged.margin } : undefined,
      revertControls: config.revertControls
    }));
    
    // 重新组装配置对象，加入无法序列化的部分
    const finalConfig = {
      ...safeConfig,
      a: {
        ...safeConfig.a,
        extensions: config.a.extensions
      },
      b: {
        ...safeConfig.b,
        extensions: config.b.extensions
      },
      parent: config.parent
    };
    
    // 使用原始的MergeView构造函数
    return new MergeView(finalConfig);
  } catch (error) {
    console.error("创建MergeView失败:", error);
    // 尝试使用备用方法创建
    try {
      // 直接构造一个最小化的配置
      return new MergeView({
        a: { doc: config.a.doc || "", extensions: [] },
        b: { doc: config.b.doc || "", extensions: [] },
        parent: config.parent
      });
    } catch (fallbackError) {
      console.error("备用创建方法也失败:", fallbackError);
      throw new Error(`无法创建MergeView: ${error}`);
    }
  }
}

/**
 * CodeMirror提供者组件，用于解决多个@codemirror/state实例问题
 * 该组件确保只使用一个统一的CodeMirror模块实例
 */
export function CodeMirrorProvider({ children }: { children: React.ReactNode }) {
  // 延迟初始化，确保在客户端渲染时才创建上下文
  const [contextValue, setContextValue] = useState<CodeMirrorContextType | null>(null);

  useEffect(() => {
    // 只在客户端初始化
    if (typeof window !== 'undefined') {
      setContextValue({
        createMergeView: createSafeMergeView,
        createEditorState: (config) => EditorState.create(config),
        createExtension: (extensions) => extensions,
        EditorView: EditorView
      });
    }
  }, []);

  // 确保在服务器端渲染时不报错
  if (!contextValue) {
    return <>{children}</>;
  }

  return (
    <CodeMirrorContext.Provider value={contextValue}>
      {children}
    </CodeMirrorContext.Provider>
  );
}

/**
 * 使用CodeMirror上下文的钩子
 */
export function useCodeMirror() {
  const context = useContext(CodeMirrorContext);
  if (!context) {
    throw new Error('useCodeMirror必须在CodeMirrorProvider内部使用，或者Provider尚未初始化');
  }
  return context;
} 