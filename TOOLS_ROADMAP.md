# TOOLS_ROADMAP.md · 新工具开发方案

本文件是 `tool-master` 后续新增工具的**开发排期与实施方案**。基于现有 63 个工具（见 [src/data/tools.ts](src/data/tools.ts)）的功能盘点，按「填补的空缺 × 实现成本」排序为 4 个批次，逐批推进。

- 开发规范（工具链、注册流程、移动端要求）见 [AGENTS.md](AGENTS.md)，**本文件不重复，只补充每个工具的差异化设计**。
- 每完成一项，把对应 checklist 勾上；一个批次全部完成再进入下一批。
- 成本标记为相对量级：`S` = 半天内、`M` = 1~2 天、`L` = 3 天以上或含不确定性。

---

## 一、通用开发流程（每个工具都走一遍）

新增工具时按 [AGENTS.md](AGENTS.md) 的标准流程执行，此处给出可直接复制的 checklist：

- [ ] 1. 纯逻辑 → `src/lib/<name>.ts`：纯函数 + 显式类型导出 + 中文注释说明算法与边界，不引入 React
- [ ] 2. UI → `src/app/tool/<id>/page.tsx`：首行 `"use client"`，默认导出即工具组件
- [ ] 3. 注册目录 → [src/data/tools.ts](src/data/tools.ts)：在目标分类 `list` 追加 `{ title, description, icon, href, bgColor, iconColor }`，并在文件顶部补 `lucide-react` 图标 import
- [ ] 4. 渲染模式 → [src/data/tool-registry.ts](src/data/tool-registry.ts)：
      - 轻/中量、无全局监听 → 在 `COMPONENT_LOADERS` 加一行懒加载器
      - 重量级 / Worker / WASM / 全局监听 → **不登记**，自动回退 iframe 隔离
      - 需要大窗口 → 在 `SIZE_HINTS` 加尺寸
- [ ] 5. 移动端自测：360~414px 窄视口无横向溢出，根容器 `h-full min-h-0 overflow-y-auto`
- [ ] 6. `pnpm lint` 通过；`description` 显式包含「纯浏览器本地处理不上传」类表述

### 可直接复用的现有基建

| 能力 | 复用位置 |
| --- | --- |
| FFmpeg 运行时（加载/进度/取消） | `FFmpegVideoRuntime` @ [src/lib/ffmpeg-video-runtime.ts](src/lib/ffmpeg-video-runtime.ts)、[ffmpeg-audio-runtime.ts](src/lib/ffmpeg-audio-runtime.ts) |
| FFmpeg 参数与输出命名 | `buildVideoTranscodeArgs` / `createVideoOutputName` @ [src/lib/media-video.ts](src/lib/media-video.ts) |
| FFmpeg core 资源落盘 | [scripts/copy-ffmpeg-assets.mjs](scripts/copy-ffmpeg-assets.mjs) → `public/noprecache/ffmpeg/0.12.10/` |
| PDF 渲染 / pdfjs 加载 | `renderPdfToImages` @ [src/lib/pdf-image.ts](src/lib/pdf-image.ts) |
| PDF 写入 | `pdf-lib`，见 [src/lib/pdf-merge.ts](src/lib/pdf-merge.ts) |
| GIF 编码 | [src/lib/gif-assembler.ts](src/lib/gif-assembler.ts)（`gif.js`） |
| OCR 管道 | [src/lib/local-ocr.ts](src/lib/local-ocr.ts)（`tesseract.js`） |
| ZIP 打包下载 | `jszip` + `file-saver`，见 [src/lib/zip-tool.ts](src/lib/zip-tool.ts) |
| Excel 读写 | `xlsx`，见 [src/lib/table-cleaner.ts](src/lib/table-cleaner.ts) |
| 图片矢量化 | `vtracer`（WASM），见 [PngToSvgConverterTab.tsx](src/components/tool/svg-png-converter/PngToSvgConverterTab.tsx) |
| 本地持久化 | `dexie`，见 [src/lib/db.ts](src/lib/db.ts) |

---

## 二、第一批 P0 · 基建已就绪，边际成本最低 ✅ 已完成

这批 4 个工具**不需要任何新依赖**，全部复用已有 WASM 运行时和解析器，是投入产出比最高的一批。

> **落地补充**：两个视频工具共用新增的通用运行时 [ffmpeg-task-runtime.ts](src/lib/ffmpeg-task-runtime.ts)（支持多趟命令、可写工作目录、进度按趟加权），
> 而不是各抄一份 FFmpeg 加载逻辑；[pdf-image.ts](src/lib/pdf-image.ts) 的 `renderPdfToImages` 新增可选 `pageNumbers`，
> 让 PDF 提取的 OCR 分支只渲染扫描页。

### 1.1 视频裁剪 / 截取 `video-trim`

| 项 | 内容 |
| --- | --- |
| 分类 | 音视频处理 | 
| 成本 | S |
| 新依赖 | 无（`@ffmpeg/ffmpeg` 已装） |
| 渲染模式 | iframe（不登记 `COMPONENT_LOADERS`），`SIZE_HINTS` 建议 `980×720` |
| 图标 | `Scissors`（已 import）或 `Crop` |

- [x] `src/lib/video-trim.ts`：构造裁剪参数，导出 `buildTrimArgs({ start, end, mode })`
- [x] `src/app/tool/video-trim/page.tsx`：`<video>` 预览 + 双滑块选区 + 起止时间手填
- [x] 注册 `tools.ts` / `SIZE_HINTS`
- [x] 移动端自测

**实现要点**
- 两种模式：**无损切片**（`-ss <start> -to <end> -c copy`，秒级、不重编码）与**精确裁剪**（重编码，帧级精确）。默认无损，勾选「精确到帧」才重编码。
- `-ss` 放在 `-i` **之前**用于快速 seek；精确模式放在 `-i` 之后。
- 进度、取消、内存释放直接复用 `FFmpegVideoRuntime`，不要另起一套加载逻辑。

**边界与风险**
- 无损模式只能切到最近的关键帧，起点可能前移。UI 必须提示这一点，否则会被当成 bug。
- 音视频轨时长不一致的源文件，`-c copy` 后可能音画不同步；提供「重编码修复」入口。

**验收标准**：一个 100MB+ MP4 能在无损模式下秒级导出片段；导出文件可在系统播放器正常播放且时长正确。

---

### 1.2 视频转 GIF `video-to-gif`

| 项 | 内容 |
| --- | --- |
| 分类 | 音视频处理 |
| 成本 | S~M |
| 新依赖 | 无（`@ffmpeg/ffmpeg` + `gif.js` 已装） |
| 渲染模式 | iframe，`SIZE_HINTS` 建议 `980×720` |
| 图标 | `Film` / `FileImage`（已 import） |

- [x] `src/lib/video-to-gif.ts`：抽帧 + 调色板参数构造
- [x] `src/app/tool/video-to-gif/page.tsx`：时间选区、帧率、宽度、循环次数、体积预估
- [x] 注册 + 移动端自测

**实现要点**
- 优先走 FFmpeg 的两趟 `palettegen` / `paletteuse` 方案，质量明显优于逐帧 canvas 编码：
  第一趟生成调色板，第二趟套用并 `-loop 0`。
- 备选路径：抽帧成 PNG 后交给现成的 [gif-assembler.ts](src/lib/gif-assembler.ts)。二者取其一，**不要两套并存**。
- 参数默认值要保守（如 480px 宽、10fps），GIF 体积对帧率和分辨率极度敏感。

**边界与风险**
- 长视频 × 高帧率会瞬间吃满内存。**必须**在开始前按「时长 × 帧率 × 分辨率」估算帧数并在超阈值时拦截 + 提示。
- 输出体积要在导出后明确展示，方便用户回退调参。

**验收标准**：10 秒 1080p 片段能导出 480px/10fps 的 GIF，色彩无明显撕裂，体积在合理范围。

---

### 1.3 字幕工具 `subtitle-tool`

| 项 | 内容 |
| --- | --- |
| 分类 | 文本与文档（或音视频处理） |
| 成本 | S |
| 新依赖 | 无（纯文本处理） |
| 渲染模式 | **component**（登记 `COMPONENT_LOADERS`），`SIZE_HINTS` 建议 `980×700` |
| 图标 | `Captions` / `Subtitles`（需新增 import） |

- [x] `src/lib/subtitle.ts`：`parseSrt` / `parseVtt` / `parseAss`（只读时间轴与文本）+ `serializeSrt` / `serializeVtt` + `shiftTimeline` + `scaleTimeline` + `mergeBilingual`
- [x] `src/app/tool/subtitle-tool/page.tsx`：左侧原文表格、右侧操作面板、导出按钮
- [x] 注册 + 移动端自测（表格放 `overflow-x-auto`）

**功能清单**
- 格式互转：SRT ↔ VTT（ASS 只做导入，导出降级为 SRT）
- 时间轴整体偏移（±毫秒）、按倍率缩放（修 23.976/25fps 帧率不匹配）
- 双语合并：两份字幕按时间轴就近配对，输出上下两行
- 批量清洗：去除 HTML 标签、合并过短行、去重空行——可直接复用 [text-cleaner.ts](src/lib/text-cleaner.ts) 的思路

**边界与风险**
- 编码检测：SRT 常见 GBK / 带 BOM 的 UTF-8。用 `TextDecoder` 先试 `utf-8`，失败或出现大量替换字符时回退 `gbk`，并在 UI 显示识别到的编码、允许手动切换。
- 时间戳格式差异：SRT 用 `,` 分隔毫秒，VTT 用 `.`；VTT 有 `WEBVTT` 头和可选 cue 标识。
- 偏移后不允许出现负时间，钳制到 0 并提示受影响的行数。

**验收标准**：导入一份含中文的 GBK SRT 不乱码；整体 +2s 偏移后导出的 VTT 能被 `<video>` 的 `<track>` 正常加载。

---

### 1.4 PDF 内容提取 `pdf-extract`

**这是本批次最重要的一项**——现有 5 个 PDF 工具（合并/拆分/整理/转图/水印）全是页面级操作，没有一个能把内容取出来。

| 项 | 内容 |
| --- | --- |
| 分类 | 文本与文档 |
| 成本 | M |
| 新依赖 | 无（`pdfjs-dist` + `tesseract.js` 已装） |
| 渲染模式 | iframe（会拉起 pdfjs worker，扫描版还会拉 OCR worker），`SIZE_HINTS` 建议 `980×720` |
| 图标 | `FileText` / `ScanText`（已 import） |

- [x] `src/lib/pdf-extract.ts`：`extractTextByPage(bytes)` → 每页文本 + 位置信息；`detectScanned(page)`；`toMarkdown(pages, opts)`；`extractTables(page)`
- [x] `src/app/tool/pdf-extract/page.tsx`：上传 → 页范围选择 → 提取模式（纯文本 / Markdown / 表格）→ 预览 → 导出 txt/md/csv/xlsx
- [x] 扫描版分支：检测到无文字层时提示「转 OCR 识别」，复用 [local-ocr.ts](src/lib/local-ocr.ts) + [pdf-image.ts](src/lib/pdf-image.ts) 的 `renderPdfToImages`
- [x] 注册 + 移动端自测

**实现要点**
- 用 pdfjs 的 `page.getTextContent()` 拿到 text items，**关键在重排**：按 `transform` 的 y 坐标聚成行、按 x 坐标排序，行间距超过字号阈值时判为段落分隔，否则视为软换行需要合并（中文尤其重要，否则每行都断开）。
- Markdown 模式：按字号相对正文的比例推断标题层级（`h1`~`h3`），保留列表符号，剔除页眉页脚（在多页中相同 y 位置反复出现的短文本）。
- 表格模式：先用文字块的 x 坐标聚类推断列边界，同一行内按列分桶。**不追求完美**，导出为 CSV 后交给已有的 [table-cleaner](src/app/tool/table-cleaner/) 继续清洗——形成工具链，而不是在这里做一个大而全的表格识别。
- 扫描版检测：某页 text items 数量为 0 或极少但页面有大图 → 判为扫描页。

**边界与风险**
- 加密 PDF：`getDocument` 会抛错，需捕获并提示「文档已加密」。
- 大文件逐页处理，处理完一页释放一页，避免把全文 text content 一次性堆在内存里。
- 表格识别对合并单元格、跨页表格无能为力，UI 要如实说明是「尽力而为」。

**验收标准**：一份中文技术 PDF 提取后段落不逐行断裂、标题层级基本正确；一份扫描版 PDF 能走通 OCR 分支拿到文字。

---

## 三、第二批 P1 · 少量新依赖，填补开发/图片空缺 ✅ 已完成

> **落地补充**：新依赖只装了 `yaml` `smol-toml` `sql-formatter` 三个。
> 双栏编辑器统一用 `Textarea`（仓库目前没有 CodeMirror 封装组件，只在 text-compare 里用了 `@codemirror/merge`），
> 错误定位以「第 N 行 第 M 列 + 原始报错」的文字提示呈现；若后续沉淀出编辑器组件，可平滑替换。

### 2.1 数据格式转换 `data-format-converter`（YAML / TOML / JSON / .env）

| 项 | 内容 |
| --- | --- |
| 分类 | 开发工具 |
| 成本 | S |
| 新依赖 | `pnpm add -w yaml smol-toml` |
| 渲染模式 | component，`SIZE_HINTS` 建议 `1020×700` |
| 图标 | `FileCode2`（已 import） |

- [x] `src/lib/data-format.ts`：统一中间表示（JS 值）+ 四向 parse/stringify + 错误定位（行号）
- [x] UI：左右双栏编辑器（复用 CodeMirror，`@codemirror/lang-json` 等已装）+ 源/目标格式下拉 + 实时转换
- [x] 注册 + 移动端自测（小屏改为上下双栏）

**要点**：`yaml` 库要打开 `keepSourceTokens` 之外的严格模式以便报错带行号；YAML 的锚点/多文档、TOML 的日期类型在转 JSON 时会有损，需在 UI 明确提示。`.env` 只做单向 → JSON。

---

### 2.2 SQL 格式化 `sql-formatter`

| 项 | 内容 |
| --- | --- |
| 分类 | 开发工具 |
| 成本 | S |
| 新依赖 | `pnpm add -w sql-formatter` |
| 渲染模式 | component |
| 图标 | `Database`（需新增 import） |

- [x] `src/lib/sql-format.ts`：包一层，暴露方言（MySQL / PostgreSQL / SQLite / T-SQL）、缩进、关键字大小写
- [x] UI：输入/输出双栏 + 方言选择 + 「压缩成单行」开关
- [x] 注册 + 移动端自测

**要点**：附带「参数占位符填充」（把 `?` / `$1` 按顺序替换成给定值）——这是日常看日志 SQL 的高频需求，实现成本几乎为零。

---

### 2.3 XML 工具 `xml-tool`

| 项 | 内容 |
| --- | --- |
| 分类 | 开发工具 |
| 成本 | S |
| 新依赖 | 无（用浏览器原生 `DOMParser` / `XMLSerializer`）；若需 XML→JSON 的属性/文本混排规则可加 `fast-xml-parser` |
| 渲染模式 | component |
| 图标 | `FileCode2` / `Braces`（已 import） |

- [x] `src/lib/xml-tool.ts`：格式化、压缩、XML ↔ JSON（属性用 `@` 前缀、文本用 `#text` 约定）
- [x] UI：三个 Tab（格式化 / 转 JSON / JSON 转 XML）
- [x] 注册 + 移动端自测

**要点**：`DOMParser` 解析失败时返回 `parsererror` 文档而非抛错，需显式检测并把错误信息提取出来展示。

---

### 2.4 图片打码 / 马赛克 `image-mosaic`

**与「数据不出本机」定位契合度最高的一个工具**——用户最不愿上传的图片，恰恰就是需要打码的那些。

| 项 | 内容 |
| --- | --- |
| 分类 | 图片处理 |
| 成本 | M |
| 新依赖 | 无（Canvas） |
| 渲染模式 | component（纯 canvas，无全局监听），`SIZE_HINTS` 建议 `1000×720` |
| 图标 | `EyeOff` / `Grid3x3`（后者已 import） |

- [x] `src/lib/image-mosaic.ts`：`applyMosaic(imageData, regions, { type, blockSize })`，支持 `mosaic` / `blur` / `solid` 三种遮盖
- [x] `src/app/tool/image-mosaic/page.tsx`：canvas + 矩形框选 + 自由画笔 + 撤销/重做 + 导出 PNG/JPEG
- [x] 注册 + 移动端自测（触摸事件需用 Pointer Events 统一处理）

**实现要点**
- 遮盖必须作用在**像素数据**上后重新导出，不能只叠加一层图形——否则导出的图能被还原，是安全问题。
- 导出时**剥离 EXIF**（重绘到新 canvas 天然做到），并在 UI 说明这一点。
- 撤销栈存操作记录（区域列表）而非整幅 ImageData，避免大图内存爆炸。
- 用 Pointer Events（`pointerdown/move/up`）而不是 mouse 事件，移动端才能用。

**边界与风险**：不做人脸自动检测（那属于 P3 的 AI 范畴），本版本纯手动框选。

**验收标准**：导出的图片用任何工具都无法恢复被遮盖区域；手机上能用手指框选。

---

### 2.5 图片转 Data URL `image-data-url`

| 项 | 内容 |
| --- | --- |
| 分类 | 图片处理（或开发工具） |
| 成本 | S |
| 新依赖 | 无 |
| 渲染模式 | component |
| 图标 | `Link2`（已 import） |

- [x] `src/lib/data-url.ts`：文件 ↔ Data URL；生成 CSS `background-image` / HTML `<img>` / Markdown 片段；反向解析 Data URL 为文件
- [x] UI：拖入图片 → 展示 Base64 + 三种代码片段 + 体积对比（原始 vs Base64，约 +33%）
- [x] 注册 + 移动端自测

**要点**：SVG 额外提供 `url("data:image/svg+xml,...")` 的 URL 编码形式（比 Base64 更小）；超过阈值（如 100KB）时提示不适合内联。

---

### 2.6 Mock 测试数据生成器 `mock-data-generator`

| 项 | 内容 |
| --- | --- |
| 分类 | 开发工具 |
| 成本 | M |
| 新依赖 | 无（自带中文数据集，不引 faker——体积大且中文质量一般） |
| 渲染模式 | component，`SIZE_HINTS` 建议 `1040×720` |
| 图标 | `Table` / `Database`（前者已 import） |

- [x] `src/lib/mock-data.ts`：字段类型生成器注册表 + 批量生成 + 导出序列化
- [x] `src/lib/mock-data-dict.ts`：中文姓氏/名字、省市区、公司后缀、常见域名等静态词表
- [x] UI：字段构建器（字段名 + 类型 + 参数）+ 行数 + 预览表格 + 导出 JSON / CSV / Excel / SQL INSERT
- [x] 注册 + 移动端自测

**字段类型**：姓名、手机号（真实号段前缀）、身份证（**带正确校验位**，地区码取自内置词表）、邮箱、公司、地址、日期区间、整数/小数区间、枚举、UUID（复用 [id-generator.ts](src/lib/id-generator.ts)）、布尔、自增 ID。

**要点**
- 身份证校验位用 ISO 7064 MOD 11-2 计算，这是与国外同类工具的核心差异点。
- 导出 SQL 时字符串要转义单引号；导出 Excel 复用 `xlsx`。
- 页面上明确标注「生成的均为随机虚构数据，不对应真实个人」。

---

## 四、第三批 P2 · 本地化与差异化 ✅ 已完成

> **落地补充**（与原方案的差异，都是实现中发现的必要调整）：
>
> 1. 新依赖只装了 `jsbarcode` `mammoth` `heic-to` 三个，与方案一致。
> 2. **`tsconfig.json` 的 `target` 从 ES2017 提到 ES2020**——程序员计算器全程用 `BigInt`，
>    而 BigInt 字面量（`1n`）在 ES2017 目标下过不了类型检查。只影响 `tsc` 校验，
>    Next 的 SWC 按 browserslist 决定实际降级目标，产物不受影响。
> 3. **heic-to 不进 webpack 包**：它把 libheif 的 WASM 内联进了一个 2.9MB 的 JS，
>    `import()` 会生成同等大小的 chunk 并被 next-pwa 写进预缓存清单。改为
>    [scripts/copy-heic-assets.mjs](scripts/copy-heic-assets.mjs) 落盘到
>    `public/noprecache/heic-to/1.5.2/`，运行时用 `<script>` 按需加载 IIFE 构建，与 ffmpeg core 同一套路。
>    配套改动：`package.json` 新增 `assets` 脚本统一跑两个复制脚本；`next.config.js` 的强缓存头
>    从 `/noprecache/ffmpeg/:path*` 放宽到 `/noprecache/:path*`；`.gitignore` 忽略新落盘目录。
> 4. **HEIC 没有复用 `browser-image-transformer`**：那个模块入口是 `File` 且内部用 `<img>` 解码，
>    而浏览器不认 HEIC，复用就得先编码成 PNG 再喂回去（1200 万像素照片会多出几十 MB 中间产物）。
>    改成 `ImageBitmap → canvas → toBlob`，一次解码一次编码。
> 5. **EXIF「保留」是自己写的**：`exifr` 只能读不能写，canvas 重绘必然丢元数据。
>    因此在 `heic.ts` 里实现了一个最小 Exif APP1 写入器（大端 TIFF + IFD0 + Exif IFD + 可选 GPS IFD），
>    已用 exifr 做过往返校验（拍摄时间 / 机型 / 镜头 / 曝光参数 / GPS 都能读回）。
> 6. docx→Markdown 的 HTML→MD 转换**自己写**，没有引 `turndown`：需要控制中文文本的转义力度
>    （turndown 会把中文里出现的 `_` `*` 全部转义，读起来很脏）。
> 7. 公众号排版的样式内联必须**显式归零 background / padding**：宿主页面的全局样式
>    （本仓库 `globals.css` 就有一条 `pre { background: black }`）会盖掉没写进 `style` 属性的属性，
>    否则浅色主题的预览会出现深色代码块。

### 3.1 HEIC 转换 `heic-converter`

| 项 | 成本 `M` · 新依赖 `heic-to`（libheif WASM） · 分类 图片处理 · 渲染 iframe |
| --- |

- [x] 选型验证：`heic-to` 1.5.2（libheif 1.22.2），IIFE 构建暴露全局 `HeicTo`，支持 `type: "bitmap"` 直出 ImageBitmap
- [x] `src/lib/heic.ts`：解码 → ImageBitmap → canvas 输出 JPEG/PNG/WebP，含最长边限制与 JPEG 白底铺垫
- [x] 批量 + ZIP 打包（复用 `jszip`，同名文件自动加序号）+ EXIF 保留选项（`exifr` 读 + 自写 APP1 段，GPS 默认不写）
- [x] 注册 + 移动端自测

**风险**：WASM 体积可能上百 KB 到 MB 级，必须动态 import 且放 `public/noprecache/` 避免进 PWA 预缓存（参考 ffmpeg 的处理方式）。部分 HEIC 变体（HEIF 序列、10bit）可能解不出来，需要 try/catch 后逐个报错而不是整批失败。

**落地做法**：解码串行执行（并发只会更容易 OOM）；单张失败只标红该行并给出原因，不影响同批其他照片；`ImageBitmap` 在 `finally` 里 `close()`（4800 万像素照片解码后接近 200MB）。

---

### 3.2 Markdown → 微信公众号排版 `md-to-wechat`

| 项 | 成本 `M` · 新依赖 无（`react-markdown` / `remark-gfm` / `highlight.js` 已装） · 分类 文本与文档 · 渲染 component |
| --- |

- [x] `src/lib/wechat-style.ts`：把 Markdown 渲染结果的所有样式**内联到 `style` 属性**（公众号编辑器会剥离 `<style>` 和 class）
- [x] 3 套内置主题（默认微信绿 / 极简黑白灰 / 深色代码块）+ 可调正文字号
- [x] 「复制为富文本」按钮：`ClipboardItem` 同时写入 `text/html` 与 `text/plain`，不支持时回退到选区 + `execCommand`
- [x] 代码块处理：`highlight.js/lib/common` 着色后把 token 颜色逐个内联到 span 上
- [x] 注册 + 移动端自测

**要点**：可考虑扩展现有 [markdown-converter](src/app/tool/markdown-converter/)，但公众号的样式内联逻辑较重，**建议独立成新工具**，避免把原工具复杂化。图片无法内联（公众号需另行上传），要明确提示。

**落地做法**：任务列表的 `<input type=checkbox>` 会被公众号丢掉，替换成 ☑ / ☐ 字符；外链会被剥掉可点击性，故可选在链接后补一段 URL 文本；`<pre>` 外再套一层 `<section>` 承载背景与横向滚动（公众号里只有 section 上的 `overflow-x` 生效）；检测到图片时按数量给出「需在编辑器里逐张重新上传」的提示。

---

### 3.3 docx → Markdown / HTML `docx-to-markdown`

| 项 | 成本 `S~M` · 新依赖 `mammoth` · 分类 文本与文档 · 渲染 iframe（大文档） |
| --- |

- [x] `src/lib/docx-convert.ts`：mammoth 转 HTML → 自写精简转换器转 Markdown（标题 / 列表含嵌套 / GFM 表格 / 引用 / 代码块 / 行内样式）
- [x] 图片处理：三选一——抽成 ZIP 附件（`images/`）、转 Data URL 内联、或直接丢弃
- [x] 注册 + 移动端自测

**要点**：和已有的 [docx-compressor](src/app/tool/docx-compressor/)（只压缩不转换）互补，两者都读 docx。mammoth 忽略样式只保留语义结构，复杂排版会丢失，UI 需说明。

**落地做法**：补了中文 Word / WPS 的样式名映射（`标题 1`~`标题 6`、`副标题`、`引用`），否则中文环境创建的文档标题会全部退化成普通段落；老版 `.doc` 与加密文档会在 zip 解包阶段失败，已把报错翻译成「请先用 Word 另存为 .docx」；mammoth 的告警原样透出，便于判断丢了什么。

---

### 3.4 条形码生成 `barcode-generator`

| 项 | 成本 `S` · 新依赖 `jsbarcode` · 分类 图片处理 · 渲染 component |
| --- |

- [x] `src/lib/barcode.ts`：Code128 / Code39 / EAN-13 / EAN-8 / UPC-A / ITF / ITF-14，含 GS1 mod-10 校验位计算与输入合法性校验
- [x] UI：文本输入 + 码制选择 + 条宽/高度/边距/字号/配色 + 批量（CSV 导入 → ZIP 下载，照抄 [qr-code](src/app/tool/qr-code/) 的批量流程）
- [x] 注册 + 移动端自测

**要点**：QR（二维码）已有，这里补的是一维码。EAN-13 必须校验 13 位数字且自动算校验位，输入非法要即时报错而不是生成一个扫不出来的码。

**落地做法**：数字类码制会先去掉空格与连字符（用户常从单据上照抄带分隔符的号码）；只给数据位则自动补校验位并提示，给了校验位则核对、不一致直接拒绝生成；预览用 SVG（可无损缩放），导出提供 2x / 4x PNG 与矢量 SVG；批量时逐行校验，不合规的行单独列出而不是整批失败。**注意** JsBarcode 写的 `width`/`height` 属性带 `px` 单位，转 `viewBox` 前必须剥掉单位，否则 SVG 无法自适应缩放。

---

### 3.5 个税 / 年终奖计算器 `income-tax-calculator`

| 项 | 成本 `M` · 新依赖 无 · 分类 实用工具 · 渲染 component |
| --- |

- [x] `src/lib/income-tax.ts`：综合所得累计预扣预缴（逐月）、年终奖单独计税 vs 并入综合所得对比、专项附加扣除、社保公积金基数
- [x] UI：月薪 + 各项扣除 → 12 个月逐月明细表 + 全年汇总；年终奖对比给出「哪种更省」结论
- [x] 注册 + 移动端自测（表格 `overflow-x-auto`）

**要点**：延续 [mortgage-calculator](src/app/tool/mortgage-calculator/) 的中国本地化路线，逻辑放 `src/lib/` 纯函数便于验算。**税率表和起征点作为常量集中定义并注明适用年度**，政策变动时只改一处。页面标注「结果仅供参考，以税务机关计算为准」。

**落地做法**：额外做了**年终奖雷区提示**——单独计税查表用 `bonus/12` 但计税用全额，导致每档临界点之上有一段「多发反而到手更少」的区间（如 36000~38566 元），落在区间内会提示建议数额。社保基数按上下限封顶，否则高薪场景会算出明显偏高的扣除额。逐月与雷区结果已用 node 脚本对照税率表验算过。

---

### 3.6 程序员计算器 `radix-calculator`

| 项 | 成本 `S` · 新依赖 无 · 分类 开发工具 · 渲染 component |
| --- |

- [x] `src/lib/radix.ts`：2/8/10/16 进制互转（`BigInt`）、位运算（AND/OR/XOR/NOT/SHL/SHR/SAR）、有符号/无符号、8/16/32/64 位宽、补码显示
- [x] UI：四进制同步输入框 + 位图可视化（逐位点击翻转）+ 位运算面板 + 运算历史
- [x] 注册 + 移动端自测

**要点**：现有 [calculator](src/app/tool/calculator/)（科学计算）和 [unit-converter](src/app/tool/unit-converter/) 都覆盖不到这个场景。全程用 `BigInt` 避免 32 位以上精度丢失；溢出时按选定位宽截断并高亮提示。

**落地做法**：内部状态只存**原始位模式**，有符号只是同一份位的另一种读法，切换有符号不改变位；输入容忍 `0x`/`0o`/`0b` 前缀与空格下划线分组；移位量按位宽取模（对齐 x86/JS 语义）；`SAR` 用有符号值移位以补符号位。

---

### 3.7 本地录屏 / 录音 `screen-recorder`

| 项 | 成本 `M` · 新依赖 无（`getDisplayMedia` + `MediaRecorder`） · 分类 音视频处理 · 渲染 iframe（需独立 window 与媒体流） |
| --- |

- [x] `src/lib/recorder.ts`：流获取、编码器能力探测（`MediaRecorder.isTypeSupported` 链式回退）、分片收集、多路音频混流
- [x] UI：录屏 / 录窗口 / 录标签页 + 麦克风/系统音混音开关 + 帧率与码率 + 计时 + 暂停/继续 + 预览 + 下载
- [x] 与 [video-transcoder](src/app/tool/video-transcoder/) 联动：录出的 WebM 可一键下载并跳转转 MP4
- [x] 注册 + 移动端自测（移动端不支持 `getDisplayMedia`，自动降级为「仅录音」并明确提示）

**风险**：`getDisplayMedia` 需要 HTTPS 或 localhost；不同浏览器支持的 mimeType 不同（Chrome 偏好 `video/webm;codecs=vp9`），必须做能力探测链式回退。长时间录制的数据要分片存起来，不要全堆在内存。

**落地做法**：两路以上音频先用 `AudioContext` 的 `MediaStreamDestination` 混成一路（MediaRecorder 只录第一条音轨）；监听视频轨的 `ended` 事件，用户点浏览器原生「停止共享」时自动收尾保存；`recorder.start(1000)` 每秒切片，累计超 800MB 时提示分段保存（浏览器无法真正落盘，这一点在 UI 里如实说明）；组件卸载时 `dispose()` 释放采集，否则地址栏的「正在共享」会一直挂着。

---

## 五、第四批 P3 · 高成本高价值

### 4.1 图片去背景（本地 AI）`image-bg-removal`

**整个工具箱里最「值钱」的功能**，也是最能体现「本地不上传」价值的功能——同类产品几乎都要上传服务器。

| 项 | 成本 `L` · 新依赖 `onnxruntime-web` + 模型文件 · 分类 图片处理 · 渲染 iframe |
| --- |

- [x] 选型验证（onnxruntime-web + WASM 单线程实测）：

  | 模型 | 许可 | 体积 | 输入 | 单张耗时 | 结论 |
  | --- | --- | --- | --- | --- | --- |
  | RMBG-1.4 int8 | 非商用 | 42MB | 1024² | ~8s | **采用**：毛发、镂空最干净 |
  | MODNet int8 | Apache-2.0 | 6MB | 512² | ~1.2s | **采用**：人像档，发丝边缘最好 |
  | U²-Netp | Apache-2.0 | 4.4MB | 320² | ~1.5s | 备选：轮廓正确但偏糊 |
  | BiRefNet_lite fp16 | MIT | 109MB | 1024² | 跑不起来 | 放弃：fp16 缺 CPU kernel，WebGPU-only |

- [x] 模型托管：`public/noprecache/models/`（构建前由 `scripts/fetch-bg-models.mjs` 从 HF 拉取，不进 git），
      运行时下载 + 进度条 + 缓存到 Cache Storage，并提供「清理已缓存模型」入口
- [x] `src/lib/bg-removal.ts`：预处理（resize/normalize）→ 推理 → alpha mask → 后处理（羽化 / 收缩扩张）→ 合成透明 PNG；
      推理在 `public/bg-removal-worker.mjs`（模块 Worker）里跑，主线程不冻结
- [x] UI：前后对比滑块 + 背景替换（透明/纯色/自定义图）+ PNG / WebP 导出（默认 PNG）
- [x] 注册 + 移动端自测（360px 无横向溢出，端到端跑通粘贴 → 推理 → 导出）
- [ ] 批量处理（当前只支持单张，按需再加）

**踩过的坑**
- `ort.webgpu.bundle.min.mjs` **仍会**按 `wasmPaths` 去取 `ort-wasm-simd-threaded.jsep.mjs`，
  少复制这个文件时 ORT 既不报错也不 reject，界面会永远卡在「初始化」——引擎里因此加了初始化 / 推理超时。
- Next 的 webpack 没开 `outputModule`，`new Worker(new URL(...), { type: "module" })` 会被编译成经典 Worker，
  动态 `import()` 加载 ORT 不可靠；改为 `public/` 下手写 ESM Worker。
- 站点未开 COOP/COEP（开了会影响工作台 iframe 与外链嵌入），WASM 只能单线程，这是回退路径慢的根因。

**未完成的验证**：真实 GPU 上的 WebGPU 耗时。代码路径已在软件光栅（SwiftShader）下验证可跑通并产出等价 mask，
但没有真机 GPU 数据；等有条件时在带独显/核显的浏览器里测一次并把 `BG_MODELS.wasmHint` 旁边补上 WebGPU 的预期耗时。

---

### 4.1.1 图片去水印（本地 AI inpainting）`image-watermark-remover`

去背景的同族工具：涂抹 → AI 修复填充（inpainting），复用同一套 ORT 基础设施与 `noprecache` 模型托管。

| 项 | 成本 `L` · 无新依赖（复用 `onnxruntime-web`）· 分类 图片处理 · 渲染 iframe |
| --- |

- [x] 选型：**MI-GAN pipeline v2**（MIT，28MB，`andraniksargsyan/migan`，论文一作导出）。
      对比项：LaMa 效果更强但 fp32 约 200MB 且含 FFT 算子（浏览器兼容未知）；OpenCV.js Telea 只 8MB 但纹理区域糊成一团，配不上「智能」。
      pipeline v2 把 crop-around-mask、512² 缩放、归一化、贴回混合全部编进 ONNX 图内——JS 只喂
      `image [1,3,H,W]` + `mask [1,1,H,W]` 两个 **uint8** 张量（无归一化、动态宽高），拿回原尺寸修复图。
- [x] 四件套照抄 bg-removal：`src/lib/inpaint{,-engine,-runtime}.ts` + `public/inpaint-worker.mjs`；
      模型缓存独立桶 `inpaint-models-v1`（与抠图互不影响「清理缓存」）；ORT 常量从 `bg-removal.ts` 导入不复制。
- [x] 涂抹交互照抄 image-mosaic 的 Pointer 骨架（capture / 坐标换算 / touch-none），笔迹命令栈撤销；
      新写的部分：持久半透明蒙层（两层 canvas 叠放）+ 跨修复的 PNG Blob 快照栈（桌面 10 层 / 移动 4 层，附带笔迹供回退后重试）。
- [x] 注册 + 移动端自测（360px 无横向溢出，触屏涂抹可用）

**踩过的坑**
- MI-GAN 的 mask 语义与直觉相反：**255 = 保留、0 = 修复**。翻转只做在 `overlayToMaskTensor` 一处，UI 全程「涂了 = 要修」。
- React 提交 canvas 的 `width`/`height` 属性会清空画布：loadFile 里不能直接画，decode 后存 `pendingBitmapRef`，
  由 `useEffect([source])` 在属性提交后再 `drawImage`。
- 蒙层笔迹必须画**不透明色**、半透明靠 canvas 元素的 `opacity`：rgba 笔色在线段接头 / 自交处会 alpha 叠加出深斑，
  且阈值二值化会被搅浑。
- 推理中换图（粘贴 / 拖入）必须用 `workingRef` 同步闸拦住，否则修复结果会 `putImageData` 到已换掉的画布上
  （bg-removal 的 paste 监听至今没有这道闸，属于同类隐患）。

**未完成的验证**：真实 GPU 上的 WebGPU 对 pipeline 内动态形状算子（Resize/Slice/ScatterND）的覆盖与耗时；
建会话失败会自动回退 WASM，功能不受影响。若实测 WebGPU 无加速，把默认后端改成 WASM 即可。

---

### 4.2 中文字体子集化 `font-subset`

| 项 | 成本 `L` · 新依赖 `opentype.js` 或 `harfbuzzjs` · 分类 设计与颜色 · 渲染 iframe |
| --- |

- [ ] 选型验证：确认能正确处理中文 CJK 字体的 glyph 提取与 `cmap` 重建
- [ ] `src/lib/font-subset.ts`：按输入文本收集字符集 → 提取 glyph → 重建字体表 → 输出 woff2
- [ ] UI：上传字体 + 粘贴需要保留的文字（或选常用字集）+ 前后体积对比 + 预览渲染 + 导出 + 生成 `@font-face` 片段
- [ ] 注册 + 移动端自测

**风险**：中文字体子集化涉及 `glyf`/`loca`/`cmap`/`hmtx` 多表重建，可变字体和 OpenType 特性（如连字）容易破坏。woff2 压缩可能还需额外 WASM。**先验证可行性再排期**，如果 `opentype.js` 处理 CJK 有问题，考虑 harfbuzz WASM 路线。

---

### 4.3 音频播放 / 剪切 `audio-cutter` ✅ 已完成

| 项 | 成本 `M` · 新依赖 **无** · 分类 音视频处理 · 渲染 iframe（`SIZE_HINTS` 1040×760） |
| --- |

播放各种音频格式（含浏览器放不出来的 WMA / APE / AC3，本地转预览），在波形上拖选或按静音自动分段，支持变速不变调 / 变调不变速 / 整体变速，导出 MP3 / WAV / FLAC 等；多段自动打 ZIP，也可合并为一个文件。

**完整方案见 [docs/audio-cutter-plan.md](docs/audio-cutter-plan.md)，UI 设计稿见 [design/audio-cutter-preview.html](design/audio-cutter-preview.html)。**

- [x] `src/lib/ffmpeg-task-runtime.ts` 扩展：多输出（`outputs[]` / `files[]`）+ `analyze()`（跑 `-f null` 取日志）+ 可配置日志上限，向后兼容现有视频工具
- [x] `src/lib/timecode.ts`：从 `video-trim.ts` 抽出时间码函数，原文件改 re-export（调用方零改动）
- [x] `src/lib/audio-peaks.ts`：低采样率 s16le PCM → 每桶 max/rms 双包络，另含安静素材的显示增益
- [x] `src/lib/audio-cutter.ts`：区间模型、均分、静音日志解析、变速变调滤镜链（`buildAtempoChain`）、FFmpeg 参数构造、命名与体积估算
- [x] `src/components/tool/audio-cutter/WaveformCanvas.tsx`（三层 canvas + 指针状态机）+ `src/app/tool/audio-cutter/page.tsx`
- [x] 注册 + 移动端自测（360px 波形降到 112px、分段列表改卡片、无横向溢出）

**实现要点**
- **播放原生优先、转码兜底，导出永远从原文件切**：`canPlayType()` 不可信，用实际加载 `loadedmetadata` / `error` 判定；不可播时生成 128k MP3 预览，但导出一律回原文件，避免二次有损。
- **波形不用 `decodeAudioData`**（WMA/APE/AC3 解不了，且 30 分钟立体声 `AudioBuffer` 就 635 MB），改走 FFmpeg 单声道低采样率 s16le PCM，采样率按时长自适应（8k/4k/2k），并与预览转码合并成一条多输出命令。
- **变调只能用 `asetrate=SR*k, aresample=SR, atempo=1/k` 组合**（wasm core 没编 `librubberband`）；`atempo` 单次限 0.5~2.0，`buildAtempoChain()` 负责链式拆分。
- **滤镜链顺序固定** `atrim → asetpts → 变速变调 → afade`，淡出起点用变速后的时长，否则倍率一开就跑偏。
- **`-ss` / `-t` 必须都放在 `-i` 之前**：放在 `-i` 之后 `-t` 是输出时长上限，慢放（倍率 < 1）会把输出截断。
- **播放器倍速与导出参数是同一个值**：模式 1/3 用 `<audio>` 的 `playbackRate` + `preservesPitch` 零成本实时预览；模式 2 浏览器做不到，给「试听 10 秒」按钮。
- 合并导出走单趟 `filter_complex` 的 `atrim + concat`；段数超过 40 时回落到「分批拼成中间 WAV + 二次拼接」。

**风险**（已在实现中处理，处理结果见方案文档的验收 checklist）：长音频在 WASM 单线程下解码慢，波形与预览合并成一趟解码缓解；无损切割的帧粒度需在 UI 上讲清楚，条件不满足时自动灰掉。`ffmpeg-core.wasm` 未编入 `librubberband`，变调只能走 `asetrate + aresample + atempo` 组合，滤镜顺序与采样率恢复是易错点。

---

## 六、平台级改进（非工具，可穿插进行）

- [x] **清理空目录**：`src/app/tool/document-preview/` 已删除
- [ ] **全局命令面板**：`cmdk` 已装但只引入了原语 [src/components/ui/command.tsx](src/components/ui/command.tsx)，尚未接成面板。首页 [HomeTools.tsx](src/components/home/HomeTools.tsx) 和工作台 [ToolLauncher.tsx](src/components/workspace/ToolLauncher.tsx) 各有独立搜索，但缺少跨页面的 `Ctrl/Cmd+K` 快速跳转。63+ 工具规模下这个收益可能高于再加几个工具。
- [x] **最近使用**：已落地 [src/lib/recent-tools.ts](src/lib/recent-tools.ts)（localStorage + 同文档事件 + 跨文档 storage 事件 + 快照缓存）。
- [ ] **收藏**：仍未做。照 `recent-tools.ts` 的范式抄一份 `favorite-tools.ts` 即可，在首页与工作台置顶展示。
- [ ] **README 补充项目定位**：现在还是 create-next-app 默认模板内容，与 [AGENTS.md](AGENTS.md) 里清晰的项目定位不匹配。

---

## 七、排期总览

| 批次 | 工具 | 新依赖 | 累计成本 | 状态 |
| --- | --- | --- | --- | --- |
| P0 | 视频裁剪、视频转 GIF、字幕工具、PDF 内容提取 | 无 | S+S/M+S+M | ✅ 已完成 |
| P1 | 数据格式转换、SQL 格式化、XML 工具、图片打码、图片转 Data URL、Mock 数据 | `yaml` `smol-toml` `sql-formatter` | 4S + 2M | ✅ 已完成 |
| P2 | HEIC、MD→公众号、docx→MD、条形码、个税、程序员计算器、录屏 | `heic-to` `mammoth` `jsbarcode` | 2S + 5M | ✅ 已完成 |
| P3 | 图片去背景 ✅、图片去水印 ✅、音频播放/剪切 ✅、字体子集化 | `onnxruntime-web` `opentype.js` | 3L + M | 进行中（只剩字体子集化） |
| **P4** | 本地加解密、IP/子网、CSS 效果、SVG 优化、PDF 压缩、PDF 签章、视频水印/字幕烧录、AI 图片放大、字体子集化 | `svgo`（待验证） | 3L + 3M + 3S | 📋 已出方案，见 [docs/tools-p4-plan.md](docs/tools-p4-plan.md) |

**下一步**：见 **[docs/tools-p4-plan.md](docs/tools-p4-plan.md)**（第五批 P4 的候选盘点、取舍依据、不做清单与逐个工具的差异化设计）。结论是：先做第六节的平台级改进（全局命令面板、收藏），再按 P4-A → P4-B → P4-C 推进；字体子集化并入 P4-C 末位，可继续延后。

**推进节奏**：每批次内的工具可并行开发（互不依赖），但**一个批次全部合并后再开下一批**，避免多个未完成分支同时堆积。P3 两项在开工前必须先做可行性验证页。
