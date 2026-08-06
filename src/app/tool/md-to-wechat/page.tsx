"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  WECHAT_SAMPLE,
  WECHAT_THEME_LIST,
  type WechatInlineResult,
  type WechatThemeId,
  buildWechatHtmlFile,
  inlineWechatStyles,
} from "@/lib/wechat-style";
import { saveAs } from "file-saver";
import { Code2, Copy, Download, FileUp, ImageOff, Info, Newspaper, ShieldCheck, Trash2 } from "lucide-react";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";

export default function MdToWechatPage() {
  const [markdown, setMarkdown] = useState(WECHAT_SAMPLE);
  const [theme, setTheme] = useState<WechatThemeId>("default");
  const [fontSize, setFontSize] = useState(15);
  const [appendLinkUrl, setAppendLinkUrl] = useState(true);
  const [showCodeLanguage, setShowCodeLanguage] = useState(true);
  const [result, setResult] = useState<WechatInlineResult | null>(null);
  const [showSource, setShowSource] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 先用 react-markdown 渲染出结构化 HTML，再交给样式内联流程处理
  const bodyHtml = useMemo(
    () => renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, markdown)),
    [markdown],
  );

  useEffect(() => {
    let cancelled = false;
    // 输入过程中不必每个字符都重排一遍，代码高亮有一定开销
    const timer = setTimeout(() => {
      inlineWechatStyles(bodyHtml, { theme, fontSize, appendLinkUrl, showCodeLanguage })
        .then((next) => {
          if (!cancelled) setResult(next);
        })
        .catch(() => {
          if (!cancelled) toast.error("排版失败，请检查 Markdown 内容");
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bodyHtml, theme, fontSize, appendLinkUrl, showCodeLanguage]);

  const copyRichText = async () => {
    const html = result?.html;
    if (!html) return;
    try {
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("unsupported");
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([result.text], { type: "text/plain" }),
        }),
      ]);
      toast.success("已复制富文本，直接粘贴进公众号编辑器即可");
      return;
    } catch {
      // 回退方案：选中预览区再走 execCommand，兼容不支持 ClipboardItem 的浏览器
      const node = previewRef.current;
      if (!node) {
        toast.error("复制失败，请改用「下载 HTML」");
        return;
      }
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(node);
      selection?.removeAllRanges();
      selection?.addRange(range);
      const ok = document.execCommand("copy");
      selection?.removeAllRanges();
      if (ok) toast.success("已复制富文本（兼容模式）");
      else toast.error("复制失败，请手动选中预览区复制");
    }
  };

  const copySource = async () => {
    if (!result?.html) return;
    try {
      await navigator.clipboard.writeText(result.html);
      toast.success("已复制 HTML 源码");
    } catch {
      toast.error("复制失败，请改用下载");
    }
  };

  const importFile = (file: File | undefined) => {
    if (!file) return;
    file
      .text()
      .then((text) => {
        setMarkdown(text);
        toast.success(`已导入 ${file.name}`);
      })
      .catch(() => toast.error("文件读取失败"));
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Newspaper className="size-5 sm:size-6" />
            Markdown 转微信公众号排版
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            样式全部内联到 style 属性，复制后直接粘进公众号编辑器不掉格式，纯浏览器本地处理不上传
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <div className="space-y-3">
            <div className="space-y-2">
              <Label className="text-xs">主题</Label>
              <div className="flex flex-wrap gap-2">
                {WECHAT_THEME_LIST.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={theme === item.id}
                    onClick={() => setTheme(item.id)}
                    title={item.description}
                    className={cn(
                      "min-h-9 rounded-md border px-3 text-xs transition-colors",
                      theme === item.id ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t pt-3">
              <div className="flex min-w-[12rem] items-center gap-2">
                <Label className="shrink-0 text-xs text-muted-foreground">正文字号</Label>
                <Slider
                  min={13}
                  max={18}
                  step={1}
                  value={[fontSize]}
                  onValueChange={(next) => setFontSize(next[0])}
                  className="min-w-0 flex-1"
                />
                <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                  {fontSize}px
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="link-url" className="text-xs font-normal text-muted-foreground">
                  链接后附 URL
                </Label>
                <Switch id="link-url" checked={appendLinkUrl} onCheckedChange={setAppendLinkUrl} />
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="code-lang" className="text-xs font-normal text-muted-foreground">
                  代码块显示语言
                </Label>
                <Switch id="code-lang" checked={showCodeLanguage} onCheckedChange={setShowCodeLanguage} />
              </div>
              <div className="flex flex-wrap gap-2 sm:ml-auto">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,.markdown,.txt,text/markdown,text/plain"
                  className="hidden"
                  onChange={(event) => {
                    importFile(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
                <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                  <FileUp className="size-4" />
                  导入 .md
                </Button>
                <Button variant="outline" size="sm" onClick={() => setMarkdown(WECHAT_SAMPLE)}>
                  载入示例
                </Button>
                <Button variant="ghost" size="sm" disabled={!markdown} onClick={() => setMarkdown("")}>
                  <Trash2 className="size-4" />
                  清空
                </Button>
              </div>
            </div>
          </div>
        </Card>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
          <Card className="flex min-w-0 flex-col p-3 sm:p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Markdown</p>
              <span className="text-[11px] text-muted-foreground">{markdown.length} 字符</span>
            </div>
            <Textarea
              value={markdown}
              spellCheck={false}
              onChange={(event) => setMarkdown(event.target.value)}
              placeholder="粘贴或输入 Markdown 内容"
              className="min-h-[20rem] w-full flex-1 resize-y font-mono text-xs leading-5 lg:min-h-[32rem]"
            />
          </Card>

          <Card className="flex min-w-0 flex-col p-3 sm:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">公众号预览</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={!result?.html} onClick={() => void copyRichText()}>
                  <Copy className="size-4" />
                  复制为富文本
                </Button>
                <Button variant="outline" size="sm" disabled={!result?.html} onClick={() => setShowSource((v) => !v)}>
                  <Code2 className="size-4" />
                  {showSource ? "看预览" : "看源码"}
                </Button>
              </div>
            </div>

            <div className="min-h-[20rem] flex-1 overflow-auto rounded-md border bg-white p-3 lg:min-h-[32rem]">
              {showSource ? (
                <pre className="whitespace-pre-wrap break-all font-mono text-[11px] leading-4 text-neutral-700">
                  {result?.html ?? ""}
                </pre>
              ) : (
                <div className="mx-auto w-full max-w-[420px]">
                  {/* 预览区同时承担「execCommand 复制」的选区载体，因此必须真实渲染内联样式后的 HTML */}
                  <div
                    ref={previewRef}
                    // biome-ignore lint/security/noDangerouslySetInnerHtml: 内容来自用户自己输入的 Markdown，且已由 react-markdown 转义
                    dangerouslySetInnerHTML={{ __html: result?.html ?? "" }}
                  />
                </div>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" disabled={!result?.html} onClick={() => void copySource()}>
                <Copy className="size-4" />
                复制 HTML 源码
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!result?.html}
                onClick={() =>
                  saveAs(
                    new Blob([buildWechatHtmlFile(result?.html ?? "", "公众号排版")], {
                      type: "text/html;charset=utf-8",
                    }),
                    "公众号排版.html",
                  )
                }
              >
                <Download className="size-4" />
                下载 HTML
              </Button>
              {result && result.codeBlockCount > 0 && (
                <span className="text-[11px] text-muted-foreground">已高亮 {result.codeBlockCount} 个代码块</span>
              )}
            </div>

            {result && result.imageCount > 0 && (
              <div className="mt-2 flex gap-2 rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <ImageOff className="mt-0.5 size-3.5 shrink-0" />
                <p>
                  文中有 {result.imageCount} 张图片。公众号不接受粘贴带入的外链图片，粘贴后需要在编辑器里逐张重新上传，
                  文字排版不受影响。
                </p>
              </div>
            )}
          </Card>
        </div>

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>文稿只在当前浏览器内渲染与排版，不会上传到任何服务器。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              公众号编辑器会剥掉 <code className="rounded bg-muted px-1">&lt;style&gt;</code> 标签与 class，
              所以这里把样式逐条写进元素的 style 属性；代码高亮的颜色同样是内联的。 粘贴时请用「复制为富文本」， 直接粘
              HTML 源码会变成纯文本。需要纯 HTML / PDF 请用
              <span className="font-medium">Markdown 转换</span>工具。
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
