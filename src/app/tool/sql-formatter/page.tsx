"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_SQL_FORMAT_OPTIONS,
  type KeywordCase,
  SQL_DIALECTS,
  SQL_SAMPLE,
  type SqlDialect,
  compressSql,
  detectPlaceholders,
  fillPlaceholders,
  formatSql,
  parseParamLines,
} from "@/lib/sql-format";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import { AlertTriangle, Copy, Database, Download, Info, Minimize2, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

const KEYWORD_CASES: { value: KeywordCase; label: string }[] = [
  { value: "upper", label: "关键字大写" },
  { value: "lower", label: "关键字小写" },
  { value: "preserve", label: "保持原样" },
];

const TAB_WIDTHS = [2, 4];

export default function SqlFormatterPage() {
  const [source, setSource] = useState(SQL_SAMPLE);
  const [dialect, setDialect] = useState<SqlDialect>(DEFAULT_SQL_FORMAT_OPTIONS.dialect);
  const [tabWidth, setTabWidth] = useState(DEFAULT_SQL_FORMAT_OPTIONS.tabWidth);
  const [keywordCase, setKeywordCase] = useState<KeywordCase>(DEFAULT_SQL_FORMAT_OPTIONS.keywordCase);
  const [logicalOperatorNewline, setLogicalOperatorNewline] = useState(
    DEFAULT_SQL_FORMAT_OPTIONS.logicalOperatorNewline,
  );
  const [compact, setCompact] = useState(false);
  const [fillParams, setFillParams] = useState(false);
  const [paramText, setParamText] = useState("");

  const placeholders = useMemo(() => detectPlaceholders(source), [source]);

  const result = useMemo(() => {
    if (!source.trim()) return { text: "", error: undefined as string | undefined, warning: undefined };
    // 顺序很重要：先填参数再格式化，格式化器才能把填进去的字面量一起对齐。
    let working = source;
    let warning: string | undefined;
    if (fillParams) {
      const filled = fillPlaceholders(source, parseParamLines(paramText));
      working = filled.text;
      warning = filled.warning;
    }
    if (compact) return { text: compressSql(working), error: undefined, warning };
    const formatted = formatSql(working, {
      dialect,
      tabWidth,
      keywordCase,
      logicalOperatorNewline,
      linesBetweenQueries: DEFAULT_SQL_FORMAT_OPTIONS.linesBetweenQueries,
    });
    return formatted.ok
      ? { text: formatted.text, error: undefined, warning }
      : { text: "", error: formatted.message, warning };
  }, [source, dialect, tabWidth, keywordCase, logicalOperatorNewline, compact, fillParams, paramText]);

  const copyOutput = async () => {
    if (!result.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      toast.success("已复制 SQL");
    } catch {
      toast.error("复制失败，请改用下载");
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Database className="size-5 sm:size-6" />
            SQL 格式化
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            多方言 SQL 美化与压缩，可把日志里的 ? / $1 占位符填成实际值，纯浏览器本地处理不上传
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <div className="space-y-3">
            <div className="space-y-2">
              <Label className="text-xs">方言</Label>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(SQL_DIALECTS) as SqlDialect[]).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={dialect === option}
                    onClick={() => setDialect(option)}
                    title={SQL_DIALECTS[option].hint}
                    className={cn(
                      "min-h-9 rounded-md border px-3 text-xs transition-colors",
                      dialect === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {SQL_DIALECTS[option].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
              <div className="flex flex-wrap items-center gap-2">
                {KEYWORD_CASES.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={keywordCase === option.value}
                    onClick={() => setKeywordCase(option.value)}
                    className={cn(
                      "min-h-8 rounded-md border px-2 text-xs transition-colors",
                      keywordCase === option.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground">缩进</Label>
                {TAB_WIDTHS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={tabWidth === option}
                    disabled={compact}
                    onClick={() => setTabWidth(option)}
                    className={cn(
                      "min-h-8 rounded-md border px-2 text-xs tabular-nums transition-colors disabled:opacity-50",
                      tabWidth === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {option}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="logical-newline" className="text-xs font-normal text-muted-foreground">
                  AND / OR 换行放行首
                </Label>
                <Switch
                  id="logical-newline"
                  checked={logicalOperatorNewline}
                  disabled={compact}
                  onCheckedChange={setLogicalOperatorNewline}
                />
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="compact" className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
                  <Minimize2 className="size-3.5" />
                  压缩成单行
                </Label>
                <Switch id="compact" checked={compact} onCheckedChange={setCompact} />
              </div>
              <div className="flex flex-wrap gap-2 sm:ml-auto">
                <Button variant="outline" size="sm" onClick={() => setSource(SQL_SAMPLE)}>
                  载入示例
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSource("")}>
                  <Trash2 className="size-4" />
                  清空
                </Button>
              </div>
            </div>
          </div>
        </Card>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-medium">输入 SQL</p>
              <span className="text-[11px] text-muted-foreground">
                {placeholders.count > 0
                  ? `检测到 ${placeholders.count} 个${
                      placeholders.style === "question" ? " ? " : placeholders.style === "dollar" ? " $n " : "命名"
                    }占位符`
                  : `${source.length} 字符`}
              </span>
            </div>
            <Textarea
              value={source}
              spellCheck={false}
              onChange={(event) => setSource(event.target.value)}
              placeholder="粘贴 SQL，可以是日志里带 ? 占位符的预编译语句"
              className="min-h-[16rem] w-full resize-y font-mono text-xs leading-5 lg:min-h-[22rem]"
            />

            <div className="mt-3 space-y-2 border-t pt-3">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="fill-params" className="flex items-center gap-1 text-xs font-normal">
                  <Sparkles className="size-3.5" />
                  填充参数占位符（每行一个值，按顺序对应）
                </Label>
                <Switch id="fill-params" checked={fillParams} onCheckedChange={setFillParams} />
              </div>
              {fillParams && (
                <>
                  <Textarea
                    value={paramText}
                    spellCheck={false}
                    onChange={(event) => setParamText(event.target.value)}
                    placeholder={"2024-01-01\n100\ntrue\nnull"}
                    className="min-h-[6rem] w-full resize-y font-mono text-xs leading-5"
                  />
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    数字、true/false、NULL
                    原样写入，其余按字符串加单引号并转义；字符串字面量与注释里的占位符不会被替换。
                  </p>
                  {result.warning && (
                    <div className="flex gap-2 rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      <p>{result.warning}</p>
                    </div>
                  )}
                </>
              )}
            </div>
          </Card>

          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">{compact ? "压缩结果" : "格式化结果"}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={!result.text} onClick={() => void copyOutput()}>
                  <Copy className="size-4" />
                  复制
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!result.text}
                  onClick={() => saveAs(new Blob([result.text], { type: "text/plain;charset=utf-8" }), "formatted.sql")}
                >
                  <Download className="size-4" />
                  下载
                </Button>
              </div>
            </div>
            <Textarea
              value={result.text}
              readOnly
              spellCheck={false}
              placeholder="结果会实时显示在这里"
              className="min-h-[16rem] w-full resize-y font-mono text-xs leading-5 lg:min-h-[22rem]"
            />
            {result.error && (
              <div className="mt-2 flex gap-2 rounded-md bg-destructive/10 p-2 text-[11px] leading-4 text-destructive">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <p className="min-w-0 break-words">{result.error}</p>
              </div>
            )}
          </Card>
        </div>

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>SQL 只在当前浏览器内解析格式化，不会上传到服务器，可放心处理生产日志。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>占位符填充只做文本替换，用于本地排查与复现；结果请自行核对，不要直接当成安全的参数化查询使用。</p>
          </div>
        </Card>
      </div>
    </div>
  );
}
