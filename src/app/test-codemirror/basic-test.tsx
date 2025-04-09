"use client";

import { useRef, useEffect } from 'react';
import { EditorView, basicSetup } from "codemirror";
import { EditorState } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";

export default function BasicTest() {
  const editorRef = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    if (!editorRef.current) return;
    
    // 清理现有内容
    editorRef.current.innerHTML = '';
    
    let view: EditorView | null = null;
    
    try {
      const startState = EditorState.create({
        doc: "function hello() {\n  console.log('Hello world!');\n}\n\nhello();",
        extensions: [
          basicSetup,
          javascript()
        ]
      });
      
      view = new EditorView({
        state: startState,
        parent: editorRef.current
      });
      
      console.log("BasicTest: EditorView created successfully", view);
    } catch (error) {
      console.error("BasicTest: Failed to create EditorView", error);
    }
    
    return () => {
      if (view) {
        try {
          view.destroy();
        } catch (e) {
          console.error("BasicTest: Error destroying view", e);
        }
      }
    };
  }, []);
  
  return (
    <div className="p-4">
      <h2 className="text-xl font-bold mb-4">基础 CodeMirror 测试</h2>
      <div 
        ref={editorRef} 
        className="border border-border rounded-md overflow-hidden h-[300px]"
      />
    </div>
  );
} 