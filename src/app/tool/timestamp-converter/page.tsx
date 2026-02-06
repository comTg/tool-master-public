"use client"

import { useState, useEffect, useMemo } from "react"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from "@/components/ui/tooltip"
import { Separator } from "@/components/ui/separator"
import { motion } from "framer-motion"
import { Pause, Play, Copy, RefreshCw, Clock } from "lucide-react"

// Result Row Component
const ResultRow = ({ label, value, onCopy, isCopied }: {
  label: string;
  value: string;
  onCopy: (value: string) => void;
  isCopied: boolean;
}) => (
  <div className="flex items-center justify-between p-3 bg-gray-50 rounded-md">
    <div className="flex flex-col">
        <span className="text-xs text-gray-500 mb-1">{label}</span>
        <code className="text-sm font-mono break-all">{value}</code>
    </div>
    <TooltipProvider>
    <Tooltip>
      <TooltipTrigger asChild>
        <Button 
          variant="ghost" 
          size="icon" 
          className="h-8 w-8 ml-2 flex-shrink-0"
          onClick={() => onCopy(value)}
        >
          {isCopied ? (
            <motion.div
              initial={{ scale: 0.8 }}
              animate={{ scale: 1 }}
              className="text-green-500"
            >
              <Copy size={14} />
            </motion.div>
          ) : <Copy size={14} />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {isCopied ? "已复制！" : "复制"}
      </TooltipContent>
    </Tooltip>
    </TooltipProvider>
  </div>
);

export default function TimestampConverter() {
  // Current Time State
  const [now, setNow] = useState<Date>(new Date())
  const [isPaused, setIsPaused] = useState(false)
  const [copiedState, setCopiedState] = useState<string | null>(null)

  // Converter State
  const [inputValue, setInputValue] = useState("")
  const [unitMode, setUnitMode] = useState<string>("auto") // auto, seconds, milliseconds

  // Update current time
  useEffect(() => {
    if (isPaused) return;
    const interval = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(interval);
  }, [isPaused]);

  // Handle Copy
  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedState(id);
    setTimeout(() => setCopiedState(null), 2000);
  };

  // Conversion Logic
  const conversionResults = useMemo(() => {
    let date: Date | null = null;
    let input = inputValue.trim();

    if (!input) {
        // Default to current time if empty? Or show instruction? 
        // Let's default to empty results if empty
        if (input === "") return null;
    }

    try {
        // Attempt parsing
        if (unitMode === 'auto') {
            // Check for date string separators
            if (/[-/:T]/.test(input)) {
                const parsed = Date.parse(input);
                if (!isNaN(parsed)) date = new Date(parsed);
            } else if (/^\d+$/.test(input)) {
                // Numeric
                const num = parseInt(input, 10);
                // Simple heuristic: < 10 billion is likely seconds (valid until 2286)
                // > 10 billion is likely ms
                if (num < 10000000000) {
                    date = new Date(num * 1000);
                } else {
                    date = new Date(num);
                }
            }
        } else if (unitMode === 'seconds') {
             if (/^\d+$/.test(input)) {
                date = new Date(parseInt(input, 10) * 1000);
             }
        } else if (unitMode === 'milliseconds') {
            if (/^\d+$/.test(input)) {
                date = new Date(parseInt(input, 10));
             }
        }

        // Fallback for direct Date constructor if auto failed but might be valid (e.g. ISO string without separators?)
        // The regex check above covers most cases. 
        if (!date && unitMode === 'auto') {
             const parsed = new Date(input);
             if (!isNaN(parsed.getTime())) date = parsed;
        }

    } catch (e) {
        console.error("Parse error", e);
        date = null;
    }

    if (!date || isNaN(date.getTime())) return null;

    return {
        seconds: Math.floor(date.getTime() / 1000).toString(),
        milliseconds: date.getTime().toString(),
        iso: date.toISOString(),
        local: date.toLocaleString(),
        localDate: date.toLocaleDateString(),
        localTime: date.toLocaleTimeString(),
        utc: date.toUTCString(),
        relative: getRelativeTime(date)
    };

  }, [inputValue, unitMode]);
  
  // Initialize input with current timestamp on first load? 
  // Maybe better to leave empty to let user input. 
  // Let's add a button to set to "Now".

  return (
    <div className="mx-auto p-6 py-8 px-4 max-w-4xl">
      <h1 className="text-3xl font-bold mb-6 text-center flex items-center justify-center gap-3">
        <Clock className="w-8 h-8" />
        时间戳转换工具
      </h1>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        
        {/* Current Time Section */}
        <Card className="p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xl font-semibold">当前时间</h2>
            <Button 
                variant="outline" 
                size="sm" 
                onClick={() => setIsPaused(!isPaused)}
            >
                {isPaused ? <Play size={14} className="mr-1"/> : <Pause size={14} className="mr-1"/>}
                {isPaused ? "继续" : "暂停"}
            </Button>
          </div>
          
          <div className="space-y-4">
             <div className="bg-primary/5 p-4 rounded-lg text-center">
                <div className="text-4xl font-mono font-bold text-primary mb-2">
                    {Math.floor(now.getTime() / 1000)}
                </div>
                <div className="text-xs text-muted-foreground uppercase tracking-wider">
                    Unix 时间戳 (秒)
                </div>
             </div>

             <div className="grid grid-cols-1 gap-2">
                <ResultRow 
                    label="毫秒 (ms)" 
                    value={now.getTime().toString()} 
                    onCopy={(v) => handleCopy(v, 'now-ms')}
                    isCopied={copiedState === 'now-ms'}
                />
                <ResultRow 
                    label="本地时间" 
                    value={now.toLocaleString()} 
                    onCopy={(v) => handleCopy(v, 'now-local')}
                    isCopied={copiedState === 'now-local'}
                />
                <ResultRow 
                    label="ISO 8601" 
                    value={now.toISOString()} 
                    onCopy={(v) => handleCopy(v, 'now-iso')}
                    isCopied={copiedState === 'now-iso'}
                />
             </div>
          </div>
        </Card>

        {/* Converter Section */}
        <Card className="p-6 flex flex-col gap-4">
            <h2 className="text-xl font-semibold mb-2">时间转换</h2>
            
            <div className="space-y-4">
                <div className="flex flex-col gap-2">
                    <div className="flex justify-between items-center">
                        <Label>输入时间戳或日期字符串</Label>
                        <Button 
                            variant="ghost" 
                            size="sm" 
                            className="h-6 text-xs"
                            onClick={() => {
                                setInputValue(Math.floor(Date.now() / 1000).toString());
                                setUnitMode('auto');
                            }}
                        >
                            填入当前时间戳
                        </Button>
                    </div>
                    <Input 
                        placeholder="例如: 1679000000 或 2023-01-01" 
                        value={inputValue}
                        onChange={(e) => setInputValue(e.target.value)}
                        className="font-mono"
                    />
                </div>

                <div className="flex flex-col gap-2">
                    <Label className="text-xs text-muted-foreground">单位 / 模式</Label>
                    <Tabs value={unitMode} onValueChange={setUnitMode} className="w-full">
                        <TabsList className="grid w-full grid-cols-3">
                            <TabsTrigger value="auto">自动识别</TabsTrigger>
                            <TabsTrigger value="seconds">秒 (s)</TabsTrigger>
                            <TabsTrigger value="milliseconds">毫秒 (ms)</TabsTrigger>
                        </TabsList>
                    </Tabs>
                </div>

                <Separator />

                <div className="space-y-2 min-h-[200px]">
                    {conversionResults ? (
                        <>
                            <ResultRow 
                                label="Unix 时间戳 (秒)" 
                                value={conversionResults.seconds} 
                                onCopy={(v) => handleCopy(v, 'res-s')}
                                isCopied={copiedState === 'res-s'}
                            />
                            <ResultRow 
                                label="Unix 时间戳 (毫秒)" 
                                value={conversionResults.milliseconds} 
                                onCopy={(v) => handleCopy(v, 'res-ms')}
                                isCopied={copiedState === 'res-ms'}
                            />
                             <ResultRow 
                                label="本地时间" 
                                value={conversionResults.local} 
                                onCopy={(v) => handleCopy(v, 'res-local')}
                                isCopied={copiedState === 'res-local'}
                            />
                            <ResultRow 
                                label="ISO 8601 / UTC" 
                                value={conversionResults.iso} 
                                onCopy={(v) => handleCopy(v, 'res-iso')}
                                isCopied={copiedState === 'res-iso'}
                            />
                            <div className="pt-2 text-center text-sm text-gray-500">
                                {conversionResults.relative}
                            </div>
                        </>
                    ) : (
                        <div className="flex items-center justify-center h-full text-gray-400 text-sm">
                            {inputValue ? "无效的日期/时间戳格式" : "等待输入..."}
                        </div>
                    )}
                </div>
            </div>
        </Card>

      </div>
    </div>
  )
}

function getRelativeTime(date: Date) {
  const rtf = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });
  const now = new Date();
  const diffInSeconds = (date.getTime() - now.getTime()) / 1000;
  
  if (Math.abs(diffInSeconds) < 60) return rtf.format(Math.round(diffInSeconds), 'second');
  if (Math.abs(diffInSeconds) < 3600) return rtf.format(Math.round(diffInSeconds / 60), 'minute');
  if (Math.abs(diffInSeconds) < 86400) return rtf.format(Math.round(diffInSeconds / 3600), 'hour');
  if (Math.abs(diffInSeconds) < 2592000) return rtf.format(Math.round(diffInSeconds / 86400), 'day'); // 30 days
  if (Math.abs(diffInSeconds) < 31536000) return rtf.format(Math.round(diffInSeconds / 2592000), 'month');
  return rtf.format(Math.round(diffInSeconds / 31536000), 'year');
}
