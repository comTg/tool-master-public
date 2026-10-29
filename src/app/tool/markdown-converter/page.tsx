"use client";

import { FileDropOverlay } from "@/components/shared/FileDropOverlay";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useFileDrop } from "@/hooks/use-file-drop";
import {
  DEFAULT_PAGE_OPTIONS,
  DOC_STYLE_ID,
  PAGE_MARGINS,
  PAPER_SIZES,
  type PageOptions,
  buildDocumentStyles,
  buildHtmlDocument,
  getPaper,
  localImageName,
  mmToPx,
  remarkLooseLists,
  remarkPreserveLineBreaks,
} from "@/lib/markdown-doc";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import {
  Copy,
  Download,
  FileText,
  FileUp,
  ImageOff,
  ImagePlus,
  Info,
  Printer,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  type ComponentProps,
  createElement,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown, { type ExtraProps, defaultUrlTransform } from "react-markdown";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";

const SAMPLE = `# Markdown 转 HTML / PDF

在左侧输入 **Markdown**，右侧按纸面实时预览，排版仿照 Typora 的 GitHub 主题。
导出 PDF 会调起浏览器打印，目标选「另存为 PDF」即可。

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

## 换行与图片

段落里的单个换行会原样保留，
可以在上方关掉，改回标准 Markdown 的合并成空格。

用相对路径引用的本地图片（如 \`![头像](./head.jpg)\`），把图片和 .md 一起拖进来就能显示。
`;

/** 预览与打印用的 Open Sans 字体文件目录（public/fonts/open-sans） */
const FONT_BASE_URL = "/fonts/open-sans";
const TEXT_FILE = /\.(md|markdown|txt)$/i;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

interface LocalImage {
  name: string;
  url: string;
}

// Typora 把表格包在 <figure class="table-figure"> 里，表格的上下间距写在 figure 上
function TableFigure({ node: _node, ...props }: ComponentProps<"table"> & ExtraProps) {
  return (
    <figure className="table-figure">
      <table {...props} />
    </figure>
  );
}

/**
 * 渲染 Markdown 正文。传入 images 时，引用本地文件的图片换成所选文件的 blob 地址，没找到文件的先去掉地址，
 * 并返回这些图片的路径；下载 HTML 时不传，图片保留原路径，和 Typora 导出的 HTML 一样放到图片所在目录就能显示。
 */
function renderMarkdown(markdown: string, preserveLineBreaks: boolean, images?: ReadonlyMap<string, LocalImage>) {
  const missing = new Set<string>();
  const html = renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      {
        remarkPlugins: preserveLineBreaks
          ? [remarkGfm, remarkLooseLists, remarkPreserveLineBreaks]
          : [remarkGfm, remarkLooseLists],
        // 放行 Markdown 里的 HTML，如 Typora 缩放图片时写的 <img style="zoom:20%">
        rehypePlugins: [rehypeRaw],
        remarkRehypeOptions: { footnoteLabel: "脚注", footnoteBackLabel: "回到正文" },
        components: { table: TableFigure },
        urlTransform: (url, key, node) => {
          if (key !== "src" || node.tagName !== "img") return defaultUrlTransform(url);
          // Typora 支持 base64 内嵌图片，默认的地址过滤会把 data: 去掉
          if (/^data:image\//i.test(url)) return url;
          const name = localImageName(url);
          if (!name) return defaultUrlTransform(url);
          const image = images?.get(name);
          if (image) return image.url;
          if (!images) return url;
          // 预览和打印时不留原路径：浏览器会按相对路径去请求本站，把本地文件名发给服务器
          missing.add(url);
          return null;
        },
      },
      markdown,
    ),
  );
  return { html, missing: [...missing] };
}

function OptionGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; label: string; hint?: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label className="shrink-0 text-xs text-muted-foreground">{label}</Label>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={value === option.id}
            title={option.hint}
            onClick={() => onChange(option.id)}
            className={cn(
              "min-h-9 rounded-md border px-3 text-xs transition-colors",
              value === option.id ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const MARGIN_OPTIONS = PAGE_MARGINS.map((margin) => ({
  id: margin.id,
  label: margin.label,
  hint: `上下 ${margin.vertical}mm，左右 ${Math.round(margin.horizontal)}mm`,
}));

export default function MarkdownConverter() {
  const [markdown, setMarkdown] = useState(SAMPLE);
  const [filename, setFilename] = useState("document");
  const [page, setPage] = useState<PageOptions>(DEFAULT_PAGE_OPTIONS);
  const [preserveLineBreaks, setPreserveLineBreaks] = useState(true);
  const [images, setImages] = useState<ReadonlyMap<string, LocalImage>>(() => new Map());
  const imagesRef = useRef(images);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const title = filename.trim() || "Markdown 文档";
  // 预览跟随延迟值，长文档打字不卡；导出时用最新输入重新渲染
  const deferredMarkdown = useDeferredValue(markdown);
  const rendered = useMemo(
    () => renderMarkdown(deferredMarkdown, preserveLineBreaks, images),
    [deferredMarkdown, preserveLineBreaks, images],
  );

  const updatePage = (patch: Partial<PageOptions>) => setPage((prev) => ({ ...prev, ...patch }));

  // ---------- 本地图片：按文件名匹配 Markdown 里的相对路径，用 blob 地址显示 ----------

  const replaceImages = useCallback((next: ReadonlyMap<string, LocalImage>) => {
    imagesRef.current = next;
    setImages(next);
  }, []);

  useEffect(
    () => () => {
      for (const image of imagesRef.current.values()) URL.revokeObjectURL(image.url);
    },
    [],
  );

  const addImages = useCallback(
    (files: File[]) => {
      const next = new Map(imagesRef.current);
      for (const file of files) {
        const key = file.name.toLowerCase();
        const previous = next.get(key);
        if (previous) URL.revokeObjectURL(previous.url);
        next.set(key, { name: file.name, url: URL.createObjectURL(file) });
      }
      replaceImages(next);
    },
    [replaceImages],
  );

  const clearImages = () => {
    for (const image of imagesRef.current.values()) URL.revokeObjectURL(image.url);
    replaceImages(new Map());
  };

  const importFiles = useCallback(
    (files: File[]) => {
      const textFile = files.find((file) => TEXT_FILE.test(file.name));
      const imageFiles = files.filter((file) => file.type.startsWith("image/") || IMAGE_FILE.test(file.name));
      if (!textFile && imageFiles.length === 0) {
        toast.error("只能导入 .md / .txt 文件和图片");
        return;
      }
      if (imageFiles.length > 0) addImages(imageFiles);
      if (!textFile) {
        toast.success(`已添加 ${imageFiles.length} 张图片`);
        return;
      }
      textFile
        .text()
        .then((text) => {
          setMarkdown(text);
          const base = textFile.name.replace(TEXT_FILE, "");
          if (base) setFilename(base);
          toast.success(
            imageFiles.length > 0
              ? `已导入 ${textFile.name} 和 ${imageFiles.length} 张图片`
              : `已导入 ${textFile.name}`,
          );
        })
        .catch(() => toast.error("文件读取失败"));
    },
    [addImages],
  );

  const { dragging, dropTarget } = useFileDrop(importFiles);

  // ---------- 预览：iframe 里按打印效果画出一张纸 ----------

  // iframe 只加载一次骨架，之后原地替换样式和正文：编辑时不闪烁，滚动位置也不丢
  const previewShell = useMemo(
    () =>
      buildHtmlDocument("", {
        title: "打印预览",
        page: DEFAULT_PAGE_OPTIONS,
        fontBaseUrl: FONT_BASE_URL,
        preview: true,
      }),
    [],
  );

  const fitPreview = useCallback(() => {
    const frame = frameRef.current;
    const root = frame?.contentDocument?.documentElement;
    if (!frame || !root) return;
    // 纸宽加两侧 12px 留白缩放到预览框宽度，另给滚动条留 16px；预览框够宽时按 1:1 显示
    const zoom = Math.min(1, (frame.clientWidth - 16) / (mmToPx(getPaper(page.paper).widthMm) + 24));
    root.style.setProperty("--preview-zoom", String(Math.max(zoom, 0.1)));
  }, [page.paper]);

  const syncPreviewStyle = useCallback(() => {
    const style = frameRef.current?.contentDocument?.getElementById(DOC_STYLE_ID);
    if (!style) return;
    style.textContent = buildDocumentStyles(page, FONT_BASE_URL);
    fitPreview();
  }, [page, fitPreview]);

  const syncPreviewBody = useCallback(() => {
    const write = frameRef.current?.contentDocument?.getElementById("write");
    if (write) write.innerHTML = rendered.html;
  }, [rendered.html]);

  // 骨架还没加载完时取不到节点，onLoad 里会再同步一次
  useEffect(() => syncPreviewStyle(), [syncPreviewStyle]);
  useEffect(() => syncPreviewBody(), [syncPreviewBody]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(() => fitPreview());
    observer.observe(frame);
    return () => observer.disconnect();
  }, [fitPreview]);

  // ---------- 导出 ----------

  // 下载与复制的 HTML 不内嵌字体（离开本站加载不到），图片保留原路径
  const buildDownloadHtml = () => buildHtmlDocument(renderMarkdown(markdown, preserveLineBreaks).html, { title, page });

  const handleDownloadHtml = () => {
    saveAs(
      new Blob([buildDownloadHtml()], { type: "text/html;charset=utf-8" }),
      `${filename.trim() || "document"}.html`,
    );
    toast.success("HTML 已下载");
  };

  const handleCopyHtml = async () => {
    try {
      await navigator.clipboard.writeText(buildDownloadHtml());
      toast.success("HTML 已复制到剪贴板");
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const handleExportPdf = () => {
    const body = renderMarkdown(markdown, preserveLineBreaks, images).html;
    const html = buildHtmlDocument(body, { title, page, fontBaseUrl: FONT_BASE_URL });
    const win = window.open("", "_blank");
    if (!win) {
      toast.error("导出被浏览器拦截，请允许弹出窗口后重试");
      return;
    }
    // 窗口标题就是「另存为 PDF」时的默认文件名
    win.document.open();
    win.document.write(html);
    win.document.close();
    // 等图片和字体加载完再调起打印，对话框关掉后关闭这个临时窗口
    win.onload = () => {
      void win.document.fonts.ready.then(() => {
        win.addEventListener("afterprint", () => win.close());
        win.focus();
        win.print();
      });
    };
    toast.info("已打开打印窗口：目标选「另存为 PDF」，并取消勾选「页眉和页脚」");
  };

  const pickFiles = (input: HTMLInputElement) => {
    importFiles(Array.from(input.files ?? []));
    input.value = "";
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <FileText className="size-5 sm:size-6" />
            Markdown 转 HTML / PDF
          </h1>
          <p className="mt-1 hidden text-sm text-muted-foreground md:block">
            仿 Typora 导出：GitHub 主题排版、纸面实时预览、保留单换行，支持本地图片，全程本地处理，数据不出本机
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex w-full flex-col gap-1.5 sm:w-48">
                <Label htmlFor="filename" className="text-xs text-muted-foreground">
                  文件名
                </Label>
                <Input
                  id="filename"
                  value={filename}
                  onChange={(event) => setFilename(event.target.value)}
                  placeholder="document"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                  <FileUp className="size-4" />
                  导入 .md / 图片
                </Button>
                <Button variant="outline" size="sm" onClick={() => void handleCopyHtml()}>
                  <Copy className="size-4" />
                  复制 HTML
                </Button>
                <Button variant="outline" size="sm" onClick={handleDownloadHtml}>
                  <Download className="size-4" />
                  下载 HTML
                </Button>
                <Button size="sm" onClick={handleExportPdf}>
                  <Printer className="size-4" />
                  导出 PDF
                </Button>
                <Button variant="ghost" size="sm" disabled={!markdown} onClick={() => setMarkdown("")}>
                  <Trash2 className="size-4" />
                  清空
                </Button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".md,.markdown,.txt,text/markdown,text/plain,image/*"
                className="hidden"
                onChange={(event) => pickFiles(event.target)}
              />
              <input
                ref={imageInputRef}
                type="file"
                multiple
                accept="image/*"
                className="hidden"
                onChange={(event) => pickFiles(event.target)}
              />
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t pt-3">
              <OptionGroup
                label="纸张"
                options={PAPER_SIZES}
                value={page.paper}
                onChange={(paper) => updatePage({ paper })}
              />
              <OptionGroup
                label="页边距"
                options={MARGIN_OPTIONS}
                value={page.margin}
                onChange={(margin) => updatePage({ margin })}
              />
              <div className="flex min-w-[13rem] items-center gap-2">
                <Label className="shrink-0 text-xs text-muted-foreground">打印字号</Label>
                <Slider
                  min={11}
                  max={16}
                  step={1}
                  value={[page.printFontSize]}
                  onValueChange={(next) => updatePage({ printFontSize: next[0] })}
                  className="min-w-0 flex-1"
                />
                <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                  {page.printFontSize}px
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="line-breaks" className="text-xs font-normal text-muted-foreground">
                  保留单换行
                </Label>
                <Switch id="line-breaks" checked={preserveLineBreaks} onCheckedChange={setPreserveLineBreaks} />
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
              placeholder="在此输入 Markdown，或把 .md 文件和图片拖进来"
              className="min-h-[20rem] w-full flex-1 resize-y font-mono text-xs leading-5 lg:min-h-[38rem]"
            />
          </Card>

          <Card className="flex min-w-0 flex-col p-3 sm:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">打印预览</p>
              <span className="text-[11px] text-muted-foreground">
                {getPaper(page.paper).label} · 分页以打印对话框为准
              </span>
            </div>
            <iframe
              ref={frameRef}
              title="打印预览"
              srcDoc={previewShell}
              // 只给同源权限：父页面要往里写内容，Markdown 里的 HTML 不能执行脚本
              sandbox="allow-same-origin"
              onLoad={() => {
                syncPreviewStyle();
                syncPreviewBody();
              }}
              // prosemirror.css 给全站的 iframe 加了 8px 黄边，且不在 CSS 层里，Tailwind 的 border 类压不住，只能写内联样式
              style={{ border: "none" }}
              className="h-[26rem] w-full rounded-md bg-muted sm:h-[32rem] lg:h-[38rem]"
            />

            {rendered.missing.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <ImageOff className="size-3.5 shrink-0" />
                <p className="min-w-0 flex-1 break-all">
                  {rendered.missing.length} 张本地图片还没添加：{rendered.missing.join("、")}。把图片拖进来，或者
                </p>
                <Button variant="outline" size="sm" onClick={() => imageInputRef.current?.click()}>
                  <ImagePlus className="size-4" />
                  添加图片
                </Button>
              </div>
            )}
            {images.size > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                <span className="min-w-0 break-all">
                  已添加图片：
                  {[...images.values()].map((image) => image.name).join("、")}
                </span>
                <Button variant="ghost" size="sm" onClick={clearImages}>
                  移除
                </Button>
              </div>
            )}
          </Card>
        </div>

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <Printer className="mt-0.5 size-4 shrink-0" />
            <p>
              「导出 PDF」会打开打印窗口：目标选「另存为 PDF」，取消勾选「页眉和页脚」；纸张和页边距已由页面设定，
              其余保持默认即可。
            </p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              排版做法与 Typora 相同：Markdown 渲染成 HTML，套上 GitHub 主题和打印样式，交给浏览器的打印引擎排成 PDF，
              文字可以选中、链接可以点击。下载的 HTML 保留图片的原路径，放到图片所在目录打开即可。
            </p>
          </div>
          <div className="mt-2 flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>文档和图片只在当前浏览器里处理，不会上传到任何服务器。</p>
          </div>
        </Card>
      </div>

      <FileDropOverlay show={dragging} target={dropTarget}>
        松开即可导入 Markdown 和图片
      </FileDropOverlay>
    </div>
  );
}
