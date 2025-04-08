"use client";

import { useState, useRef, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Play, Trash2, Maximize2, Minimize2, ChevronDown, Terminal, Copy, Check } from "lucide-react";
import { FullScreen, useFullScreenHandle } from "react-full-screen";
import CodeEditor from "./CodeEditor";
import { cn } from "@/lib/utils";

// 默认的JavaScript代码示例
const DEFAULT_CODE = `// 在这里编写JavaScript代码
function greet(name) {
  return \`Hello, \${name}!\`;
}

// 输出示例
console.log(greet("世界"));

// 可以尝试一些简单的DOM操作
const div = document.createElement("div");
div.textContent = "动态创建的元素";
div.style.color = "blue";
div.style.padding = "8px";
div.style.border = "1px solid #ccc";
div.style.borderRadius = "4px";

// 返回结果将在下方显示
div;`;

// localStorage的键名
const CODE_STORAGE_KEY = "saved-code";

interface ConsoleOutput {
  type: "log" | "info" | "warn" | "error" | "result";
  content: string;
}

interface CodeExecutorProps {
  initialCode?: string;
  title?: string;
  description?: string;
}

export default function CodeExecutor({ 
  initialCode = 'console.log("Hello, world!");',
  title = "代码编辑器",
  description
}: CodeExecutorProps) {
  const [code, setCode] = useState<string>(initialCode);
  const [outputs, setOutputs] = useState<ConsoleOutput[]>([]);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [showResults, setShowResults] = useState<boolean>(false);
  const fullScreenHandle = useFullScreenHandle();
  const containerRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  // 从localStorage加载代码
  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const savedCode = localStorage.getItem(CODE_STORAGE_KEY);
        if (savedCode) {
          setCode(savedCode);
        }
      } catch (error) {
        console.error('从localStorage加载代码失败:', error);
      }
    }
  }, []);

  // 将代码保存到localStorage
  const saveCodeToStorage = (codeToSave: string) => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(CODE_STORAGE_KEY, codeToSave);
      } catch (error) {
        console.error('保存代码到localStorage失败:', error);
      }
    }
  };

  // 更新代码并保存到localStorage
  const handleCodeChange = (newCode: string) => {
    setCode(newCode);
    saveCodeToStorage(newCode);
  };

  // 执行代码
  const executeCode = () => {
    setIsExecuting(true);
    setOutputs([]);

    // 创建一个新的输出数组
    const newOutputs: ConsoleOutput[] = [];

    try {

      const workerScript = `
          self.onmessage = async function(e) {
            const formatOutput = (output) => {
              if (output === null) {
                return "null";
              }
              
              if (output === undefined) {
                return "undefined";
              }
              
              if (typeof output === "object") {
                // 处理DOM元素
                if (output instanceof HTMLElement) {
                  return output.outerHTML;
                }
                
                try {
                  return JSON.stringify(output, null, 2);
                } catch {
                  return String(output);
                }
              }
              
              return String(output);
            };
            const formatArgs = (args) => {
              return args?.map(arg => formatOutput(arg)).join(" ");
            };
            let output = [];
            const originalConsoleLog = console.log;
            const originalConsoleInfo = console.info;
            const originalConsoleWarn = console.warn;
            const originalConsoleError = console.error;
            console.log = function(...args) {
                originalConsoleLog.apply(console, args);
                output.push({
                  type: "log",
                  content: formatArgs(args)
                })
            };
            console.info = function(...args) {
              originalConsoleInfo.apply(console, args);
              output.push({
                type: "info",
                content: formatArgs(args)
              })
            };
            console.warn = function(...args) {
              originalConsoleWarn.apply(console, args);
              output.push({
                type: "warn",
                content: formatArgs(args)
              })
            };
            console.error = function(...args) {
              originalConsoleError.apply(console, args);
              output.push({
                type: "error",
                content: formatArgs(args)
              })
            };
            try {
                // 将用户代码包装为 async 函数
                const userCode = async () => {
                    ${code}
                };
                const result = await userCode();
                output.push({
                  type: "log",
                  content: formatArgs(result)
                })
                self.postMessage({ result: output });
            } catch (error) {
                self.postMessage({ error: error.message });
            } finally {
                console.log = originalConsoleLog; // 恢复 console.log
                console.info = originalConsoleInfo;
                console.warn = originalConsoleWarn;
                console.error = originalConsoleError;
            }
          }
      `;

      const blob = new Blob([workerScript], { type: 'application/javascript' });
      const worker = new Worker(URL.createObjectURL(blob));
      worker.onmessage = function (e) {
        if (e.data.error) {
          newOutputs.push({
            type: "error",
            content: e.data.error
          });
        } else {
          newOutputs.push(...e.data.result);
        }
        setOutputs(newOutputs);
        if (newOutputs.length > 0) {
          setShowResults(true);
        }
        setIsExecuting(false);
        worker.terminate();
      }
      worker.postMessage({});
      // // 拦截控制台输出
      // const originalConsole = {
      //   log: console.log,
      //   info: console.info,
      //   warn: console.warn,
      //   error: console.error
      // };

      // // 重写console方法
      // console.log = (...args: unknown[]) => {
      //   originalConsole.log(...args);
      //   newOutputs.push({
      //     type: "log",
      //     content: formatArgs(args)
      //   });
      // };

      // console.info = (...args: unknown[]) => {
      //   originalConsole.info(...args);
      //   newOutputs.push({
      //     type: "info",
      //     content: formatArgs(args)
      //   });
      // };

      // console.warn = (...args: unknown[]) => {
      //   originalConsole.warn(...args);
      //   newOutputs.push({
      //     type: "warn",
      //     content: formatArgs(args)
      //   });
      // };

      // console.error = (...args: unknown[]) => {
      //   originalConsole.error(...args);
      //   newOutputs.push({
      //     type: "error",
      //     content: formatArgs(args)
      //   });
      // };

      // 创建一个支持异步执行的函数
      // const executeAsync = async () => {
      //   try {
      //     // 包装代码以支持异步执行
      //     const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
          
      //     // 分别执行主要代码和最后表达式
      //     const mainCode = code.trim();
      //     const lastExpression = extractLastExpression(code);
          
      //     // 执行主代码
      //     await new AsyncFunction(mainCode)();
          
      //     // 执行最后表达式并获取结果(如果有)
      //     if (lastExpression && !lastExpression.includes("return undefined")) {
      //       const resultFunc = new AsyncFunction(`return ${lastExpression.replace("return ", "")}`);
      //       const result = await resultFunc();
            
      //       if (result !== undefined) {
      //         newOutputs.push({
      //           type: "result",
      //           content: formatOutput(result)
      //         });
      //       }
      //     }
          
      //     // 更新UI
      //     setOutputs([...newOutputs]);
      //     if (newOutputs.length > 0) {
      //       setShowResults(true);
      //     }
      //   } catch (error) {
      //     newOutputs.push({
      //       type: "error",
      //       content: error instanceof Error ? error.message : String(error)
      //     });
          
      //     // 更新UI显示错误
      //     setOutputs([...newOutputs]);
      //     setShowResults(true);
      //   } finally {
      //     // 恢复原始控制台方法
      //     console.log = originalConsole.log;
      //     console.info = originalConsole.info;
      //     console.warn = originalConsole.warn;
      //     console.error = originalConsole.error;
      //     setIsExecuting(false);
      //   }
      // };
      // // 执行异步代码
      // executeAsync();
      return; // 立即返回，异步执行将在后台继续

    } catch (error) {
      // 处理初始化阶段的错误
      newOutputs.push({
        type: "error",
        content: error instanceof Error ? error.message : String(error)
      });

      // 恢复原始控制台方法
      console.log = console.log;
      console.info = console.info;
      console.warn = console.warn;
      console.error = console.error;
      
      setOutputs(newOutputs);
      setIsExecuting(false);
      
      if (newOutputs.length > 0) {
        setShowResults(true);
      }
    }
  };

  // 清空代码
  const clearCode = () => {
    setCode("");
    setOutputs([]);
    setShowResults(false);
    saveCodeToStorage("");
  };

  // 加载示例代码
  const loadExampleCode = () => {
    setCode(DEFAULT_CODE);
    saveCodeToStorage(DEFAULT_CODE);
  };
  
  // 格式化输出
  const formatOutput = (output: unknown): string => {
    if (output === null) {
      return "null";
    }
    
    if (output === undefined) {
      return "undefined";
    }
    
    if (typeof output === "object") {
      // 处理DOM元素
      if (output instanceof HTMLElement) {
        return output.outerHTML;
      }
      
      try {
        return JSON.stringify(output, null, 2);
      } catch {
        return String(output);
      }
    }
    
    return String(output);
  };
  
  // 格式化控制台参数
  const formatArgs = (args: unknown[]): string => {
    return args.map(arg => formatOutput(arg)).join(" ");
  };
  
  // 提取代码中的最后一个表达式
  const extractLastExpression = (code: string): string => {
    const lines = code.split("\n").filter(line => 
      line.trim() && !line.trim().startsWith("//")
    );
    
    if (lines.length === 0) return "";
    
    const lastLine = lines[lines.length - 1].trim();
    
    // 如果最后一行不是表达式（例如，以分号结尾），则返回 undefined
    if (lastLine.endsWith(";")) {
      return "return undefined;";
    }
    
    return `return ${lastLine}`;
  };

  // 切换全屏
  const toggleFullScreen = () => {
    if (fullScreenHandle.active) {
      fullScreenHandle.exit();
      // 给Monaco编辑器一点时间来重新渲染
      setTimeout(() => {
        // 强制重新计算布局
        if (containerRef.current) {
          // 尝试重置布局
          document.body.style.overflowX = 'hidden';
          const container = containerRef.current;
          const width = container.parentElement?.clientWidth || container.clientWidth;
          container.style.width = `${width}px`;
          container.style.maxWidth = '100%';
          
          // 触发全局resize事件
          const event = new Event('resize');
          window.dispatchEvent(event);
          
          // 再次延迟100ms恢复正常流式布局
          setTimeout(() => {
            container.style.width = '';
            container.style.maxWidth = '';
          }, 100);
        }
      }, 100);
    } else {
      fullScreenHandle.enter();
      // 进入全屏后触发resize事件
      setTimeout(() => {
        const event = new Event('resize');
        window.dispatchEvent(event);
      }, 100);
    }
    setIsFullscreen(!fullScreenHandle.active);
  };

  // 切换结果面板显示
  const toggleResults = () => {
    setShowResults(!showResults);
  };

  // 计算编辑器高度
  const editorHeight = fullScreenHandle.active ? "100%" : "650px";

  // 复制代码
  const handleCopyCode = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="w-full relative" ref={containerRef}>
      <FullScreen handle={fullScreenHandle}>
        <div className={`${fullScreenHandle.active ? 'h-screen w-screen bg-background p-4 flex flex-col' : 'w-full max-w-full overflow-hidden'}`}>
          <div className={`flex ${fullScreenHandle.active ? 'justify-end mb-2' : 'hidden'}`}>
            <Button 
              onClick={fullScreenHandle.exit}
              variant="outline"
              size="sm"
              className="cursor-pointer"
            >
              <Minimize2 className="mr-2 h-4 w-4" />
              退出全屏
            </Button>
          </div>
          
          {/* 代码编辑区域 */}
          <div className={`w-full max-w-full ${fullScreenHandle.active ? 'flex-1 flex flex-col' : ''}`}>
            <Card className={`${fullScreenHandle.active ? 'h-full flex flex-col' : 'w-full max-w-full'}`}>
              <CardHeader className={cn("flex justify-between flex-row items-center p-4 pb-0", 
                isFullscreen && "flex-shrink-0")}>
                <div className="flex gap-2 items-center">
                  <CardTitle className="text-lg">{title || "代码编辑器"}</CardTitle>
                  {description && (
                    <CardDescription>{description}</CardDescription>
                  )}
                  <Button
                    onClick={loadExampleCode}
                    variant="ghost"
                    size="sm"
                    className="cursor-pointer"
                  >
                    加载示例
                  </Button>
                </div>
                <div className="flex items-center gap-2">
                  <Button 
                    onClick={clearCode}
                    variant="outline"
                    size="sm"
                    className="cursor-pointer"
                  >
                    <Trash2 className="mr-1 h-4 w-4" />
                    清空
                  </Button>
                  <Button
                    onClick={executeCode}
                    variant="default"
                    size="sm"
                    disabled={isExecuting}
                    className="cursor-pointer"
                  >
                    <Play className="mr-1 h-4 w-4" />
                    运行代码
                  </Button>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground" 
                      title="复制代码"
                      onClick={handleCopyCode}
                    >
                      {copied ? 
                        <Check className="h-4 w-4" /> : 
                        <Copy className="h-4 w-4" />
                      }
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground"
                      title={isFullscreen ? "退出全屏" : "全屏"}
                      onClick={toggleFullScreen}
                    >
                      {isFullscreen ? 
                        <Minimize2 className="h-4 w-4" /> : 
                        <Maximize2 className="h-4 w-4" />
                      }
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className={`pb-0 ${fullScreenHandle.active ? 'flex-1 h-full' : ''} overflow-hidden`}>
                <div className={`${fullScreenHandle.active ? 'h-full' : ''}`}>
                  <CodeEditor
                    value={code}
                    onChange={handleCodeChange}
                    language="javascript"
                    height={editorHeight}
                  />
                </div>
              </CardContent>
            </Card>
          </div>
          
          {/* 代码操作悬浮按钮组 */}
          {!fullScreenHandle.active && (
            <div className="fixed bottom-20 left-6 z-40">
              <div className="flex space-x-2">
                <Button 
                  onClick={loadExampleCode}
                  variant="outline"
                  size="icon"
                  className="h-10 w-10 rounded-full shadow-lg cursor-pointer"
                  title="加载示例代码"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-code">
                    <polyline points="16 18 22 12 16 6"></polyline>
                    <polyline points="8 6 2 12 8 18"></polyline>
                  </svg>
                </Button>
                <Button 
                  onClick={clearCode}
                  variant="outline"
                  size="icon"
                  className="h-10 w-10 rounded-full shadow-lg cursor-pointer"
                  title="清空代码"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
                <Button 
                  onClick={executeCode}
                  disabled={isExecuting || !code.trim()}
                  size="icon"
                  className="h-10 w-10 rounded-full shadow-lg cursor-pointer"
                  title="运行代码"
                >
                  <Play className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
          
          {/* 悬浮结果切换按钮 */}
          {outputs.length > 0 && !fullScreenHandle.active && (
            <div className="fixed bottom-20 right-6 z-50">
              <Button 
                onClick={toggleResults}
                className="h-12 w-12 rounded-full shadow-lg cursor-pointer"
                size="icon"
                variant={showResults ? "default" : "outline"}
              >
                <Terminal className="h-5 w-5" />
              </Button>
            </div>
          )}
          
          {/* 抽屉式结果区域 */}
          <div 
            className={`fixed inset-x-0 bottom-0 w-full bg-background border-t border-border shadow-lg transition-transform duration-300 ease-in-out z-40 ${
              showResults && outputs.length > 0 ? 'translate-y-0' : 'translate-y-full'
            } ${fullScreenHandle.active ? 'hidden' : ''}`}
          >
            <div className="container mx-auto p-4 max-w-full overflow-x-hidden">
              <div className="flex justify-between items-center mb-2">
                <CardTitle>执行结果</CardTitle>
                <Button 
                  onClick={toggleResults}
                  variant="ghost"
                  size="sm"
                  className="cursor-pointer"
                >
                  <ChevronDown className="mr-1 h-4 w-4" />
                  收起
                </Button>
              </div>
              
              <div className="bg-black text-white p-4 rounded-md h-[300px] overflow-auto font-mono text-sm">
                {outputs.length === 0 ? (
                  <div className="text-gray-400">运行代码后，结果将显示在这里...</div>
                ) : (
                  <div className="space-y-2">
                    {outputs.map((output, index) => {
                      let className = "text-white";
                      
                      // 根据输出类型设置不同颜色
                      if (output.type === "error") className = "text-red-400";
                      else if (output.type === "warn") className = "text-yellow-400";
                      else if (output.type === "info") className = "text-blue-400";
                      else if (output.type === "result") className = "text-green-400";
                      
                      return (
                        <div key={index} className={className}>
                          {output.type === "result" ? (
                            <>
                              <span className="text-gray-400">→ </span>
                              {output.content.startsWith("<") ? (
                                <div
                                  dangerouslySetInnerHTML={{ __html: output.content }}
                                  className="bg-gray-800 p-2 rounded mt-1"
                                />
                              ) : (
                                <pre className="whitespace-pre-wrap">{output.content}</pre>
                              )}
                            </>
                          ) : (
                            <pre className="whitespace-pre-wrap">{output.content}</pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
          
          {/* 全屏模式下的结果区域 */}
          {fullScreenHandle.active && showResults && outputs.length > 0 && (
            <div className="mt-4 w-full overflow-hidden">
              <Card className="max-w-full">
                <CardHeader className="py-3">
                  <div className="flex justify-between items-center">
                    <CardTitle>执行结果</CardTitle>
                    <Button 
                      onClick={toggleResults}
                      variant="ghost"
                      size="sm"
                      className="cursor-pointer"
                    >
                      <ChevronDown className="mr-1 h-4 w-4" />
                      收起
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="overflow-hidden">
                  <div className="bg-black text-white p-4 rounded-md h-[300px] overflow-auto font-mono text-sm">
                    <div className="space-y-2">
                      {outputs.map((output, index) => {
                        let className = "text-white";
                        
                        // 根据输出类型设置不同颜色
                        if (output.type === "error") className = "text-red-400";
                        else if (output.type === "warn") className = "text-yellow-400";
                        else if (output.type === "info") className = "text-blue-400";
                        else if (output.type === "result") className = "text-green-400";
                        
                        return (
                          <div key={index} className={className}>
                            {output.type === "result" ? (
                              <>
                                <span className="text-gray-400">→ </span>
                                {output.content.startsWith("<") ? (
                                  <div
                                    dangerouslySetInnerHTML={{ __html: output.content }}
                                    className="bg-gray-800 p-2 rounded mt-1"
                                  />
                                ) : (
                                  <pre className="whitespace-pre-wrap">{output.content}</pre>
                                )}
                              </>
                            ) : (
                              <pre className="whitespace-pre-wrap">{output.content}</pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </FullScreen>
    </div>
  );
} 