"use client";

import { useState } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { ArrowLeftRight, Share2, Copy, Clipboard } from "lucide-react";
import { detectLanguage } from "./utils";
import { CodeMirrorProvider } from "./CodeMirrorProvider";
import ModuleLoader from "./ModuleLoader";

interface CodeCompareContainerProps {
  initialLeftCode?: string;
  initialRightCode?: string;
}

export default function CodeCompareContainer({
  initialLeftCode = "",
  initialRightCode = ""
}: CodeCompareContainerProps) {
  const [leftCode, setLeftCode] = useState(initialLeftCode);
  const [rightCode, setRightCode] = useState(initialRightCode);
  const [compareMode, setCompareMode] = useState<"inline" | "split">("split");
  const [showLineNumbers, setShowLineNumbers] = useState(true);
  const [showDiffHighlight, setShowDiffHighlight] = useState(true);
  const [showInlineDiff, setShowInlineDiff] = useState(true);
  const [language, setLanguage] = useState(() => detectLanguage(initialLeftCode || initialRightCode));

  // 处理从剪贴板粘贴
  const handlePasteLeft = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setLeftCode(text);
      // 如果当前没有设置语言，尝试检测
      if (!language) {
        const detectedLang = detectLanguage(text);
        if (detectedLang) setLanguage(detectedLang);
      }
    } catch (err) {
      console.error("无法读取剪贴板", err);
      alert("无法读取剪贴板。请确保您已授予网站访问剪贴板的权限。");
    }
  };

  const handlePasteRight = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setRightCode(text);
      // 如果当前没有设置语言，尝试检测
      if (!language) {
        const detectedLang = detectLanguage(text);
        if (detectedLang) setLanguage(detectedLang);
      }
    } catch (err) {
      console.error("无法读取剪贴板", err);
      alert("无法读取剪贴板。请确保您已授予网站访问剪贴板的权限。");
    }
  };

  const handleSwapCode = () => {
    const temp = leftCode;
    setLeftCode(rightCode);
    setRightCode(temp);
  };

  const handleCopyLeft = () => {
    navigator.clipboard.writeText(leftCode)
      .then(() => console.log("已复制左侧文本"))
      .catch(err => {
        console.error("复制失败", err);
        alert("无法复制到剪贴板。请确保您已授予网站访问剪贴板的权限。");
      });
  };

  const handleCopyRight = () => {
    navigator.clipboard.writeText(rightCode)
      .then(() => console.log("已复制右侧文本"))
      .catch(err => {
        console.error("复制失败", err);
        alert("无法复制到剪贴板。请确保您已授予网站访问剪贴板的权限。");
      });
  };

  const handleShare = () => {
    // 这里可以实现分享功能，例如生成一个带有两段代码的URL
    alert("分享功能尚未实现");
  };

  return (
    <div className="flex flex-col space-y-4 w-full">
      <div className="flex flex-col md:flex-row gap-4 items-start md:items-center justify-between bg-muted/30 p-3 rounded-lg">
        <div className="flex items-center space-x-4">
          <h3 className="text-lg font-medium">代码对比工具</h3>
          <Button 
            variant="outline" 
            size="sm" 
            onClick={handleSwapCode} 
            className="cursor-pointer"
          >
            <ArrowLeftRight className="h-4 w-4 mr-1" />
            交换文本
          </Button>
          <Button 
            variant="outline" 
            size="sm" 
            onClick={handleShare} 
            className="cursor-pointer"
          >
            <Share2 className="h-4 w-4 mr-1" />
            分享
          </Button>
        </div>

        <div className="flex flex-wrap gap-4">
          <div className="flex items-center space-x-2">
            <Switch
              id="show-line-numbers"
              checked={showLineNumbers}
              onCheckedChange={setShowLineNumbers}
              className="cursor-pointer"
            />
            <Label htmlFor="show-line-numbers" className="cursor-pointer">显示行号</Label>
          </div>
          
          <div className="flex items-center space-x-2">
            <Switch
              id="show-diff-highlight"
              checked={showDiffHighlight}
              onCheckedChange={setShowDiffHighlight}
              className="cursor-pointer"
            />
            <Label htmlFor="show-diff-highlight" className="cursor-pointer">显示差异高亮</Label>
          </div>
          
          <div className="flex items-center space-x-2">
            <Switch
              id="show-inline-diff"
              checked={showInlineDiff}
              onCheckedChange={setShowInlineDiff}
              className="cursor-pointer"
            />
            <Label htmlFor="show-inline-diff" className="cursor-pointer">折叠相同内容</Label>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">
          使用说明：左侧为原始文本，右侧为目标文本。系统会自动高亮显示两段文本之间的差异。
          您可以直接在编辑器中修改文本，或者使用按钮从剪贴板粘贴内容。
        </p>
      </div>

      <CodeMirrorProvider>
        <ModuleLoader
          leftCode={leftCode}
          rightCode={rightCode}
          onLeftCodeChange={setLeftCode}
          onRightCodeChange={setRightCode}
          onPasteLeft={handlePasteLeft}
          onPasteRight={handlePasteRight}
          onCopyLeft={handleCopyLeft}
          onCopyRight={handleCopyRight}
          language={language}
          showLineNumbers={showLineNumbers}
          showDiffHighlight={showDiffHighlight}
          showInlineDiff={showInlineDiff}
          height="70vh"
        />
      </CodeMirrorProvider>
    </div>
  );
} 