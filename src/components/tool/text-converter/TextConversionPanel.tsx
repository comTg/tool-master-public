"use client";

import { Button } from "@/components/ui/button";
import { useState } from "react";
import { CopyIcon, ArrowDownIcon, ArrowUpIcon, RefreshCw } from "lucide-react";

interface TextConversionPanelProps {
  inputText: string;
  setInputText: (text: string) => void;
  outputText: string;
  setOutputText: (text: string) => void;
  encodeFunction: (text: string) => string;
  decodeFunction: (text: string) => string;
}

export default function TextConversionPanel({
  inputText,
  setInputText,
  outputText,
  setOutputText,
  encodeFunction,
  decodeFunction,
}: TextConversionPanelProps) {
  const [copied, setCopied] = useState(false);

  const handleEncode = () => {
    setOutputText(encodeFunction(inputText));
  };

  const handleDecode = () => {
    setOutputText(decodeFunction(inputText));
  };

  const swapTexts = () => {
    setInputText(outputText);
    setOutputText(inputText);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(outputText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("复制失败:", err);
    }
  };

  const clearAll = () => {
    setInputText("");
    setOutputText("");
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label htmlFor="input-text" className="text-sm font-medium">
          输入文本
        </label>
        <textarea
          id="input-text"
          className="h-32 min-h-[80px] w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="请在此输入需要转换的文本..."
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={handleEncode} className="flex-grow cursor-pointer">编码</Button>
        <Button onClick={handleDecode} className="flex-grow cursor-pointer">解码</Button>
        <Button onClick={swapTexts} variant="outline" className="flex-grow md:flex-grow-0 cursor-pointer">
          <ArrowUpIcon className="mr-1 h-4 w-4" />
          <ArrowDownIcon className="h-4 w-4" />
        </Button>
        <Button onClick={clearAll} variant="outline" className="flex-grow md:flex-grow-0 cursor-pointer">
          <RefreshCw className="mr-1 h-4 w-4" />
          清空
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <label htmlFor="output-text" className="text-sm font-medium">
            输出结果
          </label>
          <Button
            onClick={handleCopy}
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs"
          >
            <CopyIcon className="mr-1 h-3 w-3" />
            {copied ? "已复制" : "复制"}
          </Button>
        </div>
        <textarea
          id="output-text"
          className="h-32 min-h-[80px] w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
          value={outputText}
          readOnly
          placeholder="转换结果将显示在这里..."
        />
      </div>
    </div>
  );
} 