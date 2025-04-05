"use client";

import { useState, useEffect, useCallback } from "react";
import { Editor } from "@monaco-editor/react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Clipboard, Copy, Code } from "lucide-react";
import Split from "react-split";
import * as diffLib from "diff";
import { editor } from "monaco-editor";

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

interface DiffBlock {
  lineNumber: number;
  value: string;
  added?: boolean;
  removed?: boolean;
}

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
  const [leftEditor, setLeftEditor] = useState<editor.IStandaloneCodeEditor | null>(null);
  const [rightEditor, setRightEditor] = useState<editor.IStandaloneCodeEditor | null>(null);
  const [diffBlocks, setDiffBlocks] = useState<{ left: DiffBlock[], right: DiffBlock[] }>({
    left: [],
    right: []
  });

  // 避免水合作用不匹配问题
  useEffect(() => {
    setMounted(true);
  }, []);

  // 计算代码差异
  useEffect(() => {
    if (!leftCode || !rightCode) return;
    
    // 使用diff库计算差异
    const diffResult = diffLib.diffLines(leftCode, rightCode);
    
    const leftDiffBlocks: DiffBlock[] = [];
    const rightDiffBlocks: DiffBlock[] = [];
    
    let leftLineIndex = 0;
    let rightLineIndex = 0;
    
    diffResult.forEach((part) => {
      if (part.added) {
        // 只在右侧找到的内容
        part.value.split('\n').forEach((line, i) => {
          if (i < part.value.split('\n').length - 1 || line) {
            rightDiffBlocks.push({
              lineNumber: rightLineIndex + 1,
              value: line,
              added: true
            });
            rightLineIndex++;
          }
        });
      } else if (part.removed) {
        // 只在左侧找到的内容
        part.value.split('\n').forEach((line, i) => {
          if (i < part.value.split('\n').length - 1 || line) {
            leftDiffBlocks.push({
              lineNumber: leftLineIndex + 1,
              value: line,
              removed: true
            });
            leftLineIndex++;
          }
        });
      } else {
        // 两侧共有的内容
        part.value.split('\n').forEach((line, i) => {
          if (i < part.value.split('\n').length - 1 || line) {
            leftLineIndex++;
            rightLineIndex++;
          }
        });
      }
    });
    
    console.log('差异块数量:', { 左侧: leftDiffBlocks.length, 右侧: rightDiffBlocks.length });
    setDiffBlocks({ left: leftDiffBlocks, right: rightDiffBlocks });
  }, [leftCode, rightCode]);

  // 处理左侧编辑器挂载
  const handleLeftEditorDidMount = (editor: editor.IStandaloneCodeEditor) => {
    setLeftEditor(editor);
  };

  // 处理右侧编辑器挂载
  const handleRightEditorDidMount = (editor: editor.IStandaloneCodeEditor) => {
    setRightEditor(editor);
  };

  // 将左侧代码应用到右侧
  const applyLeftToRight = useCallback((lineNumber: number, value: string) => {
    if (!rightEditor) return;
    
    const rightModel = rightEditor.getModel();
    if (!rightModel) return;
    
    const rightLineCount = rightModel.getLineCount();
    
    // 查找右侧对应位置
    if (lineNumber <= rightLineCount) {
      const range = {
        startLineNumber: lineNumber,
        startColumn: 1,
        endLineNumber: lineNumber,
        endColumn: rightModel.getLineMaxColumn(lineNumber)
      };
      
      // 应用编辑
      rightEditor.executeEdits("", [
        { range, text: value }
      ]);
    } else {
      // 如果超出当前行数，添加必要的空行然后插入
      const lastLineNumber = rightModel.getLineCount();
      const lastLineContent = rightModel.getLineContent(lastLineNumber);
      
      const range = {
        startLineNumber: lastLineNumber,
        startColumn: lastLineContent.length + 1,
        endLineNumber: lastLineNumber,
        endColumn: lastLineContent.length + 1
      };
      
      // 计算需要插入的内容（包括必要的换行）
      const linesToAdd = lineNumber - lastLineNumber;
      let textToInsert = "";
      for (let i = 0; i < linesToAdd; i++) {
        textToInsert += "\n";
      }
      textToInsert += value;
      
      // 应用编辑
      rightEditor.executeEdits("", [
        { range, text: textToInsert }
      ]);
    }
    
    // 更新代码
    const newRightCode = rightEditor.getValue();
    onRightCodeChange(newRightCode);
  }, [rightEditor, onRightCodeChange]);

  // 将右侧代码应用到左侧
  const applyRightToLeft = useCallback((lineNumber: number, value: string) => {
    if (!leftEditor) return;
    
    const leftModel = leftEditor.getModel();
    if (!leftModel) return;
    
    const leftLineCount = leftModel.getLineCount();
    
    // 查找左侧对应位置
    if (lineNumber <= leftLineCount) {
      const range = {
        startLineNumber: lineNumber,
        startColumn: 1,
        endLineNumber: lineNumber,
        endColumn: leftModel.getLineMaxColumn(lineNumber)
      };
      
      // 应用编辑
      leftEditor.executeEdits("", [
        { range, text: value }
      ]);
    } else {
      // 如果超出当前行数，添加必要的空行然后插入
      const lastLineNumber = leftModel.getLineCount();
      const lastLineContent = leftModel.getLineContent(lastLineNumber);
      
      const range = {
        startLineNumber: lastLineNumber,
        startColumn: lastLineContent.length + 1,
        endLineNumber: lastLineNumber,
        endColumn: lastLineContent.length + 1
      };
      
      // 计算需要插入的内容（包括必要的换行）
      const linesToAdd = lineNumber - lastLineNumber;
      let textToInsert = "";
      for (let i = 0; i < linesToAdd; i++) {
        textToInsert += "\n";
      }
      textToInsert += value;
      
      // 应用编辑
      leftEditor.executeEdits("", [
        { range, text: textToInsert }
      ]);
    }
    
    // 更新代码
    const newLeftCode = leftEditor.getValue();
    onLeftCodeChange(newLeftCode);
  }, [leftEditor, onLeftCodeChange]);

  // 自定义左侧编辑器装饰和差异控制按钮
  useEffect(() => {
    if (!leftEditor || !showDiffHighlight) return;
    
    // 行高亮装饰
    const lineDecorations = diffBlocks.left.map(block => ({
      range: {
        startLineNumber: block.lineNumber,
        startColumn: 1,
        endLineNumber: block.lineNumber,
        endColumn: 1
      },
      options: {
        isWholeLine: true,
        className: 'bg-red-100/40 dark:bg-red-900/20',
        glyphMarginClassName: 'bg-red-200 dark:bg-red-800',
        marginClassName: 'border-l-4 border-red-500',
        linesDecorationsClassName: 'border-l-4 border-red-500',
      }
    }));
    
    // 行内差异控制按钮装饰
    const contentDecorations = diffBlocks.left.map(block => ({
      range: {
        startLineNumber: block.lineNumber,
        startColumn: 1,
        endLineNumber: block.lineNumber,
        endColumn: 1
      },
      options: {
        afterContentClassName: 'inline-diff-control-left',
        after: {
          content: `<span class="inline-arrow-right" title="应用到右侧" data-line="${block.lineNumber}" data-value="${encodeURIComponent(block.value)}">→</span>`,
          inlineClassName: 'inline-diff-marker'
        }
      }
    }));
    
    // 将所有装饰整合起来应用
    const allDecorations = [...lineDecorations, ...contentDecorations];
    
    // 使用deltaDecorations代替createDecorationsCollection
    const decorationIds = leftEditor.deltaDecorations([], allDecorations);
    console.log('左侧装饰器IDs:', decorationIds.length);
    
    // 添加点击事件监听器
    const handleLeftEditorClick = (event: MouseEvent) => {
      console.log('左侧编辑器点击事件', event.target);
      const target = event.target as HTMLElement;
      if (target.classList.contains('inline-arrow-right')) {
        const lineNumber = parseInt(target.getAttribute('data-line') || '0', 10);
        const value = decodeURIComponent(target.getAttribute('data-value') || '');
        console.log('应用左侧到右侧', lineNumber, value);
        if (lineNumber > 0) {
          applyLeftToRight(lineNumber, value);
        }
      }
    };
    
    // 获取编辑器DOM元素并添加事件监听
    const editorDom = leftEditor.getDomNode();
    editorDom?.addEventListener('click', handleLeftEditorClick);
    
    // 清理函数
    return () => {
      editorDom?.removeEventListener('click', handleLeftEditorClick);
    };
  }, [leftEditor, diffBlocks.left, showDiffHighlight, applyLeftToRight]);

  // 自定义右侧编辑器装饰和差异控制按钮
  useEffect(() => {
    if (!rightEditor || !showDiffHighlight) return;
    
    // 行高亮装饰
    const lineDecorations = diffBlocks.right.map(block => ({
      range: {
        startLineNumber: block.lineNumber,
        startColumn: 1,
        endLineNumber: block.lineNumber,
        endColumn: 1
      },
      options: {
        isWholeLine: true,
        className: 'bg-green-100/40 dark:bg-green-900/20',
        glyphMarginClassName: 'bg-green-200 dark:bg-green-800',
        marginClassName: 'border-l-4 border-green-500',
        linesDecorationsClassName: 'border-l-4 border-green-500',
      }
    }));
    
    // 行内差异控制按钮装饰
    const contentDecorations = diffBlocks.right.map(block => ({
      range: {
        startLineNumber: block.lineNumber,
        startColumn: 1,
        endLineNumber: block.lineNumber,
        endColumn: 1
      },
      options: {
        beforeContentClassName: 'inline-diff-control-right',
        before: {
          content: `<span class="inline-arrow-left" title="应用到左侧" data-line="${block.lineNumber}" data-value="${encodeURIComponent(block.value)}">←</span>`,
          inlineClassName: 'inline-diff-marker'
        }
      }
    }));
    
    // 将所有装饰整合起来应用
    const allDecorations = [...lineDecorations, ...contentDecorations];
    // 使用deltaDecorations代替createDecorationsCollection
    const decorationIds = rightEditor.deltaDecorations([], allDecorations);
    console.log('右侧装饰器IDs:', decorationIds.length);
    
    // 添加点击事件监听器
    const handleRightEditorClick = (event: MouseEvent) => {
      console.log('右侧编辑器点击事件', event.target);
      const target = event.target as HTMLElement;
      if (target.classList.contains('inline-arrow-left')) {
        const lineNumber = parseInt(target.getAttribute('data-line') || '0', 10);
        const value = decodeURIComponent(target.getAttribute('data-value') || '');
        console.log('应用右侧到左侧', lineNumber, value);
        if (lineNumber > 0) {
          applyRightToLeft(lineNumber, value);
        }
      }
    };
    
    // 获取编辑器DOM元素并添加事件监听
    const editorDom = rightEditor.getDomNode();
    editorDom?.addEventListener('click', handleRightEditorClick);
    
    // 清理函数
    return () => {
      editorDom?.removeEventListener('click', handleRightEditorClick);
    };
  }, [rightEditor, diffBlocks.right, showDiffHighlight, applyRightToLeft]);

  // 添加自定义CSS样式
  useEffect(() => {
    // 添加自定义样式
    const styleElement = document.createElement('style');
    styleElement.textContent = `
      .inline-diff-marker {
        cursor: pointer;
        user-select: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-weight: bold;
      }
      
      .inline-arrow-right {
        display: inline-flex;
        width: 24px;
        height: 24px;
        background-color: rgba(239, 68, 68, 0.3);
        color: rgb(185, 28, 28);
        border-radius: 50%;
        align-items: center;
        justify-content: center;
        margin-left: 8px;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        position: absolute;
        right: 10px;
        z-index: 10;
      }
      
      .inline-arrow-left {
        display: inline-flex;
        width: 24px;
        height: 24px;
        background-color: rgba(34, 197, 94, 0.3);
        color: rgb(21, 128, 61);
        border-radius: 50%;
        align-items: center;
        justify-content: center;
        margin-right: 8px;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        position: absolute;
        left: 10px;
        z-index: 10;
      }
      
      .dark .inline-arrow-right {
        background-color: rgba(239, 68, 68, 0.5);
        color: rgb(252, 165, 165);
      }
      
      .dark .inline-arrow-left {
        background-color: rgba(34, 197, 94, 0.5);
        color: rgb(134, 239, 172);
      }
      
      .monaco-editor .view-lines {
        position: relative;
      }
      
      .monaco-editor .view-line {
        position: relative;
      }
    `;
    document.head.appendChild(styleElement);
    
    // 清理函数
    return () => {
      document.head.removeChild(styleElement);
    };
  }, []);

  // 添加行内差异高亮
  useEffect(() => {
    if (!showInlineDiff || !leftEditor || !rightEditor) return;
    
    // 这里可以添加字符级别的差异高亮逻辑
    // 目前项目已经有行级别的差异高亮，可以根据需要扩展添加更细粒度的差异高亮
    
  }, [showInlineDiff, leftEditor, rightEditor, leftCode, rightCode]);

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
    <div className="border rounded-md overflow-hidden w-full flex flex-col">
      <div className="bg-muted p-2 flex justify-between items-center">
        <h3 className="text-sm font-medium">示例代码</h3>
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
      </div>
      <Split
        className="flex h-full"
        sizes={[50, 50]}
        minSize={100}
        expandToMin={false}
        gutterSize={10}
        gutterAlign="center"
        snapOffset={30}
        dragInterval={1}
        direction="horizontal"
        cursor="col-resize"
      >
        <div className="h-full overflow-hidden flex flex-col relative">
          <div className="bg-muted p-2 flex justify-between items-center">
            <h3 className="text-sm font-medium">原始文本</h3>
            <div className="flex space-x-2">
              <Button 
                variant="outline" 
                size="sm" 
                onClick={onPasteLeft}
                className="h-7 px-2 cursor-pointer"
              >
                <Clipboard className="h-3.5 w-3.5 mr-1" />
                粘贴
              </Button>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={onCopyLeft}
                className="h-7 px-2 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5 mr-1" />
                复制
              </Button>
            </div>
          </div>
          <Editor
            height={height}
            language={language}
            value={leftCode}
            onChange={(value) => onLeftCodeChange(value || "")}
            options={{
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              fontSize: 14,
              tabSize: 2,
              lineNumbers: showLineNumbers ? 'on' : 'off',
              glyphMargin: true,
              folding: true,
              renderLineHighlightOnlyWhenFocus: true,
              automaticLayout: true,
            }}
            onMount={handleLeftEditorDidMount}
          />
        </div>
        <div className="h-full overflow-hidden flex flex-col relative">
          <div className="bg-muted p-2 flex justify-between items-center">
            <h3 className="text-sm font-medium">目标文本</h3>
            <div className="flex space-x-2">
              <Button 
                variant="outline" 
                size="sm" 
                onClick={onPasteRight}
                className="h-7 px-2 cursor-pointer"
              >
                <Clipboard className="h-3.5 w-3.5 mr-1" />
                粘贴
              </Button>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={onCopyRight}
                className="h-7 px-2 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5 mr-1" />
                复制
              </Button>
            </div>
          </div>
          <Editor
            height={height}
            language={language}
            value={rightCode}
            onChange={(value) => onRightCodeChange(value || "")}
            options={{
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              fontSize: 14,
              tabSize: 2,
              lineNumbers: showLineNumbers ? 'on' : 'off',
              glyphMargin: true,
              folding: true,
              renderLineHighlightOnlyWhenFocus: true,
              automaticLayout: true,
            }}
            onMount={handleRightEditorDidMount}
          />
        </div>
      </Split>
    </div>
  );
} 