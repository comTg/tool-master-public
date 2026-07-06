"use client";

import { useState, useEffect, useRef } from "react";
// 用 PrismAsyncLight 按需异步加载高亮核心,仅注册 json 语法,避免顶层引入全量 refractor(PERF-06)
import { PrismAsyncLight as SyntaxHighlighter } from "react-syntax-highlighter";
import jsonLang from "react-syntax-highlighter/dist/esm/languages/prism/json";
import vscDarkPlus from "react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus";

SyntaxHighlighter.registerLanguage("json", jsonLang);
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { FullScreen, useFullScreenHandle } from "react-full-screen";
import {
  Download,
  Copy,
  Trash2,
  Save,
  FolderOpen,
  FileCode,
  Minimize2,
  Maximize2
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { CollapsibleJson } from "./CollapsibleJson";

interface JsonFormatterProps {
  inputText: string;
  setInputText: (text: string) => void;
}

export default function JsonFormatter({ inputText, setInputText }: JsonFormatterProps) {
  const [formattedJson, setFormattedJson] = useState<string>("");
  const [parsedJson, setParsedJson] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [showLineNumbers, setShowLineNumbers] = useState<boolean>(true);
  const [isCompressed, setIsCompressed] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [collapsible, setCollapsible] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<"syntax" | "tree">("tree");
  const fullScreenHandle = useFullScreenHandle();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    formatJson();
  }, [inputText, isCompressed]);

  const formatJson = () => {
    if (!inputText.trim()) {
      setFormattedJson("");
      setParsedJson(null);
      setError(null);
      return;
    }

    try {
      const parsed = JSON.parse(inputText);
      setParsedJson(parsed);
      
      if (isCompressed) {
        setFormattedJson(JSON.stringify(parsed));
      } else {
        setFormattedJson(JSON.stringify(parsed, null, 2));
      }
      setError(null);
    } catch (err) {
      if (err instanceof Error) {
        setError(`JSON解析错误: ${err.message}`);
      } else {
        setError("未知的JSON解析错误");
      }
      setFormattedJson("");
      setParsedJson(null);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formattedJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("复制失败:", err);
      toast.error("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const handleDownload = () => {
    if (!formattedJson) return;

    const blob = new Blob([formattedJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "formatted_json.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSave = () => {
    localStorage.setItem("savedJson", formattedJson);
    toast.success("JSON 已保存!");
  };

  // FUNC-07:读取此前保存的 JSON(此前只写不读)
  const handleLoadSaved = () => {
    const saved = localStorage.getItem("savedJson");
    if (saved) {
      setInputText(saved);
      toast.success("已读取保存的 JSON");
    } else {
      toast.info("没有已保存的 JSON");
    }
  };

  const handleClear = () => {
    setInputText("");
    setFormattedJson("");
    setParsedJson(null);
    setError(null);
  };

  return (
    <div className="flex flex-col w-full gap-6 overflow-x-hidden" ref={containerRef}>
      <FullScreen handle={fullScreenHandle}>
        <div
          className={`flex flex-col w-full ${
            fullScreenHandle.active ? "h-screen bg-background p-4" : ""
          }`}
        >
          {/* 响应式布局：小屏上下、大屏左右 */}
          <div className={`flex flex-col md:flex-row gap-6 ${
            fullScreenHandle.active ? "h-screen" : ""
          }`}>
            {/* 输入区域 */}
            <div className={`flex flex-col gap-2 w-full md:w-1/2 ${
              fullScreenHandle.active ? "h-1/2 md:h-full" : "h-[250px] md:h-[500px] lg:h-[600px]"
            }`}>
              <div className="flex justify-between items-center">
                <Label htmlFor="json-input" className="text-sm font-medium">
                  输入JSON
                </Label>
                
                {fullScreenHandle.active && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={fullScreenHandle.exit}
                    className="h-7 px-2 text-xs"
                  >
                    <Minimize2 className="h-3.5 w-3.5 mr-1" />
                    退出全屏
                  </Button>
                )}
              </div>
              <textarea
                id="json-input"
                className="h-full w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring overflow-auto"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="请在此输入需要格式化的JSON..."
                style={{
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  overflowWrap: 'break-word'
                }}
              />
            </div>

            {/* 结果展示区域 */}
            <div className={`w-full md:w-1/2 ${
              fullScreenHandle.active ? "h-1/2 md:h-full" : "h-[300px] md:h-[500px] lg:h-[600px]"
            } flex flex-col`}>
              <div className="flex flex-col rounded-md border border-input h-full">
                <div className="bg-muted p-2 rounded-t-md flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center flex-wrap gap-3">
                    <div className="flex items-center gap-1.5">
                      <Switch
                        id="line-numbers"
                        checked={showLineNumbers}
                        onCheckedChange={setShowLineNumbers}
                      />
                      <Label htmlFor="line-numbers" className="text-xs">行号</Label>
                    </div>
                    
                    <div className="flex items-center gap-1.5">
                      <Switch
                        id="compress"
                        checked={isCompressed}
                        onCheckedChange={setIsCompressed}
                      />
                      <Label htmlFor="compress" className="text-xs">压缩</Label>
                    </div>
                    
                    <div className="flex items-center gap-1.5">
                      <Switch
                        id="collapsible"
                        checked={collapsible}
                        onCheckedChange={(checked) => {
                          setCollapsible(checked);
                          setViewMode(checked ? "tree" : "syntax");
                        }}
                      />
                      <Label htmlFor="collapsible" className="text-xs">折叠</Label>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-1 flex-wrap">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleSave}
                      disabled={!formattedJson}
                      className="h-7 px-2 text-xs"
                    >
                      <Save className="h-3.5 w-3.5 mr-1" />
                      保存
                    </Button>

                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleLoadSaved}
                      className="h-7 px-2 text-xs"
                    >
                      <FolderOpen className="h-3.5 w-3.5 mr-1" />
                      读取已保存
                    </Button>

                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleCopy}
                      disabled={!formattedJson}
                      className="h-7 px-2 text-xs"
                    >
                      <Copy className="h-3.5 w-3.5 mr-1" />
                      {copied ? "已复制" : "复制"}
                    </Button>
                    
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleDownload}
                      disabled={!formattedJson}
                      className="h-7 px-2 text-xs"
                    >
                      <Download className="h-3.5 w-3.5 mr-1" />
                      下载
                    </Button>
                    
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleClear}
                      className="h-7 px-2 text-xs"
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1" />
                      清空
                    </Button>
                    
                    {!fullScreenHandle.active && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={fullScreenHandle.enter}
                        className="h-7 px-2 text-xs"
                      >
                        <Maximize2 className="h-3.5 w-3.5 mr-1" />
                        全屏
                      </Button>
                    )}
                  </div>
                </div>
                
                <div 
                  className="relative overflow-auto json-viewer-container flex-1 bg-background rounded-b-md"
                  style={{
                    overflow: 'auto',
                    overflowX: 'hidden'
                  }}
                >
                  {error ? (
                    <div className="p-4 text-red-500">{error}</div>
                  ) : formattedJson ? (
                    viewMode === "syntax" ? (
                      <SyntaxHighlighter
                        language="json"
                        style={vscDarkPlus}
                        showLineNumbers={showLineNumbers}
                        wrapLines={true}
                        wrapLongLines={true}
                        customStyle={{
                          margin: 0,
                          borderRadius: '0 0 6px 6px',
                          height: '100%',
                          backgroundColor: 'transparent',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          overflowWrap: 'break-word',
                          width: '100%',
                          maxWidth: '100%'
                        }}
                        codeTagProps={{
                          style: {
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            overflowWrap: 'break-word'
                          }
                        }}
                      >
                        {formattedJson}
                      </SyntaxHighlighter>
                    ) : (
                      <div className="p-4 h-full overflow-auto" style={{ overflowX: 'hidden' }}>
                        <CollapsibleJson 
                          data={parsedJson} 
                          initialCollapsed={false}
                          level={0}
                        />
                      </div>
                    )
                  ) : (
                    <div className="flex flex-col items-center justify-center p-10 text-muted-foreground h-full">
                      <FileCode className="h-10 w-10 mb-4" />
                      <p>格式化后的JSON将显示在这里</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </FullScreen>
    </div>
  );
} 