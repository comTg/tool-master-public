# AGENTS.md · 项目开发规范

面向在本仓库工作的 AI 助手与协作者的工程规范。**新增/修改工具前请先读本文件。**

> 待开发工具的排期与逐个实施方案见 [TOOLS_ROADMAP.md](TOOLS_ROADMAP.md)。

## 项目定位

`tool-master` 是一个 **隐私优先、纯浏览器本地处理** 的在线工具箱（Next.js 15 App Router + React 19 + Tailwind v4）。核心理念：

- **数据不出本机**：能在浏览器端完成的处理（文件解析、图片/PDF 转换、编解码等）一律本地完成，不上传服务端。工具的 `description` 与页面副标题应显式说明这一点（如「纯浏览器本地处理不上传」）。
- 工具既可作为独立页面 `/tool/<id>` 访问，也可在「工作台」`/workspace` 的浮动窗口中挂载。

## 工具链

- **包管理器只用 pnpm**（`preinstall` 用 `only-allow pnpm` 强制）。安装依赖到根：`pnpm add -w <pkg>`。
- 本机 Bash 环境经 fnm 管理 node/pnpm；构建 `pnpm build`（等价 `next build --no-lint`），lint 用 Biome（`pnpm lint`）。
- UI 组件库为 shadcn 风格，位于 `src/components/ui/*`；类名合并用 `@/lib/utils` 的 `cn()`；图标用 `lucide-react`；轻提示用 `sonner` 的 `toast`。
- PDF 编辑器（`src/lib/pdf-editor/`、`src/components/tool/pdf-editor/`）自成一套引擎，改它之前先读 [docs/pdf-editor.md](docs/pdf-editor.md)。
- 优先复用已装依赖：`pdf-lib`/`pdfjs-dist`（PDF）、`jszip`+`file-saver`（打包下载）、`sharp`、`jsqr`/`qrcode.react`、`dexie`（IndexedDB）等。

## 新增一个工具（标准流程）

1. **纯逻辑**放 `src/lib/<name>.ts`：与框架无关、不引入 React，纯函数 + 明确的类型导出，附中文注释说明算法与边界（参考 `src/lib/mortgage.ts`、`src/lib/pdf-split.ts`）。逻辑与 UI 分离，便于复用与推理。
2. **UI** 放 `src/app/tool/<id>/page.tsx`：首行 `"use client"`，**默认导出**即为工具组件（`page.tsx` 本身就是客户端组件，不再拆 client 文件）。
3. **注册到目录** `src/data/tools.ts` 的 `ToolApp`：在合适分类的 `list` 中加一项 `{ title, description, icon, href: "/tool/<id>", bgColor, iconColor }`。分类调整只改这一处，首页锚点与侧边栏会自动同步。
4. **登记渲染模式** `src/data/tool-registry.ts`：
   - 自包含、无全局 `window` 监听、可安全内嵌的轻/中量工具 → 在 `COMPONENT_LOADERS` 加一行懒加载器（`component` 模式，在工作台同一 React 树内挂载，最省内存、共享主题/Toast）。
   - 重量级或依赖全局监听/独立 DOM 的工具（白板、代码运行、键盘测试等）→ 不登记，自动回退 `iframe` 模式（`/tool/<id>?bare=1` 加载，`?bare=1` 时不渲染侧边栏外壳）。
   - 需要更大初始窗口时，在 `SIZE_HINTS` 里加尺寸。
5. UI 文案用中文；代码注释沿用现有中文风格。

## 移动端适配（强制规范）

**每个工具都必须适配移动端**，在 ~360px 宽度下可正常使用、无横向溢出。参考 `src/app/tool/mortgage-calculator/page.tsx`。要求：

- **根容器**用 `h-full min-h-0 overflow-y-auto`，让内容在整页与浮动窗口/iframe 内都能自身滚动；内层再包一个 `max-w-* mx-auto w-full` 居中容器。
- **响应式间距**：内边距 `p-2 sm:p-4 md:p-6`、间隙 `gap-3 sm:gap-4`，移动端更紧凑。
- **响应式布局**：默认单列，`lg:` 起再分栏，如 `grid-cols-1 lg:grid-cols-[minmax(0,360px)_1fr]`。禁止写死会溢出的像素宽度；容器多用 `min-w-0` / `w-full` / `max-w-*`。
- **响应式字号**：标题 `text-lg sm:text-2xl` 之类逐档放大。
- **次要信息在小屏隐藏**：副标题/说明用 `hidden md:inline`。
- **输入框**按语义设置 `type` 与 `inputMode`（数字用 `inputMode="decimal"`/`numeric`），方便唤起合适的手机键盘；可点击目标高度 ≥ 36px。
- **按钮组/标签组**用 `flex-wrap` 换行，不挤成一行。
- **表格等宽内容**放进 `overflow-x-auto` 容器内单独横向滚动，页面主体不得出现横向滚动条。
- 提交前在窄视口（≈360–414px）自测一遍。

## 文件拖入

接收图片等文件的工具，拖入要**整窗接收**：用 `src/hooks/use-file-drop.ts` 的 `useFileDrop`，遮罩用 `src/components/shared/FileDropOverlay.tsx`。不要只在预览框、上传框这类小区域上接收：拖偏了就进不去，没接住的文件还会让浏览器把整页导航到这个文件，正在编辑的内容全丢。参考 `src/app/tool/construction-watermark/page.tsx`。

- **范围**：独立页面是整个窗口（含侧边栏）；工作台组件模式下只是本工具的浮窗，同一页面里可能开着几个工具。iframe 模式本身是独立文档，按独立页面算。
- **接法**：`const { dragging, dropTarget } = useFileDrop((files) => …)`，回调做的事和点「选择文件」一样；`<FileDropOverlay show={dragging} target={dropTarget}>松开即可…</FileDropOverlay>` 在组件树哪一层渲染都行（会挂到 body 或浮窗上）。原来的上传框保留点击选择，`dragging` 可以继续用来高亮它，但不要再给它挂 `onDragOver` / `onDrop`。
- **处理中**：工具自己的「选择 / 重新选择」按钮在处理中是禁用的，就把同样的条件传给 `useFileDrop(…, { busy })` 和 `FileDropOverlay` 的 `busy`。拖放照样接住、不让浏览器跳走，但只提示「完成后再拖入」，不会中途换掉正在处理的文件。拖入的文件属于某个标签页时，回调里先切到那一页，结果才看得见。
- **一个工具同一时刻只能有一处调用**，否则一次拖放会被处理两遍。分标签页、各标签页收不同文件的，放进各自的标签页组件里（没激活的标签页不挂载），或者在页面里调用一次、按当前标签页分发。
- **只接外部拖进来的文件**：页面自己拖出来的缩略图、选中的文字不算；文字、链接拖进输入框照常走浏览器默认行为。
- 自己写拖放时的几个坑见 hook 的注释。

## 桌面端

`desktop/` 是 Windows 桌面版（Tauri 2），规范见 [desktop/AGENTS.md](desktop/AGENTS.md)，方案见 [docs/desktop-tauri-plan.md](docs/desktop-tauri-plan.md)。它把 web 源码复制到暂存区后再改，**web 代码不用为它做任何事，也不能 import `desktop/` 下的文件**。

桌面构建依赖下面这些 web 侧锚点。改到它们时桌面构建会报错并指出失效的规则，这是预期行为，按方案 3.3 同步即可，不影响 web 构建和部署：

- `src/actions/navigation.ts` 的内容（桌面端有覆盖版，登记了原文件哈希）；
- `src/app/layout.tsx` 里的 `<SpeedInsights />` 及其 import；
- `next.config.js` 里 next-pwa 的那一行 `disable:`；
- `/noprecache/models/` 模型路径前缀，以及 `scripts/fetch-bg-models.mjs` 里 `MODELS` 的写法；
- `src/components/tool/whiteboard/Whiteboard.tsx` 里的 `<Tldraw` 和 tldraw 样式 import；升级 tldraw 时，`desktop/package.json` 里的 `@tldraw/assets` 要改成同一版本。

## 提交约定

- 提交信息用中文、`feat:`/`fix:` 前缀（沿用现有 git 历史风格）。
- 只在用户明确要求时提交或推送。
