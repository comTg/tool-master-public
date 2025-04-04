"use client";

import { useState } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import CodeCompareEditor from "./CodeCompareEditor";
import { ArrowLeftRight, Share2 } from "lucide-react";
import { detectLanguage } from "./utils";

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
      console.error("Failed to read clipboard", err);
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
      console.error("Failed to read clipboard", err);
    }
  };

  const handleSwapCode = () => {
    const temp = leftCode;
    setLeftCode(rightCode);
    setRightCode(temp);
  };

  const handleCopyLeft = () => {
    navigator.clipboard.writeText(leftCode);
  };

  const handleCopyRight = () => {
    navigator.clipboard.writeText(rightCode);
  };

  const handleShare = () => {
    // 这里可以实现分享功能，例如生成一个带有两段代码的URL
    alert("分享功能尚未实现");
  };

  return (
    <div className="flex flex-col space-y-4 w-full">
      <div className="flex flex-col md:flex-row gap-4 items-start md:items-center justify-between">
        <div className="flex items-center space-x-2">
          <Tabs value={compareMode} onValueChange={(v) => setCompareMode(v as "inline" | "split")}>
            <TabsList>
              <TabsTrigger value="split" className="cursor-pointer">双向</TabsTrigger>
              <TabsTrigger value="inline" className="cursor-pointer">三向</TabsTrigger>
            </TabsList>
          </Tabs>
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
            <Label htmlFor="show-diff-highlight" className="cursor-pointer">显示间隔阴影</Label>
          </div>
          
          <div className="flex items-center space-x-2">
            <Switch
              id="show-inline-diff"
              checked={showInlineDiff}
              onCheckedChange={setShowInlineDiff}
              className="cursor-pointer"
            />
            <Label htmlFor="show-inline-diff" className="cursor-pointer">显示差异下划线</Label>
          </div>
        </div>
      </div>

      <div className="flex justify-center mb-2">
        <Button 
          variant="outline" 
          size="sm" 
          onClick={handleSwapCode} 
          className="cursor-pointer"
        >
          <ArrowLeftRight className="h-4 w-4 mr-1" />
          交换代码
        </Button>
        <Button 
          variant="outline" 
          size="sm" 
          onClick={handleShare} 
          className="ml-2 cursor-pointer"
        >
          <Share2 className="h-4 w-4 mr-1" />
          分享
        </Button>
      </div>

      <CodeCompareEditor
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
      />
    </div>
  );
} 