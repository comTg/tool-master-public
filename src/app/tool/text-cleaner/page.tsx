"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { type TextCaseMode, type TextCleanOptions, cleanText, getTextStatistics } from "@/lib/text-cleaner";
import { Copy, Eraser, ListOrdered, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

const DEFAULT_OPTIONS: TextCleanOptions = {
  trim: true,
  removeEmpty: true,
  deduplicate: false,
  sort: false,
  caseMode: "keep",
  lineNumberMode: "keep",
  lineNumberStart: 1,
};

function ToggleRow({
  label,
  description,
  checked,
  onCheckedChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg border p-3">
      <div className="min-w-0">
        <Label className="cursor-pointer text-sm font-medium">{label}</Label>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onCheckedChange} aria-label={label} />
    </div>
  );
}

function Statistics({
  label,
  value,
}: {
  label: string;
  value: ReturnType<typeof getTextStatistics>;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div className="rounded-md bg-muted/60 p-2 text-center">
        <div className="text-base font-semibold tabular-nums">{value.characters}</div>
        <div className="text-[11px] text-muted-foreground">{label}字符</div>
      </div>
      <div className="rounded-md bg-muted/60 p-2 text-center">
        <div className="text-base font-semibold tabular-nums">{value.charactersWithoutWhitespace}</div>
        <div className="text-[11px] text-muted-foreground">去空白字符</div>
      </div>
      <div className="rounded-md bg-muted/60 p-2 text-center">
        <div className="text-base font-semibold tabular-nums">{value.lines}</div>
        <div className="text-[11px] text-muted-foreground">总行数</div>
      </div>
      <div className="rounded-md bg-muted/60 p-2 text-center">
        <div className="text-base font-semibold tabular-nums">{value.nonEmptyLines}</div>
        <div className="text-[11px] text-muted-foreground">非空行</div>
      </div>
    </div>
  );
}

export default function TextCleanerPage() {
  const [input, setInput] = useState("");
  const [options, setOptions] = useState<TextCleanOptions>(DEFAULT_OPTIONS);

  const output = useMemo(() => cleanText(input, options), [input, options]);
  const inputStats = useMemo(() => getTextStatistics(input), [input]);
  const outputStats = useMemo(() => getTextStatistics(output), [output]);

  const updateOption = <K extends keyof TextCleanOptions>(key: K, value: TextCleanOptions[K]) => {
    setOptions((current) => ({ ...current, [key]: value }));
  };

  const copyOutput = async () => {
    if (!output) return toast.message("暂无可复制的内容");
    await navigator.clipboard.writeText(output);
    toast.success("已复制清洗结果");
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="flex items-center justify-center gap-2">
          <Sparkles className="h-5 w-5 sm:h-6 sm:w-6" />
          <h1 className="text-lg font-bold sm:text-2xl">文本清洗工具</h1>
          <span className="hidden text-xs text-muted-foreground md:inline">
            实时去重、排序与格式整理，文本仅在浏览器本地处理
          </span>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,280px)_1fr] lg:gap-4">
          <Card className="flex h-fit flex-col gap-3 p-3 sm:p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <Eraser size={16} />
              清洗规则
            </h2>
            <ToggleRow
              label="去除首尾空白"
              description="逐行 Trim"
              checked={options.trim}
              onCheckedChange={(v) => updateOption("trim", v)}
            />
            <ToggleRow
              label="去除空行"
              description="清除空白行"
              checked={options.removeEmpty}
              onCheckedChange={(v) => updateOption("removeEmpty", v)}
            />
            <ToggleRow
              label="行内容去重"
              description="保留首次出现顺序"
              checked={options.deduplicate}
              onCheckedChange={(v) => updateOption("deduplicate", v)}
            />
            <ToggleRow
              label="按字典排序"
              description="按中文本地规则排序"
              checked={options.sort}
              onCheckedChange={(v) => updateOption("sort", v)}
            />

            <div className="space-y-2">
              <Label className="text-sm">大小写</Label>
              <Tabs value={options.caseMode} onValueChange={(v) => updateOption("caseMode", v as TextCaseMode)}>
                <TabsList className="grid h-auto w-full grid-cols-2 gap-1 p-1 sm:grid-cols-4">
                  <TabsTrigger value="keep">保持</TabsTrigger>
                  <TabsTrigger value="lower">小写</TabsTrigger>
                  <TabsTrigger value="upper">大写</TabsTrigger>
                  <TabsTrigger value="title">词首大写</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <div className="space-y-2">
              <Label className="flex items-center gap-1.5 text-sm">
                <ListOrdered size={15} />
                行号处理
              </Label>
              <Tabs
                value={options.lineNumberMode}
                onValueChange={(v) => updateOption("lineNumberMode", v as TextCleanOptions["lineNumberMode"])}
              >
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="keep">保留</TabsTrigger>
                  <TabsTrigger value="add">添加</TabsTrigger>
                  <TabsTrigger value="remove">移除</TabsTrigger>
                </TabsList>
              </Tabs>
              {options.lineNumberMode === "add" && (
                <div className="flex items-center gap-2">
                  <Label htmlFor="line-start" className="shrink-0 text-xs text-muted-foreground">
                    起始序号
                  </Label>
                  <Input
                    id="line-start"
                    type="number"
                    inputMode="numeric"
                    value={options.lineNumberStart}
                    onChange={(e) => updateOption("lineNumberStart", Number(e.target.value) || 1)}
                  />
                </div>
              )}
            </div>
          </Card>

          <div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2 xl:gap-4">
            <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="text-cleaner-input" className="font-semibold">
                  原始文本
                </Label>
                <Button variant="ghost" size="sm" onClick={() => setInput("")}>
                  清空
                </Button>
              </div>
              <Textarea
                id="text-cleaner-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="在此粘贴或输入多行文本…"
                className="min-h-64 resize-y font-mono text-sm"
              />
              <Statistics label="原文" value={inputStats} />
            </Card>

            <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="text-cleaner-output" className="font-semibold">
                  清洗结果
                </Label>
                <Button variant="outline" size="sm" onClick={copyOutput} className="gap-1.5">
                  <Copy size={14} />
                  复制
                </Button>
              </div>
              <Textarea
                id="text-cleaner-output"
                readOnly
                value={output}
                placeholder="结果会在这里实时显示"
                className="min-h-64 resize-y bg-muted/20 font-mono text-sm"
              />
              <Statistics label="结果" value={outputStats} />
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
