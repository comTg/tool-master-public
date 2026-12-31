"use client";
import ToolApp from "@/data/tools";
// 工作台工具注册表：从 src/data/tools.ts 的 ToolApp 自动派生每个工具的元信息，
// 并决定其在浮动窗口里的渲染模式：
//   - component：登记了懒加载器的「自包含、无全局 window 监听或可门控」的轻/中量工具，
//     直接在同一 React 树内挂载，最省内存、可共享主题/Toast。
//   - iframe：未登记加载器的工具一律回退 iframe 完全隔离（独立 window/Worker/DOM），
//     用于重量级或依赖全局监听的工具（白板、代码运行、键盘测试、地图等）。
// 新增工具时：默认即为 iframe 可用；若确认安全再来这里加一行 component 加载器即可。
import { type ComponentType, type LazyExoticComponent, lazy } from "react";
import type { ElementType } from "react";

export type ToolRenderMode = "component" | "iframe";

export interface ToolMeta {
  id: string;
  title: string;
  description?: string;
  icon: ElementType;
  href: string;
  mode: ToolRenderMode;
  /** component 模式：懒加载的工具组件 */
  Component?: LazyExoticComponent<ComponentType<unknown>>;
  /** iframe 模式：iframe 的 src（内部工具追加 ?bare=1 去掉外壳） */
  src?: string;
  /** 打开时的默认窗口尺寸 */
  defaultSize: { width: number; height: number };
}

// 组件模式加载器。直接懒加载各工具的 page 模块（其默认导出即为纯客户端工具组件）。
// 未在此登记的工具会自动回退 iframe 模式。
const COMPONENT_LOADERS: Record<
  string,
  (() => Promise<{ default: ComponentType<Record<string, never>> }>) | undefined
> = {
  calculator: () => import("@/app/tool/calculator/page"),
  "mortgage-calculator": () => import("@/app/tool/mortgage-calculator/page"),
  "income-tax-calculator": () => import("@/app/tool/income-tax-calculator/page"),
  "color-converter": () => import("@/app/tool/color-converter/page"),
  "color-accessibility": () => import("@/app/tool/color-accessibility/page"),
  "timestamp-converter": () => import("@/app/tool/timestamp-converter/page"),
  "date-calculator": () => import("@/app/tool/date-calculator/page"),
  "unit-converter": () => import("@/app/tool/unit-converter/page"),
  "hash-generator": () => import("@/app/tool/hash-generator/page"),
  "regex-tester": () => import("@/app/tool/regex-tester/page"),
  "jwt-decoder": () => import("@/app/tool/jwt-decoder/page"),
  "cron-parser": () => import("@/app/tool/cron-parser/page"),
  "uuid-generator": () => import("@/app/tool/uuid-generator/page"),
  "password-generator": () => import("@/app/tool/password-generator/page"),
  "url-parser": () => import("@/app/tool/url-parser/page"),
  "crypto-tool": () => import("@/app/tool/crypto-tool/page"),
  "ip-subnet": () => import("@/app/tool/ip-subnet/page"),
  "text-converter": () => import("@/app/tool/text-converter/page"),
  // text-compare 的 page 是 Server Component（导出 metadata），直接引其内部客户端组件。
  "text-compare": () => import("@/components/code-compare/CodeCompareContainer"),
  "text-cleaner": () => import("@/app/tool/text-cleaner/page"),
  "subtitle-tool": () => import("@/app/tool/subtitle-tool/page"),
  "json-formatter": () => import("@/app/tool/json-formatter/page"),
  "json-type-generator": () => import("@/app/tool/json-type-generator/page"),
  "data-format-converter": () => import("@/app/tool/data-format-converter/page"),
  "sql-formatter": () => import("@/app/tool/sql-formatter/page"),
  "xml-tool": () => import("@/app/tool/xml-tool/page"),
  "mock-data-generator": () => import("@/app/tool/mock-data-generator/page"),
  "radix-calculator": () => import("@/app/tool/radix-calculator/page"),
  "markdown-converter": () => import("@/app/tool/markdown-converter/page"),
  "md-to-wechat": () => import("@/app/tool/md-to-wechat/page"),
  "csv-json-converter": () => import("@/app/tool/csv-json-converter/page"),
  "table-cleaner": () => import("@/app/tool/table-cleaner/page"),
  "zip-tool": () => import("@/app/tool/zip-tool/page"),
  "pdf-merge": () => import("@/app/tool/pdf-merge/page"),
  "pdf-split": () => import("@/app/tool/pdf-split/page"),
  "pdf-organizer": () => import("@/app/tool/pdf-organizer/page"),
  "pdf-image": () => import("@/app/tool/pdf-image/page"),
  "pdf-watermark": () => import("@/app/tool/pdf-watermark/page"),
  "local-translator": () => import("@/app/tool/local-translator/page"),
  "note-list": () => import("@/app/tool/note-list/page"),
  "world-clock": () => import("@/app/tool/world-clock/page"),
  "qr-code": () => import("@/app/tool/qr-code/page"),
  "barcode-generator": () => import("@/app/tool/barcode-generator/page"),
  "webp-converter": () => import("@/app/tool/webp-converter/page"),
  "svg-png-converter": () => import("@/app/tool/svg-png-converter/page"),
  "image-adjuster": () => import("@/app/tool/image-adjuster/page"),
  "batch-image-converter": () => import("@/app/tool/batch-image-converter/page"),
  "id-photo-layout": () => import("@/app/tool/id-photo-layout/page"),
  "image-splitter": () => import("@/app/tool/image-splitter/page"),
  "image-stitcher": () => import("@/app/tool/image-stitcher/page"),
  "image-watermark": () => import("@/app/tool/image-watermark/page"),
  "construction-watermark": () => import("@/app/tool/construction-watermark/page"),
  "image-exif": () => import("@/app/tool/image-exif/page"),
  "image-mosaic": () => import("@/app/tool/image-mosaic/page"),
  "image-data-url": () => import("@/app/tool/image-data-url/page"),
  "glitch-art": () => import("@/app/tool/glitch-art/page"),
  "favicon-generator": () => import("@/app/tool/favicon-generator/page"),
  "file-duplicates": () => import("@/app/tool/file-duplicates/page"),
  "whip-relief": () => import("@/app/tool/whip-relief/page"),
  "svg-path-generator": () => import("@/app/tool/svg-path-generator/page"),
  "stamp-maker": () => import("@/app/tool/stamp-maker/page"),
  "css-effects": () => import("@/app/tool/css-effects/page"),
  "svg-optimizer": () => import("@/app/tool/svg-optimizer/page"),
  // kanban 的 page 是 Server Component，直接引其内部客户端组件（具名导出转 default）。
  kanban: () => import("@/components/tool/kanban/KanbanBoard").then((m) => ({ default: m.KanbanBoard })),
};

// 每个工具的默认窗口尺寸（重工具给大一点，其余用 DEFAULT_SIZE）。
const DEFAULT_SIZE = { width: 760, height: 560 };
const SIZE_HINTS: Record<string, { width: number; height: number }> = {
  whiteboard: { width: 1040, height: 700 },
  "code-runner": { width: 940, height: 660 },
  map: { width: 900, height: 620 },
  kanban: { width: 960, height: 640 },
  // 全局快捷键、整窗拖放、PDFium 与改字 Worker、按需下载的几十 MB 字体，保持 iframe 隔离且不注册组件加载器。
  "pdf-editor": { width: 1280, height: 860 },
  "pdf-merge": { width: 880, height: 640 },
  "pdf-split": { width: 900, height: 660 },
  "pdf-organizer": { width: 980, height: 700 },
  "pdf-image": { width: 900, height: 660 },
  // 编辑区 + 纸面预览并排，窗口给大些
  "markdown-converter": { width: 1080, height: 760 },
  "md-to-wechat": { width: 1060, height: 740 },
  "csv-json-converter": { width: 1020, height: 700 },
  "json-type-generator": { width: 980, height: 700 },
  "data-format-converter": { width: 1020, height: 700 },
  "sql-formatter": { width: 1020, height: 700 },
  "xml-tool": { width: 1020, height: 700 },
  "mock-data-generator": { width: 1040, height: 720 },
  "radix-calculator": { width: 900, height: 720 },
  "table-cleaner": { width: 1080, height: 720 },
  "zip-tool": { width: 940, height: 680 },
  "subtitle-tool": { width: 980, height: 700 },
  // OCR 首次加载 Worker、WASM 与语言数据，使用 iframe 隔离以避免占用工作台 React 树。
  "local-ocr": { width: 920, height: 700 },
  // 会拉起 pdfjs worker，扫描件分支还会再拉 OCR worker，保持 iframe 隔离。
  "pdf-extract": { width: 980, height: 720 },
  // 同时用 pdfjs worker 渲染预览与 canvas 重压图像，保持 iframe 隔离。
  "pdf-compress": { width: 1000, height: 740 },
  // 画板 + 逐页预览 + pdfjs worker，需要较大画布。
  "pdf-sign": { width: 1100, height: 780 },
  // FFmpeg Core、Worker 与虚拟文件系统占用较高，保持 iframe 隔离且不注册组件加载器。
  "video-to-audio": { width: 980, height: 720 },
  "video-transcoder": { width: 980, height: 720 },
  "video-compare": { width: 1060, height: 760 },
  "video-trim": { width: 980, height: 720 },
  "video-to-gif": { width: 980, height: 720 },
  // ONNX 运行时 + 66MB 模型 + 分块推理，保持 iframe 隔离。
  "image-upscale": { width: 1040, height: 760 },
  // 加载 600KB 子集化 wasm 并处理几十 MB 字体，保持 iframe 隔离。
  "font-subset": { width: 980, height: 740 },
  // 视频预览 + 水印拖拽定位 + FFmpeg 烧录，窗口给大些。
  "video-watermark": { width: 1040, height: 760 },
  // WASM 解码 + 全局键盘监听（空格/S/I/O 等），保持 iframe 隔离且不注册组件加载器。
  "audio-cutter": { width: 1040, height: 760 },
  // 需要独立 window 承载 getDisplayMedia 媒体流与 MediaRecorder，保持 iframe 隔离。
  "screen-recorder": { width: 900, height: 700 },
  // 处理超大 Office 文档（可能 1GB+），使用 iframe 隔离内存，不注册组件加载器。
  "docx-compressor": { width: 920, height: 720 },
  // mammoth 会把整个 docx 读进内存解析，同样保持 iframe 隔离。
  "docx-to-markdown": { width: 960, height: 720 },
  // 依赖 document 级 paste 监听，保持 iframe 隔离，避免抢走工作台内其他窗口的粘贴事件。
  "clipboard-image": { width: 900, height: 680 },
  // 同样依赖 document 级 paste 监听，且会拉起 ORT 推理 Worker（WASM/WebGPU）与几十 MB 模型，
  // 保持 iframe 隔离且不注册组件加载器。
  "image-bg-removal": { width: 1060, height: 760 },
  // 同 image-bg-removal：paste 监听 + ORT Worker + 28MB 模型，iframe 隔离
  "image-watermark-remover": { width: 1080, height: 760 },
  "pdf-watermark": { width: 880, height: 660 },
  "batch-image-converter": { width: 980, height: 700 },
  // libheif WASM 解码 + 大图 ImageBitmap 占内存较高，保持 iframe 隔离且不注册组件加载器。
  "heic-converter": { width: 980, height: 720 },
  "id-photo-layout": { width: 980, height: 720 },
  "file-duplicates": { width: 900, height: 680 },
  calculator: { width: 640, height: 620 },
  "income-tax-calculator": { width: 1060, height: 740 },
  "image-compress": { width: 460, height: 660 },
  "image-watermark": { width: 1020, height: 700 },
  "construction-watermark": { width: 1080, height: 760 },
  "image-stitcher": { width: 1020, height: 700 },
  "image-mosaic": { width: 1000, height: 720 },
  "image-data-url": { width: 960, height: 700 },
  "favicon-generator": { width: 940, height: 680 },
  "whip-relief": { width: 920, height: 700 },
  "password-generator": { width: 960, height: 700 },
  "color-accessibility": { width: 960, height: 680 },
  "qr-code": { width: 1020, height: 720 },
  "barcode-generator": { width: 1000, height: 720 },
  "stamp-maker": { width: 1020, height: 740 },
  "crypto-tool": { width: 980, height: 760 },
  "ip-subnet": { width: 900, height: 760 },
  "css-effects": { width: 980, height: 760 },
  "svg-optimizer": { width: 980, height: 760 },
};

function toId(href: string): string {
  const m = href.match(/^\/tool\/([^/?#]+)/);
  return m ? m[1] : href.replace(/^\//, "").replace(/[/.]/g, "-");
}

const META = new Map<string, ToolMeta>();
for (const cat of ToolApp) {
  for (const app of cat.list) {
    const id = toId(app.href);
    if (META.has(id)) continue;
    const loader = COMPONENT_LOADERS[id];
    const isInternal = app.href.startsWith("/tool/");
    META.set(id, {
      id,
      title: app.title,
      description: app.description,
      icon: app.icon,
      href: app.href,
      mode: loader ? "component" : "iframe",
      Component: loader ? (lazy(loader) as LazyExoticComponent<ComponentType<unknown>>) : undefined,
      src: loader ? undefined : isInternal ? `${app.href}?bare=1` : app.href,
      defaultSize: SIZE_HINTS[id] ?? DEFAULT_SIZE,
    });
  }
}

export const TOOL_META = META;
export const ALL_TOOLS: ToolMeta[] = [...META.values()];

export function getTool(id: string): ToolMeta | undefined {
  return META.get(id);
}

// 按分类分组的工具列表（供工具选择器渲染），保留 ToolApp 的分类顺序与图标。
export interface ToolCategory {
  id: string;
  title: string;
  icon: ElementType;
  tools: ToolMeta[];
}

export const TOOL_CATEGORIES: ToolCategory[] = ToolApp.map((cat) => ({
  id: cat.id,
  title: cat.title,
  icon: cat.icon,
  tools: cat.list.map((app) => getTool(toId(app.href))).filter((t): t is ToolMeta => Boolean(t)),
}));
