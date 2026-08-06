"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  DEFAULT_JSON_TO_XML_OPTIONS,
  DEFAULT_XML_FORMAT_OPTIONS,
  DEFAULT_XML_JSON_OPTIONS,
  JSON_SAMPLE,
  XML_SAMPLE,
  formatXml,
  jsonToXml,
  minifyXml,
  xmlToJson,
} from "@/lib/xml-tool";
import { saveAs } from "file-saver";
import { AlertTriangle, Braces, Copy, Download, FileCode2, Info, ShieldCheck, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

type XmlTab = "format" | "toJson" | "fromJson";

const TABS: { value: XmlTab; label: string }[] = [
  { value: "format", label: "格式化 / 压缩" },
  { value: "toJson", label: "XML 转 JSON" },
  { value: "fromJson", label: "JSON 转 XML" },
];

const INDENT_OPTIONS = [2, 4];

export default function XmlToolPage() {
  const [tab, setTab] = useState<XmlTab>("format");
  const [xmlSource, setXmlSource] = useState(XML_SAMPLE);
  const [jsonSource, setJsonSource] = useState(JSON_SAMPLE);
  const [indent, setIndent] = useState(2);
  const [minify, setMinify] = useState(false);
  const [selfCloseEmpty, setSelfCloseEmpty] = useState(DEFAULT_XML_FORMAT_OPTIONS.selfCloseEmpty);
  const [coerceScalars, setCoerceScalars] = useState(false);
  const [declaration, setDeclaration] = useState(true);
  // DOMParser 只有浏览器里才有，SSR 阶段先不渲染结果，挂载后再计算。
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const result = useMemo(() => {
    if (!mounted) return { text: "", error: undefined as string | undefined, notes: [] as string[] };

    if (tab === "format") {
      const outcome = minify ? minifyXml(xmlSource) : formatXml(xmlSource, { indent, selfCloseEmpty });
      return outcome.ok
        ? { text: outcome.text, error: undefined, notes: [] }
        : { text: "", error: describeFailure(outcome), notes: [] };
    }
    if (tab === "toJson") {
      const outcome = xmlToJson(xmlSource, { ...DEFAULT_XML_JSON_OPTIONS, coerceScalars }, indent);
      return outcome.ok
        ? { text: outcome.text, error: undefined, notes: [] }
        : { text: "", error: describeFailure(outcome), notes: [] };
    }
    const outcome = jsonToXml(jsonSource, { ...DEFAULT_JSON_TO_XML_OPTIONS, indent, declaration, coerceScalars });
    return outcome.ok
      ? {
          text: outcome.text,
          error: undefined,
          notes:
            outcome.renamed.length > 0
              ? [`以下键名不是合法的 XML 元素名，已自动净化：${outcome.renamed.join("、")}`]
              : [],
        }
      : { text: "", error: describeFailure(outcome), notes: [] };
  }, [mounted, tab, xmlSource, jsonSource, indent, minify, selfCloseEmpty, coerceScalars, declaration]);

  const inputIsJson = tab === "fromJson";
  const source = inputIsJson ? jsonSource : xmlSource;
  const setSource = inputIsJson ? setJsonSource : setXmlSource;
  const outputExtension = tab === "toJson" ? "json" : "xml";

  const copyOutput = async () => {
    if (!result.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      toast.success("已复制结果");
    } catch {
      toast.error("复制失败，请改用下载");
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <FileCode2 className="size-5 sm:size-6" />
            XML 工具
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            XML 格式化与压缩、XML ↔ JSON 互转（属性用 @ 前缀、文本用 #text），纯浏览器本地处理不上传
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <Tabs value={tab} onValueChange={(value) => setTab(value as XmlTab)}>
            <TabsList className="h-auto flex-wrap justify-start">
              {TABS.map((item) => (
                <TabsTrigger key={item.value} value={item.value} className="text-xs">
                  {item.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
            <div className="flex items-center gap-2">
              <Label className="text-xs text-muted-foreground">缩进</Label>
              {INDENT_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={indent === option}
                  disabled={tab === "format" && minify}
                  onClick={() => setIndent(option)}
                  className={cn(
                    "min-h-8 rounded-md border px-2 text-xs tabular-nums transition-colors disabled:opacity-50",
                    indent === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                  )}
                >
                  {option} 空格
                </button>
              ))}
            </div>

            {tab === "format" && (
              <>
                <div className="flex items-center gap-2">
                  <Label htmlFor="xml-minify" className="text-xs font-normal text-muted-foreground">
                    压缩成单行
                  </Label>
                  <Switch id="xml-minify" checked={minify} onCheckedChange={setMinify} />
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor="xml-self-close" className="text-xs font-normal text-muted-foreground">
                    空元素写成 &lt;tag /&gt;
                  </Label>
                  <Switch id="xml-self-close" checked={selfCloseEmpty} onCheckedChange={setSelfCloseEmpty} />
                </div>
              </>
            )}

            {tab === "toJson" && (
              <div className="flex items-center gap-2">
                <Label htmlFor="xml-coerce" className="text-xs font-normal text-muted-foreground">
                  数字 / true / false 还原为 JSON 类型
                </Label>
                <Switch id="xml-coerce" checked={coerceScalars} onCheckedChange={setCoerceScalars} />
              </div>
            )}

            {tab === "fromJson" && (
              <div className="flex items-center gap-2">
                <Label htmlFor="xml-declaration" className="text-xs font-normal text-muted-foreground">
                  输出 XML 声明
                </Label>
                <Switch id="xml-declaration" checked={declaration} onCheckedChange={setDeclaration} />
              </div>
            )}

            <div className="flex flex-wrap gap-2 sm:ml-auto">
              <Button
                variant="outline"
                size="sm"
                onClick={() => (inputIsJson ? setJsonSource(JSON_SAMPLE) : setXmlSource(XML_SAMPLE))}
              >
                载入示例
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSource("")}>
                <Trash2 className="size-4" />
                清空
              </Button>
            </div>
          </div>
        </Card>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                {inputIsJson ? <Braces className="size-4" /> : <FileCode2 className="size-4" />}
                输入 · {inputIsJson ? "JSON" : "XML"}
              </p>
              <span className="text-[11px] text-muted-foreground">{source.length} 字符</span>
            </div>
            <Textarea
              value={source}
              spellCheck={false}
              onChange={(event) => setSource(event.target.value)}
              placeholder={inputIsJson ? "粘贴 JSON" : "粘贴 XML"}
              className="min-h-[18rem] w-full resize-y font-mono text-xs leading-5 lg:min-h-[26rem]"
            />
            {result.error && (
              <div className="mt-2 flex gap-2 rounded-md bg-destructive/10 p-2 text-[11px] leading-4 text-destructive">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <p className="min-w-0 break-words">{result.error}</p>
              </div>
            )}
          </Card>

          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">输出 · {tab === "toJson" ? "JSON" : "XML"}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={!result.text} onClick={() => void copyOutput()}>
                  <Copy className="size-4" />
                  复制
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!result.text}
                  onClick={() =>
                    saveAs(
                      new Blob([result.text], { type: "text/plain;charset=utf-8" }),
                      `converted.${outputExtension}`,
                    )
                  }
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
              className="min-h-[18rem] w-full resize-y font-mono text-xs leading-5 lg:min-h-[26rem]"
            />
            {result.notes.length > 0 && (
              <ul className="mt-2 space-y-1 rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                {result.notes.map((note) => (
                  <li key={note}>· {note}</li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>解析用浏览器内置的 XML 解析器，内容不会上传到服务器。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              转 JSON 的约定：属性加 <code className="font-mono">@</code> 前缀、混合内容的文本放在{" "}
              <code className="font-mono">#text</code>
              、同名兄弟元素合并成数组；反向转换按同一约定还原。命名空间前缀原样保留，DTD 与实体声明不会保留。
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}

function describeFailure(failure: { message: string; line?: number; column?: number }): string {
  const position = failure.line ? `第 ${failure.line} 行${failure.column ? ` 第 ${failure.column} 列` : ""}：` : "";
  return `${position}${failure.message}`;
}
