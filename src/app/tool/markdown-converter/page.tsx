"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { renderToStaticMarkup } from "react-dom/server"
import { createElement } from "react"
import { saveAs } from "file-saver"
import { toast } from "sonner"
import { Copy, Download, FileText, FileUp, Printer, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent } from "@/components/ui/card"
import { buildHtmlDocument } from "@/lib/markdown-doc"

const SAMPLE = `# Markdown 转 HTML / PDF

在左侧输入 **Markdown**，右侧即时预览，随后可下载 HTML 或导出 PDF。

## 支持的语法

- 列表、**加粗**、*斜体*、~~删除线~~
- [链接](https://example.com) 与 \`行内代码\`
- 任务列表：
  - [x] 已完成
  - [ ] 待办

> 引用块示例

\`\`\`js
function hello(name) {
  return \`Hello, \${name}!\`
}
\`\`\`

| 功能    | 状态 |
| ------- | ---- |
| 转 HTML | ✅   |
| 转 PDF  | ✅   |
`

export default function MarkdownConverter() {
  const [markdown, setMarkdown] = useState(SAMPLE)
  const [filename, setFilename] = useState("document")
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 预览与导出共用同一套渲染，保证所见即所得。
  const markdownElement = useMemo(
    () => createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, markdown),
    [markdown]
  )

  const buildFullHtml = useCallback(() => {
    const bodyHtml = renderToStaticMarkup(markdownElement)
    return buildHtmlDocument(bodyHtml, filename || "Markdown 文档")
  }, [markdownElement, filename])

  const handleDownloadHtml = useCallback(() => {
    const html = buildFullHtml()
    saveAs(
      new Blob([html], { type: "text/html;charset=utf-8" }),
      `${filename || "document"}.html`
    )
    toast.success("HTML 已下载")
  }, [buildFullHtml, filename])

  const handleCopyHtml = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(buildFullHtml())
      toast.success("HTML 已复制到剪贴板")
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限")
    }
  }, [buildFullHtml])

  const handleExportPdf = useCallback(() => {
    const html = buildFullHtml()
    const win = window.open("", "_blank")
    if (!win) {
      toast.error("导出被浏览器拦截，请允许弹出窗口后重试")
      return
    }
    win.document.open()
    win.document.write(html)
    win.document.close()
    // 等待内容与图片渲染完成后调起打印（可另存为 PDF）。
    win.onload = () => {
      win.focus()
      win.print()
    }
    toast.info("已打开打印窗口，请在打印目标中选择“另存为 PDF”")
  }, [buildFullHtml])

  const handleUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setMarkdown(String(reader.result ?? ""))
      const base = file.name.replace(/\.(md|markdown|txt)$/i, "")
      if (base) setFilename(base)
      toast.success(`已导入 ${file.name}`)
    }
    reader.onerror = () => toast.error("文件读取失败")
    reader.readAsText(file)
    e.target.value = ""
  }, [])

  return (
    <div className="mx-auto p-6 py-8 max-w-6xl">
      <h1 className="text-3xl font-bold mb-2 text-center flex items-center justify-center gap-2">
        <FileText className="size-7" />
        Markdown 转 HTML / PDF
      </h1>
      <p className="text-center text-muted-foreground text-sm mb-6">
        编写 Markdown，实时预览，一键下载 HTML 或导出 PDF，全程本地处理，数据不出本机
      </p>

      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="filename" className="text-xs text-muted-foreground">文件名</Label>
          <Input
            id="filename"
            value={filename}
            onChange={(e) => setFilename(e.target.value)}
            placeholder="document"
            className="w-44"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => fileInputRef.current?.click()}>
            <FileUp className="size-4" />
            导入 .md
          </Button>
          <Button variant="outline" onClick={handleCopyHtml}>
            <Copy className="size-4" />
            复制 HTML
          </Button>
          <Button onClick={handleDownloadHtml}>
            <Download className="size-4" />
            下载 HTML
          </Button>
          <Button onClick={handleExportPdf}>
            <Printer className="size-4" />
            导出 PDF
          </Button>
          <Button
            variant="ghost"
            onClick={() => setMarkdown("")}
            disabled={!markdown}
          >
            <Trash2 className="size-4" />
            清空
          </Button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          className="hidden"
          onChange={handleUpload}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col">
          <Label className="text-sm font-medium mb-2">Markdown 输入</Label>
          <Textarea
            value={markdown}
            onChange={(e) => setMarkdown(e.target.value)}
            placeholder="在此输入 Markdown 内容..."
            className="min-h-[70vh] font-mono text-sm resize-none leading-relaxed"
          />
        </div>
        <div className="flex flex-col">
          <Label className="text-sm font-medium mb-2">预览</Label>
          <Card className="min-h-[70vh] overflow-auto">
            <CardContent className="p-6">
              {markdown.trim() ? (
                <article className="prose prose-sm dark:prose-invert max-w-none prose-pre:bg-muted prose-pre:text-foreground">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
                </article>
              ) : (
                <div className="flex items-center justify-center h-64 text-muted-foreground text-sm">
                  暂无内容
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
