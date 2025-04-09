"use client";

import { useRef, useEffect, useState } from 'react';
import { MergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { javascript } from "@codemirror/lang-javascript";

export default function MergeViewTest() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  useEffect(() => {
    if (!containerRef.current) return;
    
    // 清理现有内容
    containerRef.current.innerHTML = '';
    
    try {
      console.log("创建 MergeView 测试实例");
      
      // 创建 MergeView 实例
      const view = new MergeView({
        a: {
          doc: "// 左侧代码\nfunction test() {\n  return 'Hello';\n}",
          extensions: [
            javascript(),
            lineNumbers(),
            EditorView.editable.of(true)
          ]
        },
        b: {
          doc: "// 右侧代码\nfunction test() {\n  return 'Hello World';\n}",
          extensions: [
            javascript(),
            lineNumbers(),
            EditorView.editable.of(true)
          ]
        },
        parent: containerRef.current,
        highlightChanges: true,
        gutter: true
      });
      
      console.log("MergeView 测试实例创建成功:", view);
      setLoaded(true);
      setError(null);
      
      return () => {
        try {
          view.destroy();
        } catch (err) {
          console.error("销毁 MergeView 时出错:", err);
        }
      };
    } catch (err) {
      console.error("创建 MergeView 测试实例失败:", err);
      setError(err instanceof Error ? err.message : String(err));
      setLoaded(false);
    }
  }, []);
  
  return (
    <div>
      <h2 className="text-xl font-bold mb-4">MergeView 测试</h2>
      
      <div className="border rounded-md overflow-hidden bg-card">
        <div 
          ref={containerRef}
          className="h-[400px] w-full"
        ></div>
      </div>
      
      <div className="mt-4">
        {loaded ? (
          <p className="text-green-500 font-medium">✓ MergeView 加载成功</p>
        ) : (
          <div>
            <p className="text-red-500 font-medium">✗ MergeView 加载失败</p>
            {error && (
              <p className="text-sm text-muted-foreground mt-1 bg-red-50 dark:bg-red-900/20 p-2 rounded">
                错误: {error}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
} 