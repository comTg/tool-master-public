// 暂存区规则：桌面构建怎样从 web 源码派生出来，全在这一个文件里。
//
// 执行者是 scripts/build-web.mjs。规则怎么登记见 AGENTS.md「规则怎么登记」，
// 每条规则的来由见 docs/desktop-tauri-plan.md 第四、五节。所有路径都相对 web 根目录（或暂存区根目录，两者一一对应）。

/**
 * 从 web 根目录复制到暂存区的条目，`as` 表示复制过去时改名。
 * 刻意不复制 `.env*`：桌面包里不能带进任何服务端密钥。
 */
export const copy = [
  { from: "src" },
  { from: "public" },
  { from: "package.json" },
  { from: "tsconfig.json" },
  { from: "postcss.config.mjs" },
  // 改名后由 overlay/next.config.js 包一层，web 的配置不在桌面端重复维护
  { from: "next.config.js", as: "next.config.web.js" },
  // wasm 运行时的 copy 脚本：复制进暂存区后在暂存区里跑，产物只写进 .stage/public（见 runtimeScripts）
  { from: "scripts/copy-ffmpeg-assets.mjs" },
  { from: "scripts/copy-heic-assets.mjs" },
  { from: "scripts/copy-ort-assets.mjs" },
  { from: "scripts/copy-harfbuzz-assets.mjs" },
  { from: "scripts/copy-pdfjs-assets.mjs" },
  { from: "scripts/fetch-pdf-editor-assets.mjs" },
];

/**
 * 不复制的路径。以 `/` 结尾的是目录（连同其下所有内容）；`*` 匹配单段内任意字符，`**` 匹配任意多段。
 * `optional: true` 的是本地构建才会生成的文件，干净的 clone 里本来就没有，没命中也不算规则失效。
 */
export const exclude = [
  { path: "src/app/api/", reason: "generate Route Handler：静态导出不支持，桌面端也没有服务端" },
  { path: "src/middleware.ts", reason: "只设了 X-Frame-Options（next.config.js 与 vercel.json 已设过）；静态导出不支持 middleware" },
  { path: "src/app/actions.ts", reason: "web-push 的 server action，没有调用方；静态导出遇到 server action 会报 ExportError" },
  {
    path: "public/noprecache/",
    optional: true,
    reason: "全是生成物：models/ 改为运行时下载，其余 6 份运行时由 runtimeScripts 在暂存区里重新生成",
  },
  { path: "public/sw.js", optional: true, reason: "PWA 历史构建产物" },
  { path: "public/sw.js.map", optional: true, reason: "PWA 历史构建产物" },
  { path: "public/workbox-*", optional: true, reason: "PWA 历史构建产物" },
  { path: "public/swe-worker-*", optional: true, reason: "PWA 历史构建产物" },
  { path: "public/fallback-*", optional: true, reason: "PWA 历史构建产物" },
  { path: "**/.DS_Store", optional: true, reason: "macOS Finder 生成的元数据" },
];

/**
 * 被 overlay/ 同路径文件覆盖的 web 文件，值为 web 原文件的 sha256。
 * web 一改原文件，构建就失败并提示同步（方案 3.3）；没登记的覆盖同样失败，防止误覆盖。
 */
export const overrides = {
  // server action → 普通函数，GoDashboard 把它当 <form action> 用
  "src/actions/navigation.ts": "733450ae4104cf9b09ee4a5ffa0d19139e25ffc4efed220ccb53d90207cc71d5",
  // PDF 编辑器的补字字体：随站点发布的开放许可字体 → Windows 自带的字体
  "src/lib/pdf-editor/fonts.ts": "f6cf2ff5cc66eea6b75e3168eb7241a856a123f9d1967897e504c1885e73e1e9",
};

/** 精确锚点补丁：`find` 在文件里出现的次数必须等于 `count`，否则构建失败。按顺序执行。 */
export const patches = [
  {
    file: "src/app/layout.tsx",
    find: 'import { SpeedInsights } from "@vercel/speed-insights/next"',
    replace: 'import DesktopBridge from "@/desktop/DesktopBridge"',
    count: 1,
    reason: "去掉 Vercel 测速脚本，同时拿到桌面端前端行为的注入点",
  },
  {
    file: "src/app/layout.tsx",
    find: "<SpeedInsights />",
    replace: "<DesktopBridge />",
    count: 1,
    reason: "同上",
  },
  {
    file: "next.config.web.js",
    find: "disable: process.env.NODE_ENV === 'development',",
    replace: "disable: true,",
    count: 1,
    reason: "关掉 PWA：资源都在本地，service worker 没有用处",
  },
  {
    file: "src/components/tool/whiteboard/Whiteboard.tsx",
    find: "import '@tldraw/tldraw/tldraw.css'",
    replace: "import '@tldraw/tldraw/tldraw.css'\nimport { desktopTldrawAssetUrls } from '@/desktop/tldraw-assets'",
    count: 1,
    reason: "白板资源改读本地（方案 4.6）",
  },
  {
    file: "src/components/tool/whiteboard/Whiteboard.tsx",
    find: "<Tldraw",
    replace: "<Tldraw assetUrls={desktopTldrawAssetUrls}",
    count: 1,
    reason: "同上",
  },
];

/**
 * 模型按需下载（方案第五节）：源码里的 "/noprecache/models/<file>" 换成远端完整 URL。
 * 「文件名 → 远端路径」不另外维护，从 web 的下载脚本 MODELS 里解析；两个方向都校验。
 */
export const models = {
  prefix: "/noprecache/models/",
  manifest: "scripts/fetch-bg-models.mjs",
  /** 与 web 下载脚本同名的环境变量；镜像须保持 HF 的路径结构并开启 CORS */
  baseUrlEnv: "BG_MODEL_BASE_URL",
  defaultBaseUrl: "https://huggingface.co",
  /** 在暂存区的这些目录里查找并替换 */
  scan: ["src", "public"],
};

/**
 * 在暂存区里跑的 web 运行时资源脚本；每个脚本的产物目录都必须原样出现在导出产物里。
 * `env` 是只传给这个脚本的环境变量。
 */
export const runtimeScripts = [
  { script: "scripts/copy-ffmpeg-assets.mjs", output: "public/noprecache/ffmpeg" },
  { script: "scripts/copy-heic-assets.mjs", output: "public/noprecache/heic-to" },
  { script: "scripts/copy-ort-assets.mjs", output: "public/noprecache/ort" },
  { script: "scripts/copy-harfbuzz-assets.mjs", output: "public/noprecache/harfbuzz" },
  { script: "scripts/copy-pdfjs-assets.mjs", output: "public/noprecache/pdfjs" },
  {
    script: "scripts/fetch-pdf-editor-assets.mjs",
    output: "public/noprecache/pdf-editor",
    // 桌面版用系统自带的字体（见 overlay/src/lib/pdf-editor/fonts.ts），不下载、不打包
    env: { PDF_EDITOR_SKIP_FONTS: "1" },
  },
];

/**
 * 写进 .stage/.gitignore 的条目。Tailwind v4 以暂存区为起点自动扫描类名、并遵守 .gitignore；
 * web 根目录的 .gitignore 让 web 构建跳过 public/noprecache 下的生成物，暂存区没有那份文件，
 * 不补的话 monaco、tldraw、ffmpeg 这些第三方文本会被一起扫进去（实测候选从 2.2 万涨到 12 万）。
 */
export const tailwindIgnore = ["/.next/", "/out/", "/public/noprecache/"];

/**
 * 暂存区自带的第三方静态资源（方案 4.6）。`{version}` 取实际安装的版本；
 * `env` 里的环境变量传给 next build，前端经 process.env.NEXT_PUBLIC_* 拿到本地路径。
 * `resolveFrom`：web 表示从根目录 node_modules 解析，desktop 表示从 desktop/node_modules 解析。
 */
export const vendorAssets = [
  {
    name: "monaco",
    package: "monaco-editor",
    resolveFrom: "web",
    include: ["min/vs"],
    target: "public/noprecache/monaco/{version}",
    env: { NEXT_PUBLIC_DESKTOP_MONACO_VS: "/noprecache/monaco/{version}/min/vs" },
  },
  {
    name: "tldraw",
    package: "@tldraw/assets",
    resolveFrom: "desktop",
    include: ["fonts", "icons", "translations", "embed-icons"],
    target: "public/noprecache/tldraw/{version}",
    env: { NEXT_PUBLIC_DESKTOP_TLDRAW_BASE: "/noprecache/tldraw/{version}" },
    // 图标名、翻译键随 tldraw 版本变，资源包必须与 web 用的 tldraw 同版本
    sameVersionAs: { package: "@tldraw/tldraw", resolveFrom: "web" },
  },
];
