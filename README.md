# Tool Master

**91 个工具，全部在你的浏览器里跑完，文件一个字节都不上传。**

一个隐私优先的在线工具箱：PDF 编辑与合并拆分、视频转码裁剪、图片去背景去水印、本地 OCR 与翻译、加解密、正则/JSON/SQL 调试……常见的「找个在线工具处理一下」的活儿，这里都能干，而且处理过程完全发生在本地——没有上传，没有服务端，关掉标签页什么也不剩。

---

## 为什么是本地处理

多数在线工具站的模式是「把文件传给我，我处理完再给你」。这对合同、证件、身份证照片、私密影像、密钥文件来说是个真实问题：文件离开了你的设备，之后发生什么你无从验证。

本项目的所有处理都靠浏览器自身的能力完成：

| 能力 | 用到的技术 |
| --- | --- |
| 视频转码 / 裁剪 / 转 GIF / 抽音轨 | FFmpeg 编译成的 WebAssembly，在浏览器里跑 |
| PDF 解析与生成 | `pdfjs-dist` + `pdf-lib` |
| PDF 编辑（改字、批注、签章、涂黑） | PDFium 的 WebAssembly 渲染，自研引擎用 `@cantoo/pdf-lib` 写回（[实现说明](docs/pdf-editor.md)） |
| 图片去背景 / 去水印 / AI 放大 | ONNX Runtime Web，模型在本地推理（WebGPU，回退 WASM） |
| 中文字体子集化 | HarfBuzz 的 `hb-subset`（WebAssembly） |
| OCR 文字识别 | `tesseract.js` |
| 加解密 / 哈希 / 密钥对 | 浏览器原生 WebCrypto |
| 本地数据存储 | IndexedDB（`dexie`）与 localStorage |

断网之后除首次加载外依然可用（已配置 PWA，可安装到桌面）。

---

## 工具目录

按七个分类组织，共 91 个：

| 分类 | 数量 | 代表工具 |
| --- | --- | --- |
| 开发工具 | 19 | 本地加解密、JSON 格式化、正则测试、JWT 解析、Cron 解析、IP / 子网计算、进制转换、哈希、UUID |
| 文本与文档 | 22 | **PDF 编辑器**、PDF 合并 / 拆分 / 整理 / 转图 / 水印 / **压缩** / **手写签章** / 提取、Word 转 Markdown、Markdown 转公众号、字幕转换、文本对比 |
| 图片处理 | 22 | 抠图去背景、去水印、**AI 放大超分**、**工程记录水印**、批量转换、拼接、切图、马赛克、EXIF 查看、证件照排版、HEIC / WebP 转换 |
| 音视频处理 | 8 | 视频转码、裁剪、转 GIF、**水印 / 字幕烧录**、抽取音轨、音频剪切、录屏、视频对比 |
| 设计与颜色 | 8 | CSS 效果生成、SVG 优化压缩、SVG 路径编辑、**字体子集化**、印章生成、颜色转换、对比度检查 |
| 效率与项目 | 2 | 看板、便签 |
| 实用工具 | 10 | 二维码、条形码、密码生成、单位换算、日期计算、房贷 / 个税计算、世界时钟、文件查重 |

完整清单见 [src/data/tools.ts](src/data/tools.ts)。

### 三种用法

- **独立页面**：`/tool/<id>`，一个工具一页，可直接收藏成书签。
- **工作台**：`/workspace`，同时开多个工具的浮动窗口，窗口不关就一直在后台运行，状态不丢。
- **命令面板**：任意页面按 `Cmd/Ctrl + K`，搜工具、跳页面、切主题。在工作台里按回车直接开窗口。

工具卡片右侧的星标可以收藏，收藏与最近使用都会在首页和工具目录顶部置顶显示——数据只存在本机 localStorage。

---

## 本地开发

要求 Node 18+ 与 **pnpm**（`preinstall` 钩子会拒绝 npm / yarn）。

```bash
pnpm install
pnpm dev          # http://localhost:3000
```

`pnpm dev` 与 `pnpm build` 会先跑 `pnpm assets`，把几个大体积运行时拷贝或下载到 `public/noprecache/`：

| 脚本 | 内容 |
| --- | --- |
| `pnpm ffmpeg:assets` | FFmpeg core（wasm）|
| `pnpm heic:assets` | HEIC 解码器 |
| `pnpm ort:assets` | ONNX Runtime Web 运行时 |
| `pnpm harfbuzz:assets` | 字体子集化和 PDF 编辑器用的 HarfBuzz WASM |
| `pnpm pdfjs:assets` | PDF 的中文字符映射、标准字体与扫描图解码器 |
| `pnpm pdf-editor:assets` | PDF 编辑器的补字字体（字体**需要联网下载**，失败不阻断构建） |
| `pnpm bg:models` | 抠图 / 修复 / 超分模型（**需要联网下载**，失败不阻断构建） |

这些资产都不进 git。已经跑过一次之后，可以用 `npx next dev` 跳过资产步骤直接起服务。

```bash
pnpm build        # 生产构建（output: standalone）
pnpm start        # 跑构建产物
npx tsc --noEmit  # 类型检查
pnpm test:pdf-editor     # PDF 编辑器引擎测试
pnpm test:pdf-editor:ui  # PDF 编辑器界面测试（先起好站点，见 docs/pdf-editor.md）
npx biome check <文件>   # 代码检查与格式
```

## 技术栈

Next.js 15（App Router）· React 19 · TypeScript · Tailwind CSS v4 · shadcn 风格组件（Radix + `lucide-react`）· zustand（工作台窗口状态）· Biome（lint / format）· `@ducanh2912/next-pwa`。

## 目录结构

```
src/
  app/
    tool/<id>/page.tsx   # 每个工具一页，首行 "use client"，默认导出即工具组件
    workspace/           # 多窗口工作台
  lib/<name>.ts          # 与框架无关的纯逻辑（算法、编解码、参数构造）
  components/            # UI 组件；ui/ 是 shadcn 原语
  data/
    tools.ts             # 工具目录（分类、标题、图标、链接）——新增工具在这里登记
    tool-registry.ts     # 渲染模式：组件内嵌 or iframe 隔离，以及默认窗口尺寸
scripts/                 # 资产拷贝 / 模型下载 / 截图与帧率验收
docs/                    # 各批次的开发方案
```

**逻辑与 UI 分离**是这个仓库的硬约定：算法写在 `src/lib/` 的纯函数里（不引入 React），页面只负责交互。新增工具的完整流程、移动端适配要求（每个工具都必须在 360px 宽度下可用）见 [AGENTS.md](AGENTS.md)；批次排期见 [TOOLS_ROADMAP.md](TOOLS_ROADMAP.md) 与 [docs/](docs/)。

## 不做什么

- **需要服务端算力或第三方 API key 的功能**（AI 对话、文生图、语音克隆）——违背「数据不出本机」的定位。
- **HTTP 请求测试 / API 调试**——浏览器的 CORS 限制决定了只能测同源接口，做出来是个用不了的工具。
- **剪贴板历史、文件管理、系统监控**——浏览器拿不到这些权限。
- **番茄钟、待办、抽奖、BMI 这类工具**——系统自带或极易替代，加进来只会稀释目录、抬高找工具的成本。

理由详见 [docs/tools-p4-plan.md](docs/tools-p4-plan.md) 第七节。

## 许可证

Tool Master 的原创代码和文档采用 [MIT 许可证](LICENSE)。你可以使用、修改和分发，包括商业用途；分发副本或实质性部分时须保留版权声明和许可文本。

第三方代码、依赖和素材（包括字体、模型及运行时）仍适用各自的许可证，不因项目采用 MIT 而改变。详见各组件的许可说明和 [第三方许可声明](THIRD_PARTY_NOTICES.md)。
