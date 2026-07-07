"use client";

import { useState, useCallback, useMemo } from "react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  ArrowLeftRight,
  Clipboard,
  Copy,
  Trash2,
  FileText,
  Columns2,
  Pencil,
  ChevronsRight,
  ChevronsLeft,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import DiffViewer from "./DiffViewer";
import { LANGUAGE_OPTIONS, detectLanguage } from "./syntax";

interface CodeCompareContainerProps {
  initialLeftCode?: string;
  initialRightCode?: string;
}

type ViewMode = "edit" | "compare";

const EXAMPLE_LEFT = `function greet(name) {
  const message = "Hello, " + name;
  console.log(message);
  return message;
}

const users = ["Alice", "Bob"];
greet(users[0]);`;

const EXAMPLE_RIGHT = `function greet(name, greeting = "Hello") {
  const message = \`\${greeting}, \${name}!\`;
  console.log(message);
  return message;
}

const users = ["Alice", "Bob", "Carol"];
users.forEach((u) => greet(u));`;

export default function CodeCompareContainer({
  initialLeftCode = "",
  initialRightCode = "",
}: CodeCompareContainerProps) {
  const [leftCode, setLeftCode] = useState(initialLeftCode);
  const [rightCode, setRightCode] = useState(initialRightCode);
  const [mode, setMode] = useState<ViewMode>(
    initialLeftCode && initialRightCode ? "compare" : "edit"
  );

  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [collapseUnchanged, setCollapseUnchanged] = useState(false);
  const [showLineNumbers, setShowLineNumbers] = useState(true);
  const [showMinimap, setShowMinimap] = useState(true);
  const [language, setLanguage] = useState("auto");

  // "自动检测" 时按内容推断语言
  const effectiveLanguage = useMemo(
    () => (language === "auto" ? detectLanguage(leftCode || rightCode) : language),
    [language, leftCode, rightCode]
  );

  const handleDiffChange = useCallback(
    (side: "left" | "right", value: string) => {
      if (side === "left") setLeftCode(value);
      else setRightCode(value);
    },
    []
  );

  const handleSwap = () => {
    setLeftCode(rightCode);
    setRightCode(leftCode);
  };

  const handleClear = () => {
    setLeftCode("");
    setRightCode("");
    setMode("edit");
  };

  const handleLoadExample = () => {
    setLeftCode(EXAMPLE_LEFT);
    setRightCode(EXAMPLE_RIGHT);
    setMode("compare");
  };

  const handlePaste = async (side: "left" | "right") => {
    try {
      const text = await navigator.clipboard.readText();
      if (side === "left") setLeftCode(text);
      else setRightCode(text);
    } catch {
      toast.error("无法读取剪贴板，请确保已授予剪贴板访问权限");
    }
  };

  const handleCopy = async (side: "left" | "right") => {
    try {
      await navigator.clipboard.writeText(side === "left" ? leftCode : rightCode);
      toast.success("已复制到剪贴板");
    } catch {
      toast.error("无法复制到剪贴板，请确保已授予剪贴板访问权限");
    }
  };

  // 全部采纳：使一侧内容与另一侧完全一致
  const acceptAll = (direction: "toRight" | "toLeft") => {
    if (direction === "toRight") setRightCode(leftCode);
    else setLeftCode(rightCode);
  };

  return (
    <div className="flex flex-col gap-3 w-full">
      {/* 工具栏 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-muted/30 border border-border rounded-lg p-3">
        {/* 模式切换 */}
        <div className="inline-flex rounded-md border border-border overflow-hidden">
          <button
            type="button"
            onClick={() => setMode("edit")}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 text-sm cursor-pointer transition-colors",
              mode === "edit"
                ? "bg-primary text-primary-foreground"
                : "bg-background hover:bg-accent"
            )}
          >
            <Pencil className="h-4 w-4" />
            编辑
          </button>
          <button
            type="button"
            onClick={() => setMode("compare")}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 text-sm cursor-pointer transition-colors border-l border-border",
              mode === "compare"
                ? "bg-primary text-primary-foreground"
                : "bg-background hover:bg-accent"
            )}
          >
            <Columns2 className="h-4 w-4" />
            对比
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleSwap} className="cursor-pointer">
            <ArrowLeftRight className="h-4 w-4 mr-1" />
            交换
          </Button>
          {mode === "compare" && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => acceptAll("toRight")}
                className="cursor-pointer"
                title="用左侧内容替换整个右侧"
              >
                <ChevronsRight className="h-4 w-4 mr-1" />
                全部用左侧
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => acceptAll("toLeft")}
                className="cursor-pointer"
                title="用右侧内容替换整个左侧"
              >
                <ChevronsLeft className="h-4 w-4 mr-1" />
                全部用右侧
              </Button>
            </>
          )}
          <Button variant="outline" size="sm" onClick={handleLoadExample} className="cursor-pointer">
            <FileText className="h-4 w-4 mr-1" />
            示例
          </Button>
          <Button variant="outline" size="sm" onClick={handleClear} className="cursor-pointer">
            <Trash2 className="h-4 w-4 mr-1" />
            清空
          </Button>

          <div className="flex items-center gap-1.5">
            <span className="text-sm text-muted-foreground">语言</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="语法高亮语言"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 选项开关 */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 ml-auto">
          <div className="flex items-center space-x-2">
            <Switch id="opt-line-numbers" checked={showLineNumbers} onCheckedChange={setShowLineNumbers} className="cursor-pointer" />
            <Label htmlFor="opt-line-numbers" className="cursor-pointer text-sm">行号</Label>
          </div>
          <div className="flex items-center space-x-2">
            <Switch id="opt-wrap" checked={wrap} onCheckedChange={setWrap} className="cursor-pointer" />
            <Label htmlFor="opt-wrap" className="cursor-pointer text-sm">自动换行</Label>
          </div>
          <div className="flex items-center space-x-2">
            <Switch id="opt-collapse" checked={collapseUnchanged} onCheckedChange={setCollapseUnchanged} className="cursor-pointer" />
            <Label htmlFor="opt-collapse" className="cursor-pointer text-sm">折叠相同</Label>
          </div>
          <div className="flex items-center space-x-2">
            <Switch id="opt-minimap" checked={showMinimap} onCheckedChange={setShowMinimap} className="cursor-pointer" />
            <Label htmlFor="opt-minimap" className="cursor-pointer text-sm">小地图</Label>
          </div>
          <div className="flex items-center space-x-2">
            <Switch id="opt-ignore-ws" checked={ignoreWhitespace} onCheckedChange={setIgnoreWhitespace} className="cursor-pointer" />
            <Label htmlFor="opt-ignore-ws" className="cursor-pointer text-sm">忽略空白</Label>
          </div>
          <div className="flex items-center space-x-2">
            <Switch id="opt-ignore-case" checked={ignoreCase} onCheckedChange={setIgnoreCase} className="cursor-pointer" />
            <Label htmlFor="opt-ignore-case" className="cursor-pointer text-sm">忽略大小写</Label>
          </div>
        </div>
      </div>

      {mode === "edit" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <EditPane
            label="原始文本"
            value={leftCode}
            onChange={setLeftCode}
            onPaste={() => handlePaste("left")}
            onCopy={() => handleCopy("left")}
          />
          <EditPane
            label="目标文本"
            value={rightCode}
            onChange={setRightCode}
            onPaste={() => handlePaste("right")}
            onCopy={() => handleCopy("right")}
          />
        </div>
      ) : (
        <DiffViewer
          leftText={leftCode}
          rightText={rightCode}
          onChange={handleDiffChange}
          language={effectiveLanguage}
          ignoreWhitespace={ignoreWhitespace}
          ignoreCase={ignoreCase}
          wrap={wrap}
          collapseUnchanged={collapseUnchanged}
          showLineNumbers={showLineNumbers}
          showMinimap={showMinimap}
          height="68vh"
        />
      )}

      <p className="text-xs text-muted-foreground">
        提示：在<span className="font-medium">编辑</span>模式下输入或粘贴两侧文本，切换到
        <span className="font-medium">对比</span>模式查看差异。中间的
        <span className="font-medium"> ← / → </span>
        按钮可将某处差异逐块替换到左侧或右侧，顶部箭头用于在差异间跳转。
      </p>
    </div>
  );
}

interface EditPaneProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onPaste: () => void;
  onCopy: () => void;
}

function EditPane({ label, value, onChange, onPaste, onCopy }: EditPaneProps) {
  return (
    <div className="flex flex-col border border-border rounded-lg overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-muted/40 border-b border-border">
        <span className="text-sm font-medium">{label}</span>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={onPaste} className="h-7 px-2 cursor-pointer" title="从剪贴板粘贴">
            <Clipboard className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="sm" onClick={onCopy} className="h-7 px-2 cursor-pointer" title="复制内容">
            <Copy className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="在此输入或粘贴文本…"
        spellCheck={false}
        className="rounded-none border-0 resize-none font-mono text-[13px] leading-5 h-[62vh] focus-visible:ring-0"
      />
    </div>
  );
}
