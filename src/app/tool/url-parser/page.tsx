"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EMPTY_PARSED_URL, type ParsedUrl, buildUrl, createUrlParameter, parseUrl } from "@/lib/url-parser";
import { Copy, Link2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

function UrlField({
  label,
  value,
  onChange,
  placeholder,
  prefix,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  prefix?: string;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="flex min-w-0 items-center rounded-md border bg-background focus-within:ring-1 focus-within:ring-ring">
        {prefix && <span className="shrink-0 border-r px-2 py-2 text-xs text-muted-foreground">{prefix}</span>}
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="h-9 min-w-0 border-0 shadow-none focus-visible:ring-0"
        />
      </div>
    </div>
  );
}

export default function UrlParserPage() {
  const [rawUrl, setRawUrl] = useState("https://example.com:8080/path/to/page?source=tool-master&lang=zh-CN#section");
  const [parts, setParts] = useState<ParsedUrl>(() => parseUrl(rawUrl));
  const [error, setError] = useState("");

  const generatedUrl = useMemo(() => {
    try {
      return buildUrl(parts);
    } catch {
      return "";
    }
  }, [parts]);

  const updatePart = <K extends Exclude<keyof ParsedUrl, "parameters">>(key: K, value: ParsedUrl[K]) => {
    setParts((current) => ({ ...current, [key]: value }));
  };

  const parseRawUrl = () => {
    try {
      const next = parseUrl(rawUrl);
      if (!next.hostname) throw new Error("请输入完整域名");
      setParts(next);
      setError("");
      toast.success("URL 已解析");
    } catch {
      setError("无法解析此 URL，请检查协议、域名或端口格式");
    }
  };

  const updateParameter = (id: string, key: "key" | "value", value: string) => {
    setParts((current) => ({
      ...current,
      parameters: current.parameters.map((parameter) =>
        parameter.id === id ? { ...parameter, [key]: value } : parameter,
      ),
    }));
  };

  const copyGenerated = async () => {
    if (!generatedUrl) return toast.error("请先填写有效的协议和域名");
    await navigator.clipboard.writeText(generatedUrl);
    toast.success("已复制生成的 URL");
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="flex items-center justify-center gap-2">
          <Link2 className="h-5 w-5 sm:h-6 sm:w-6" />
          <h1 className="text-lg font-bold sm:text-2xl">URL 解析器</h1>
          <span className="hidden text-xs text-muted-foreground md:inline">
            拆解、编辑并重新生成 URL，数据仅在浏览器本地处理
          </span>
        </div>

        <Card className="flex flex-col gap-3 p-3 sm:p-4">
          <Label htmlFor="raw-url" className="font-semibold">
            输入 URL
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="raw-url"
              type="url"
              inputMode="url"
              value={rawUrl}
              onChange={(e) => setRawUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") parseRawUrl();
              }}
              placeholder="https://example.com/path?key=value"
              className="min-w-0 font-mono text-sm"
            />
            <Button onClick={parseRawUrl} className="shrink-0">
              解析 URL
            </Button>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <p className="text-xs text-muted-foreground">省略协议时会按 https:// 解析；重复的 Query 参数会完整保留。</p>
        </Card>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] lg:gap-4">
          <Card className="min-w-0 p-3 sm:p-4">
            <h2 className="mb-3 font-semibold">URL 组成部分</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">协议</Label>
                <select
                  value={parts.protocol}
                  onChange={(e) => updatePart("protocol", e.target.value)}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-ring"
                >
                  <option value="https:">https://</option>
                  <option value="http:">http://</option>
                  <option value="ftp:">ftp://</option>
                </select>
              </div>
              <UrlField
                label="域名 / 主机"
                value={parts.hostname}
                onChange={(value) => updatePart("hostname", value)}
                placeholder="example.com"
              />
              <UrlField
                label="端口"
                value={parts.port}
                onChange={(value) => updatePart("port", value)}
                placeholder="可选，如 8080"
              />
              <UrlField
                label="路径"
                value={parts.pathname}
                onChange={(value) => updatePart("pathname", value)}
                placeholder="/path/to/page"
              />
              <div className="sm:col-span-2">
                <UrlField
                  label="锚点（Hash）"
                  value={parts.hash}
                  onChange={(value) => updatePart("hash", value)}
                  prefix="#"
                  placeholder="section"
                />
              </div>
            </div>

            <div className="mt-5 border-t pt-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <Label className="font-semibold">Query 参数</Label>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setParts((current) => ({ ...current, parameters: [...current.parameters, createUrlParameter()] }))
                  }
                  className="gap-1.5"
                >
                  <Plus size={14} />
                  添加参数
                </Button>
              </div>
              {parts.parameters.length ? (
                <div className="space-y-2">
                  {parts.parameters.map((parameter) => (
                    <div key={parameter.id} className="flex min-w-0 items-center gap-2">
                      <Input
                        aria-label="参数名"
                        value={parameter.key}
                        onChange={(e) => updateParameter(parameter.id, "key", e.target.value)}
                        placeholder="参数名"
                        className="min-w-0"
                      />
                      <span className="text-muted-foreground">=</span>
                      <Input
                        aria-label="参数值"
                        value={parameter.value}
                        onChange={(e) => updateParameter(parameter.id, "value", e.target.value)}
                        placeholder="参数值"
                        className="min-w-0"
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="删除参数"
                        onClick={() =>
                          setParts((current) => ({
                            ...current,
                            parameters: current.parameters.filter((item) => item.id !== parameter.id),
                          }))
                        }
                      >
                        <Trash2 size={16} />
                      </Button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-3 text-center text-sm text-muted-foreground">暂无 Query 参数</p>
              )}
            </div>
          </Card>

          <Card className="flex h-fit min-w-0 flex-col gap-3 p-3 sm:p-4">
            <h2 className="font-semibold">重新生成</h2>
            <div className="break-all rounded-lg border bg-muted/40 p-3 font-mono text-sm leading-6">
              {generatedUrl || "请填写域名以生成 URL"}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={copyGenerated} disabled={!generatedUrl} className="gap-1.5">
                <Copy size={15} />
                复制 URL
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setRawUrl(generatedUrl);
                  setError("");
                  toast.success("已回填到输入框");
                }}
                disabled={!generatedUrl}
                className="gap-1.5"
              >
                <RotateCcw size={15} />
                回填输入
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setRawUrl("");
                  setParts(EMPTY_PARSED_URL);
                  setError("");
                }}
              >
                重置
              </Button>
            </div>
            <div className="rounded-lg bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">
              参数名和参数值会自动进行 URL 编码；请只填写 Hash 内容，不需要输入 #。
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
