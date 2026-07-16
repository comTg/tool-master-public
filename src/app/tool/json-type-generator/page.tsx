"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { generateTypescriptFromJson } from "@/lib/json-type-generator";
import { saveAs } from "file-saver";
import { Braces, Copy, Download, FileUp, RotateCcw, WandSparkles } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const EXAMPLE = `[
  {
    "id": 1,
    "name": "张三",
    "active": true,
    "profile": { "city": "上海" },
    "tags": ["会员", "新用户"]
  },
  {
    "id": 2,
    "name": "李四",
    "active": false,
    "email": "li@example.com",
    "profile": { "city": "北京", "zipCode": 100000 }
  }
]`;

export default function JsonTypeGeneratorPage() {
  const [source, setSource] = useState(EXAMPLE);
  const [rootName, setRootName] = useState("User");
  const [exportDeclarations, setExportDeclarations] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const generated = useMemo(() => {
    try {
      return { output: generateTypescriptFromJson(source, { rootName, exportDeclarations }), error: "" };
    } catch (error) {
      return { output: "", error: error instanceof Error ? error.message : "生成失败" };
    }
  }, [source, rootName, exportDeclarations]);
  const copyOutput = async () => {
    if (!generated.output) return;
    try {
      await navigator.clipboard.writeText(generated.output);
      toast.success("TypeScript 类型已复制");
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限");
    }
  };
  const importJson = async (file: File) => {
    try {
      setSource(await file.text());
      toast.success(`已读取 ${file.name}`);
    } catch {
      toast.error("JSON 文件读取失败");
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Braces className="size-5 sm:size-6" />
            JSON 类型生成
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            从 JSON 推导 TypeScript interface/type，合并对象数组并标记可选字段，数据仅在浏览器本地处理
          </p>
        </div>
        <Card className="p-3 sm:p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-40 flex-1 space-y-1.5">
              <Label htmlFor="type-root-name">根类型名称</Label>
              <Input
                id="type-root-name"
                value={rootName}
                onChange={(event) => setRootName(event.target.value)}
                placeholder="User"
              />
            </div>
            <div className="flex min-h-9 items-center gap-2 text-sm">
              <Checkbox
                id="export-declarations"
                checked={exportDeclarations}
                onCheckedChange={(checked) => setExportDeclarations(checked === true)}
              />
              <Label htmlFor="export-declarations" className="cursor-pointer">
                生成 export 声明
              </Label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
                <FileUp className="size-4" />
                导入 JSON
              </Button>
              <Button variant="outline" size="sm" onClick={() => setSource(EXAMPLE)}>
                <WandSparkles className="size-4" />
                示例
              </Button>
              <Button variant="outline" size="sm" onClick={() => setSource("")}>
                <RotateCcw className="size-4" />
                清空
              </Button>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importJson(file);
                event.target.value = "";
              }}
            />
          </div>
        </Card>
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <Label htmlFor="json-source">JSON 输入</Label>
              <span className="text-xs text-muted-foreground">支持对象或数组</span>
            </div>
            <textarea
              id="json-source"
              value={source}
              onChange={(event) => setSource(event.target.value)}
              spellCheck={false}
              placeholder='[{ "id": 1, "name": "张三" }]'
              className="min-h-[28rem] w-full resize-y rounded-md border bg-transparent p-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
            />
          </Card>
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <Label htmlFor="typescript-output">TypeScript 输出</Label>
                <p className="mt-1 text-xs text-muted-foreground">对象数组中缺失的字段会标记为可选</p>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => void copyOutput()} disabled={!generated.output}>
                  <Copy className="size-4" />
                  复制
                </Button>
                <Button
                  size="sm"
                  onClick={() =>
                    generated.output &&
                    saveAs(
                      new Blob([generated.output], { type: "text/typescript;charset=utf-8" }),
                      `${rootName || "types"}.ts`,
                    )
                  }
                  disabled={!generated.output}
                >
                  <Download className="size-4" />
                  下载 .ts
                </Button>
              </div>
            </div>
            {generated.error ? (
              <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                {generated.error}
              </p>
            ) : (
              <textarea
                id="typescript-output"
                readOnly
                value={generated.output}
                placeholder="类型定义会显示在这里"
                className="min-h-[28rem] w-full resize-y rounded-md border bg-muted/20 p-3 font-mono text-xs outline-none sm:text-sm"
              />
            )}
          </Card>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          提示：JSON 不携带日期、枚举等语义，字符串会保守地推导为 string；可在生成后按业务语义进一步收紧类型。
        </p>
      </div>
    </div>
  );
}
