# 第五批 P4 工具方案 · 候选盘点与排期

> 盘点基线：2026-09-17，`src/app/tool/` 下 **79 个工具页**、7 个分类（见 [src/data/tools.ts](../src/data/tools.ts)）。
> 开发规范（工具链、注册流程、移动端要求）见 [AGENTS.md](../AGENTS.md)，批次总览见 [TOOLS_ROADMAP.md](../TOOLS_ROADMAP.md)。
> **本文只写这一轮「加什么、为什么加、为什么不加」的判断依据与每个工具的差异化设计**，不重复通用流程。

---

## 一、结论先行

1. **不建议再铺量**。79 个工具、7 个分类之后，「再补一个通用小工具」的边际收益已经很低——用户找不到的工具等于不存在。这一轮只挑两类：
   - **有隐私溢价的**：用户本来就不敢传到别人服务器的东西（密钥、合同、证件、私密影像）。这是本项目唯一无法被在线工具站替代的护城河。
   - **能把已有套件闭环的**：PDF / 音视频 / 图片三条链上缺的最后一环，做完形成闭环，不做就总得跳出去用别家。
2. **推荐新增 9 个工具**，分三批：P4-A 四个低成本确定项（S~M，基本无新依赖）、P4-B 三个套件闭环项（M~L，复用现有 WASM 基建）、P4-C 两个高成本差异化项（L，开工前必须先做可行性验证）。
3. **有两件事比再加工具更该先做**：全局 `Cmd+K` 命令面板（`cmdk` 已装，只差组装）和收藏（`recent-tools.ts` 已有现成范式）。79 个工具规模下，发现成本已经是比功能数量更大的瓶颈——[TOOLS_ROADMAP.md](../TOOLS_ROADMAP.md) 第六节早就写了这句话，至今没做。详见第八节。
4. 同时明确写下**不做清单**（第七节），避免以后反复讨论同一批伪需求。

---

## 二、判断标准：为什么是这 9 个

筛选公式：

```
价值 =（真实使用频次 × 隐私溢价 × 套件闭环度）÷ 实现成本
```

- **隐私溢价**：这件事交给在线工具站，用户会不会犹豫？会犹豫 = 高。这是本项目的立身之本，权重最高。
- **套件闭环度**：做完能否让某条链路「不必再跳出去」。补最后一环的收益 > 在长链上再加一个平行功能。
- **实现成本**：`S` 半天内 / `M` 1~2 天 / `L` 3 天以上或含不确定性。能复用现有 FFmpeg / pdf-lib / onnxruntime / WebCrypto 基建的，成本自动降一档。

### 候选打分表（含淘汰项）

| 候选 | 空缺类型 | 隐私溢价 | 复用现有基建 | 成本 | 判定 |
| --- | --- | --- | --- | --- | --- |
| 本地加解密 `crypto-tool` | 分类结构性空缺 | **极高** | WebCrypto（零依赖） | M | ✅ P4-A |
| IP / 子网计算器 `ip-subnet` | 开发工具空缺 | 低 | 零依赖纯计算 | S | ✅ P4-A |
| CSS 效果生成器 `css-effects` | 设计分类过薄（仅 5 个） | 低 | 零依赖 | S | ✅ P4-A |
| SVG 优化压缩 `svg-optimizer` | 设计/开发空缺 | 中 | `svgo`（新） | S | ✅ P4-A |
| PDF 压缩 `pdf-compress` | **PDF 套件最后一环** | **极高** | pdfjs + pdf-lib | L | ✅ P4-B |
| PDF 手写签章 `pdf-sign` | PDF 套件空缺 | **极高** | pdf-lib + stamp-maker | M | ✅ P4-B |
| 视频水印 / 字幕烧录 `video-watermark` | 音视频套件空缺 | 高 | FFmpeg 运行时 | M | ✅ P4-B |
| AI 图片放大 `image-upscale` | 图片差异化 | 高 | onnxruntime + 分块推理 | L | ✅ P4-C（先验证） |
| 字体子集化 `font-subset` | P3 遗留 | 低 | 无 | L | ✅ P4-C（先验证） |
| 证书 / 密钥解析 `cert-inspector` | 开发工具空缺 | 高 | 需 ASN.1 依赖 | M | ⏸ 候补，看 `crypto-tool` 落地后是否合并进去 |
| 代码截图美化 `code-snapshot` | 开发工具空缺 | 低 | highlight.js 已装 | M | ⏸ 候补，差异化弱（carbon 已够好） |
| GIF 拆帧 / 重组 | 图片空缺 | 低 | gif.js + FFmpeg | M | ⏸ 候补，需求偏窄 |
| 视频首尾拼接 | 音视频空缺 | 中 | FFmpeg concat | M | ⏸ 候补，异参数源必须重编码，体验难做好 |
| 大 CSV / 日志流式查看 | 文本空缺 | 中 | 无 | M | ⏸ 候补 |
| HTTP 请求测试 | — | — | — | — | ❌ 见第七节 |
| 番茄钟 / 抽奖 / BMI | — | — | — | — | ❌ 见第七节 |

---

## 三、现状盘点：七个分类的空缺在哪

| 分类 | 现有数量 | 密度判断 | 真实空缺 |
| --- | --- | --- | --- |
| 开发工具 `dev` | 17 | 最饱和 | **没有任何加解密 / 密钥 / 证书工具**（只有单向哈希 `hash-generator` 和只读的 `jwt-decoder`）；无网络地址计算 |
| 文本与文档 `text` | 19 | 饱和 | PDF 有合并/拆分/整理/转图/水印/提取，**唯独没有压缩，也没有签章**；无 PDF 口令处理 |
| 图片处理 `image` | 20 | 最饱和 | 只有「变小/变换」，**没有「变好」**（放大、超分、修复） |
| 音视频 `media` | 7 | 中等 | 转码/裁剪/转 GIF/抽音轨/录屏/对比/音频剪切齐全，**缺给画面加东西**（水印、硬字幕） |
| 设计与颜色 `design` | 5 | **最薄** | 无 CSS 效果生成、无 SVG 优化、无取色板提取 |
| 效率与项目 `productivity` | 2 | **最薄** | 但这个分类的需求（待办/导图/计时）与手机原生应用重叠严重，**不建议强行填充** |
| 实用工具 `utility` | 10 | 中等 | 无明显结构性空缺 |

**关键观察**：`design` 和 `productivity` 数量最少，但只有 `design` 值得补——`productivity` 的候选（番茄钟、待办、计时器）全是系统自带能力的劣化复制，填充只会稀释工具箱质量。

---

## 四、P4-A · 低成本确定项（4 个，无不确定性）

### 4.1 本地加解密 `crypto-tool`

| 项 | 成本 `M` · 新依赖 **无**（WebCrypto 原生） · 分类 开发工具 `dev` · 渲染 component · 图标建议 `Lock` / `ShieldCheck` |
| --- |

**要解决的问题**：给一个文件或一段文本上口令加密，发出去；对方用同一口令解开。以及生成密钥对、做签名验签。这类需求今天只有两个选择——装 GPG（门槛高）或把明文粘到某个在线 AES 网站（等于把明文交出去）。**这是全项目隐私溢价最高的一个工具，也是「本地处理」定位最有说服力的展示位。**

**关键技术决策**

1. **口令派生**：`PBKDF2(SHA-256, 随机 16 字节 salt, 210_000 次)` → 256 位 AES 密钥。迭代次数跟随 OWASP 当前建议，写成常量并在注释里标注来源与年份，便于以后调整。
2. **分块加密，不一次性读进内存**：大文件用 `File.slice()` 按 **4 MB** 分块，每块独立 `AES-GCM` 加密。
   - 每块的 IV = `随机 12 字节基底` 的后 4 字节替换为**块序号**，保证同一文件内不重复；
   - 块序号与总块数写进该块的 **AAD**，这样攻击者删除、重排、截断任何一块都会在解密时直接报错，而不是悄悄产出一个残缺文件。
   - 这一条是本工具最容易做错的地方：把整个文件读成一个 `ArrayBuffer` 再 `encrypt()`，300 MB 的视频会直接把标签页打爆。
3. **自定义容器格式**（`src/lib/crypto-container.ts`）：`magic "TMENC1" | version | kdf 参数 | salt | 基底 IV | 块大小 | 原文件名长度 + 原文件名 | 分块密文...`。
   - **必须在 UI 上明说**：这是本工具自定义的格式，只能用本工具解开，不与 GPG / 7z / openssl 互通。含糊其辞会让用户以后打不开自己的文件。
4. **密钥对**：`RSA-OAEP 2048/4096` 与 `ECDSA P-256` 生成、导出 PEM（SPKI / PKCS8）、导入他人公钥加密、私钥签名与验签。导出私钥时强制二次确认。
5. **文案红线**：不写「军事级加密」「绝对安全」之类的话；写清楚「口令一旦忘记，任何人都无法恢复，包括本站」。

**明确不做（v1）**：PGP / OpenPGP 互通（`openpgp.js` 体积 400KB+，受众与体积不成比例）、密钥托管、密码本。

**checklist**

- [ ] `src/lib/crypto-container.ts`：容器头编解码 + 分块加解密（纯函数，接收 `Blob`，返回 `Blob`，带进度回调）
- [ ] `src/lib/crypto-keys.ts`：密钥对生成 / PEM 导入导出 / 签名验签
- [ ] `src/app/tool/crypto-tool/page.tsx`：三个 Tab（文件加解密 / 文本加解密 / 密钥对），进度条、口令强度提示、错误口令的明确报错
- [ ] 注册 `tools.ts` + `tool-registry.ts`（component 模式）
- [ ] 自测：500 MB 文件加解密内存不爆；改一个字节的密文必须解密失败；360px 无横向溢出

---

### 4.2 IP / 子网计算器 `ip-subnet`

| 项 | 成本 `S` · 新依赖 **无** · 分类 开发工具 `dev` · 渲染 component · 图标建议 `Network` |
| --- |

**要解决的问题**：给一个 `192.168.1.0/24` 或 `2001:db8::/48`，要网络地址、广播地址、可用主机范围、掩码互转；把一个大段切成 N 个子网；判断某个 IP 落在哪个段；一堆 CIDR 合并去重。

**关键技术决策**

1. **v4 / v6 统一用 `BigInt` 表示**，只在解析和格式化两端区分版本。避免 v4 用 `number`、v6 另写一套的双份实现。
2. **v6 格式化**要实现规范的 `::` 最长零段压缩（RFC 5952），否则输出与运维工具对不上。
3. **CIDR 合并**：排序后相邻段合并——两段能合并当且仅当前缀长度相同、且低位段的起始地址是合并后段的对齐边界。写成纯函数并附反例注释。
4. 输出区直接给可复制的常用格式：CIDR、掩码、通配符掩码（ACL 用）、起止 IP、整数区间。

**checklist**

- [ ] `src/lib/ip-subnet.ts`（纯函数 + 完整边界注释：`/31`、`/32`、v6 零压缩、非法输入）
- [ ] `src/app/tool/ip-subnet/page.tsx`：单段解析 / 子网划分 / 归属匹配 / 批量合并 四个区块
- [ ] 注册 + 移动端自测

---

### 4.3 CSS 效果生成器 `css-effects`

| 项 | 成本 `S` · 新依赖 **无** · 分类 设计与颜色 `design` · 渲染 component · 图标建议 `Blend` / `Paintbrush` |
| --- |

**要解决的问题**：调一个渐变 / 多层阴影 / 玻璃拟态 / 滤镜，实时看效果，复制代码就走。目前 `design` 分类只有 5 个工具，是最薄的一块，而这类需求的使用频次在前端日常里非常高。

**关键技术决策**

1. **一个工具覆盖四类效果**（渐变、阴影、圆角/边框、滤镜+玻璃拟态），用 Tab 切换，而不是拆成四个小工具塞进目录——目录密度已经是瓶颈（见第一节）。
2. **同时输出原生 CSS 和 Tailwind 任意值语法**（`shadow-[...]` / `bg-[linear-gradient(...)]`）。本项目自身就是 Tailwind v4，这一条是真实场景里最省事的差异点。
3. 预览区必须能切换浅色/深色底和自定义背景图——玻璃拟态在纯白底上看不出效果。
4. 阴影支持多层叠加与拖拽排序（`@dnd-kit` 已装）。

**checklist**

- [ ] `src/lib/css-effects.ts`：各效果的参数模型 → CSS 字符串 / Tailwind 片段（纯函数）
- [ ] `src/app/tool/css-effects/page.tsx`
- [ ] 注册 + 移动端自测（移动端把「控件在左、预览在右」改为上下堆叠）

---

### 4.4 SVG 优化压缩 `svg-optimizer`

| 项 | 成本 `S` · 新依赖 `svgo`（浏览器构建） · 分类 设计与颜色 `design` · 渲染 component · 图标建议 `Shrink` |
| --- |

**要解决的问题**：设计导出的 SVG 往往带着编辑器元数据、冗余路径精度和无用 `<defs>`，体积能压掉 50%~80%。现有 [svg-png-converter](../src/app/tool/svg-png-converter/page.tsx) 只做格式互转，不做优化。

**关键技术决策**

1. **开工前先验证**：确认 `svgo` 的浏览器构建能在 Next 客户端组件里直接跑（不拉 `node:path` 等 Node 内置模块）。跑不通就退到自研的轻量规则集（去元数据 + 路径精度裁剪 + 属性去重），不为了一个 S 级工具引入 polyfill 泥潭。
2. **默认关掉 `removeViewBox`**：svgo 的这条默认规则会让 SVG 失去等比缩放能力，是新手最常踩的坑。默认配置要按「安全优先」调过一遍，并在 UI 上把每条规则的风险标出来。
3. **差异化功能——像素级验证**：优化前后各渲染一次到 canvas 做像素 diff，给出「视觉无差异 / 有 N 个像素差异」的结论。这是在线 svgo 工具普遍没有的，也是用户敢不敢用优化结果的关键。
4. 支持批量拖入 + ZIP 导出（`jszip` + `file-saver` 已装）。

**checklist**

- [ ] 选型验证页：svgo 浏览器构建可用性
- [ ] `src/lib/svg-optimize.ts`：配置模型 + 批量优化 + 前后体积统计
- [ ] `src/lib/svg-diff.ts`：两份 SVG 渲染到 canvas 的像素 diff
- [ ] UI + 注册 + 移动端自测

---

## 五、P4-B · 套件闭环（3 个，复用现有 WASM 基建）

### 5.1 PDF 压缩 `pdf-compress`

| 项 | 成本 `L` · 新依赖 **无**（pdfjs-dist + pdf-lib 已装） · 分类 文本与文档 `text` · 渲染 iframe · 图标建议 `FileDown` |
| --- |

**要解决的问题**：扫描件、带高清插图的报告动辄几十 MB，邮件发不出去。PDF 是本项目做得最全的一条链（合并/拆分/整理/转图/水印/提取），**唯独缺压缩**，而压缩恰恰是这条链上搜索量最高的需求，且文件通常是合同、证件、报销单——隐私溢价极高。

**关键技术决策**

1. **两条路线，v1 选「图像重压」为主、「整页光栅化」为兜底**：

   | 路线 | 做法 | 优点 | 代价 |
   | --- | --- | --- | --- |
   | A 图像重压（主） | 用 `pdf-lib` 遍历页面资源，找出图片 XObject，解码 → 降采样/降质 → 重新嵌入 | **保留文本层**：仍可搜索、可选中、可复制；矢量不失真 | 实现复杂，需按 filter 分类处理 |
   | B 整页光栅化（兜底） | `pdfjs` 渲染每页为位图 → JPEG/WebP → `pdf-lib` 重建 | 实现简单，压缩率可控 | **文本层全丢**，文字变成图片 |

2. **v1 的 A 路线明确只处理 `DCTDecode`（JPEG）图像**：扫描件 90% 以上的体积来自这一类，投入产出比最高。`FlateDecode` 的原始位图需要正确处理 colorspace / bits-per-component / SMask，坑多，放 v2。
3. **UI 必须显式告知用户走了哪条路线**，并标注「文本层：保留 / 丢失」。压缩完发现不能搜索了，是这类工具最常见的差评来源——先说清楚就不是问题。
4. 顺带做的低风险优化：清除元数据、删除无用对象、按需去掉嵌入字体的重复子集。
5. 压缩前后并排预览（复用 [pdf-thumbnail.ts](../src/lib/pdf-thumbnail.ts)），给出每页体积变化。

**风险**：`pdf-lib` 对图像 XObject 的读写没有现成高层 API，需要直接操作 `PDFDict` / `PDFRawStream`，要先写一个验证页跑通「找到 JPEG → 替换 → 文件仍能正常打开」的最小闭环，再排期。加密 PDF 直接拒绝并提示（v1 不处理口令）。

**checklist**

- [ ] 验证页：pdf-lib 替换 JPEG XObject 的最小闭环（Acrobat / Chrome / macOS 预览 三端能打开）
- [ ] `src/lib/pdf-compress.ts`：路线 A（图像重压）+ 路线 B（整页光栅化）+ 体积统计
- [ ] UI：路线选择、质量档位、文本层状态标注、前后对比预览
- [ ] 注册 + 移动端自测

---

### 5.2 PDF 手写签章 `pdf-sign`

| 项 | 成本 `M` · 新依赖 **无** · 分类 文本与文档 `text` · 渲染 iframe · 图标建议 `Signature` / `PenTool` |
| --- |

**要解决的问题**：收到一份合同，要签字、盖章、填日期，再发回去。现在的做法是打印—签字—扫描，或者把合同传到某个在线签字网站。**合同是最典型的「绝不该上传」的文件。**

**关键技术决策**

1. **与 [stamp-maker](../src/app/tool/stamp-maker/page.tsx) 打通**：印章工具导出的透明底 PNG 可以直接作为签章素材导入，形成「做章 → 盖章」闭环。签名支持三种来源：画板手写、上传透明 PNG、输入文字选手写体。
2. **坐标系是最大的坑**：PDF 原点在左下角、y 轴向上，而预览 canvas 原点在左上角；页面还可能带 `/Rotate 90|180|270`。放置位置必须经过统一换算，否则在预览里放对了、导出后跑到别处。这套换算 [pdf-watermark.ts](../src/lib/pdf-watermark.ts) 已经处理过，**直接抽公共函数复用，不要抄第二份**。
3. **必须写清楚「这不是数字签名」**：本工具做的是视觉签章（把图片画到页面上），不是 PAdES / PKI 数字签名，没有法律意义上的不可抵赖性与防篡改校验。混淆这两者是这类工具最严重的误导。真正的数字签名需要 CA 证书，不在项目范围内。
4. 支持「应用到多页」「同一签名复制到所有页」，合同场景常见的骑缝需求放 v2。

**checklist**

- [ ] 从 `pdf-watermark.ts` 抽出坐标换算与 `/Rotate` 处理为公共模块，原文件改调用
- [ ] `src/lib/pdf-sign.ts`：签章元素模型（页码、归一化坐标、尺寸、旋转、透明度）→ pdf-lib 写入
- [ ] `src/components/tool/pdf-sign/SignaturePad.tsx`：手写画板（指针事件，支持压感宽度模拟）
- [ ] UI：页面缩略图导航 + 拖放定位 + 多页应用 + 免责说明
- [ ] 注册 + 移动端自测（移动端手写体验要单独调，触摸绘制不能触发页面滚动）

---

### 5.3 视频水印 / 字幕烧录 `video-watermark`

| 项 | 成本 `M` · 新依赖 **无** · 分类 音视频处理 `media` · 渲染 iframe · 图标建议 `Layers2` |
| --- |

**要解决的问题**：给视频打上 logo / 文字水印，或把 SRT 字幕硬烧进画面（发到不支持外挂字幕的平台）。现有 [subtitle-tool](../src/app/tool/subtitle-tool/page.tsx) 只做字幕文件的解析与转换，**做完的字幕没有地方烧进视频**，这条链是断的。

**可行性：已实测确认**（`strings -a public/noprecache/ffmpeg/0.12.10/ffmpeg-core.wasm`，configure 串完整保留在 wasm 数据段里）：

```
--enable-gpl --enable-libx264 --enable-libx265 --enable-libvpx --enable-libmp3lame
--enable-libtheora --enable-libvorbis --enable-libopus --enable-zlib --enable-libwebp
--enable-libfreetype --enable-libfribidi --enable-libass --enable-libzimg
```

即 `drawtext`（libfreetype）、`subtitles` / `ass`（libass + fribidi）、`overlay`、`delogo`、`boxblur` 均可用，**不需要换 core**。

**关键技术决策**

1. **文字水印不走 `drawtext`，走「canvas 渲染成透明 PNG + `overlay`」**。理由：wasm 的虚拟文件系统里没有任何字体，`drawtext` 要渲染中文必须先把一个几 MB 的 CJK 字体写进 FS，既拖慢加载又与「大文件一律由 `pnpm assets` 生成、不进 git」的仓库约定冲突。用 canvas 渲染：直接吃**用户系统里的中文字体**，样式（描边、阴影、渐变、字间距）随便做，而且预览就是所见即所得——同一份 PNG 既是预览层也是 overlay 输入。**这是本工具最关键的一个设计选择。**
2. **硬字幕必须走 `subtitles` 滤镜**（逐句 overlay 在几百条字幕时滤镜链会爆炸）。字体问题因此绕不开：v1 让用户**自选本地字体文件上传**（写进 FFmpeg FS + `fontsdir`），并提供 `force_style` 调字号/描边/位置。若后续要内置默认中文字体，按 [scripts/fetch-bg-models.mjs](../scripts/fetch-bg-models.mjs) 的模式写一个下载脚本，不进 git。
3. **位置用九宫格 + 边距**，内部换算成 `overlay=x:y` 表达式（如右下角 `W-w-20:H-h-20`），比让用户填像素坐标可用得多。
4. **时间段水印**用 overlay 的 `enable='between(t,5,20)'`，实现成本几乎为零，但很好用。
5. 复用 [ffmpeg-task-runtime.ts](../src/lib/ffmpeg-task-runtime.ts)（多趟命令 + 进度加权）与 [media-video.ts](../src/lib/media-video.ts) 的编码参数，**不再抄一份 FFmpeg 加载逻辑**。
6. 提前算好输出体积与耗时提示：WASM 单线程 + `libx264` 必须重编码，1080p 长视频很慢，UI 要给明确预期和取消按钮（运行时已支持取消）。

**checklist**

- [ ] `src/lib/video-overlay.ts`：九宫格定位 → overlay 表达式、时间段 enable、字幕滤镜参数（含 `force_style` 转义）
- [ ] `src/components/tool/video-watermark/TextWatermarkCanvas.tsx`：文字 → 透明 PNG（同一份用于预览与合成）
- [ ] UI：视频预览上直接拖拽水印定位、图片/文字/字幕三种模式、进度与取消
- [ ] 注册（iframe，`SIZE_HINTS` 建议 1040×760）+ 移动端自测

---

## 六、P4-C · 高成本差异化（2 个，开工前必须先验证）

### 6.1 AI 图片放大 / 超分 `image-upscale`

| 项 | 成本 `L` · 新依赖 **无**（`onnxruntime-web` 已装） · 分类 图片处理 `image` · 渲染 iframe · 图标建议 `Expand` / `Sparkles` |
| --- |

**要解决的问题**：图片处理分类 20 个工具全在「让图变小、变格式、变构图」，**没有一个能让图变清晰**。老照片、被压缩过的表情包、小尺寸素材要放大印刷——这是图片工具里唯一还没被本项目覆盖的大类需求。

**为什么现在做成本可控**：[image-bg-removal](../src/app/tool/image-bg-removal/page.tsx) 和 [image-watermark-remover](../src/app/tool/image-watermark-remover/page.tsx) 已经把最难的部分铺好了——`onnxruntime-web` 运行时、WebGPU 探测与 WASM 回退、大图分块推理、模型下载脚本（[fetch-bg-models.mjs](../scripts/fetch-bg-models.mjs)）、模型不进 git 的约定。这个工具是在已有地基上盖房子。

**关键技术决策**

1. **先做非 AI 基线**：Lanczos / Mitchell 高质量重采样先跑通，作为对照组和兜底（模型没下载成功时仍可用）。很多场景（矢量感强的图、纯色插画）传统重采样反而更好，直接给对比。
2. **模型选型验证**：Real-ESRGAN general x4 v3 的量化 onnx（几 MB 级）优先；验证点是**动态输入形状**与**分块边缘接缝**。
3. **分块必须带重叠**（典型 32px overlap + 羽化融合），否则 tile 边界会有可见的接缝。这是超分模型分块最典型的坑，`bg-removal` 的分块逻辑是整图 mask，不能直接照搬。
4. 显存/内存保护：4 倍放大后 4000×3000 的图就是 4.8 亿像素，必须在 UI 上按源图尺寸预估输出与内存，超阈值直接拦下并建议先裁剪。`bg-removal` 的 paste 监听没有这道闸（见 TOOLS_ROADMAP 第 4.1 节的遗留问题），新工具不要重复。

**checklist**

- [ ] 验证页：模型在 WASM / WebGPU 下的耗时与显存；分块接缝的可见度
- [ ] `src/lib/image-resample.ts`（传统重采样基线）
- [ ] `src/lib/upscale-engine.ts` + `upscale-runtime.ts`（照 `bg-removal-engine` / `bg-removal-runtime` 的分层）
- [ ] `scripts/fetch-bg-models.mjs` 扩展下载超分模型（同样带体积校验、网络不可达不阻断构建）
- [ ] UI：前后对比滑块、倍率选择、尺寸/内存预估闸门
- [ ] 注册 + 移动端自测

---

### 6.2 字体子集化 `font-subset`（P3 遗留）

沿用 [TOOLS_ROADMAP.md](../TOOLS_ROADMAP.md) 第 4.2 节的方案与风险判断，不在此重复。**排在 P4-C 的最后**：它成本 `L`、受众最窄（只有做网页/海报的人偶尔用到）、且 CJK 字体表重建的不确定性最高。若时间有限，这一项可以继续延后而不影响任何闭环。

---

## 七、明确不做（附理由，避免以后重复讨论）

| 不做 | 理由 |
| --- | --- |
| HTTP 请求测试 / API 调试（Postman 类） | 浏览器 CORS 决定了只能测同源接口，做出来是个「看起来能用、实际用不了」的工具。这不是实现难度问题，是浏览器安全模型问题。 |
| 剪贴板历史、文件管理器、系统监控 | 浏览器权限拿不到，注定是残废功能。 |
| AI 对话 / 文生图 / 语音克隆 | 需要服务端算力或第三方 API key，直接违背「数据不出本机」的项目定位。项目里已有的 `@ai-sdk/openai` 属于历史遗留，不应扩大。 |
| 番茄钟、待办、抽奖、BMI、生日计算 | 系统自带或极易替代，加进来只会稀释目录、抬高发现成本。`productivity` 分类薄不是问题，强行填充才是。 |
| PGP / OpenPGP 互通 | `openpgp.js` 体积与受众严重不成比例，`crypto-tool` v1 用 WebCrypto 覆盖 90% 场景更划算。 |
| PPTX 生成 / 转换 | 成本 `L` 起步，受众远小于 PDF；压缩场景已由 [docx-compressor](../src/app/tool/docx-compressor/page.tsx) 覆盖。 |
| 又一个二维码 / 哈希 / Base64 工具 | 已有，别重复造。新需求应该以「给已有工具加 Tab」的形式落地，而不是开新页面。 |

---

## 八、平台级：比再加工具更该先做的

这四项总成本约等于**一个 M 级工具**，但对 79 个工具规模的体验改善远大于再加三个工具。建议**与 P4-A 并行、甚至排在它前面**。

- [ ] **全局命令面板 `Cmd/Ctrl+K`**：`cmdk` 已装，但只引入了原语 [src/components/ui/command.tsx](../src/components/ui/command.tsx)，至今没有组装成面板。首页 [HomeTools.tsx](../src/components/home/HomeTools.tsx) 和工作台 [ToolLauncher.tsx](../src/components/workspace/ToolLauncher.tsx) 各有一套独立搜索，跨页面跳转仍然要先回首页。成本 `S`，收益最大的一项。
- [ ] **收藏**：[recent-tools.ts](../src/lib/recent-tools.ts) 已经把「localStorage + 同文档事件 + 跨文档 storage 事件 + 快照缓存」的范式写好了，收藏照抄一份即可（`favorite-tools.ts`），在首页与工作台置顶展示。成本 `S`。
- [ ] **README 重写**：[README.md](../README.md) 至今还是 `create-next-app` 的默认模板，与 [AGENTS.md](../AGENTS.md) 里清晰的项目定位完全不匹配。这是仓库的门面。成本 `S`。
- [ ] **移动端规范回溯抽检**：79 个工具页里有 **24 个**没有采用 AGENTS.md 强制的 `h-full min-h-0 overflow-y-auto` 根容器（`code-runner`、`color-converter`、`glitch-art`、`hash-generator`、`image-adjuster`、`image-splitter`、`json-formatter`、`kanban`、`keyboard-tester`、`local-translator`、`map`、`markdown-converter`、`note-list`、`pdf-merge`、`pdf-split`、`svg-path-generator`、`svg-png-converter`、`text-compare`、`text-converter`、`timestamp-converter`、`ugly-avatar-generator`、`webp-converter`、`whiteboard`、`world-clock`）。其中白板 / 看板 / 代码运行等整屏工具属于合理例外，但其余大多是早于该规范的历史页面，值得排一轮窄视口抽检。**新增工具的边际价值，低于让已有工具在手机上都能用。**

---

## 九、排期总览

| 批次 | 工具 | 新依赖 | 成本 | 前置条件 |
| --- | --- | --- | --- | --- |
| **平台级** | 命令面板、收藏、README、移动端抽检 | 无 | 3S + 抽检 | 无，建议最先做 |
| **P4-A** | `crypto-tool`、`ip-subnet`、`css-effects`、`svg-optimizer` | `svgo`（待验证） | M + 3S | `svg-optimizer` 需先验浏览器构建 |
| **P4-B** | `pdf-compress`、`pdf-sign`、`video-watermark` | 无 | L + 2M | `pdf-compress` 需先跑通 XObject 替换验证页 |
| **P4-C** | `image-upscale`、`font-subset` | 无（模型走下载脚本） | 2L | 两项都必须先做可行性验证页 |

**推进节奏**（沿用既有约定）：批次内可并行（互不依赖），**一个批次全部合并后再开下一批**，避免多个未完成分支堆积。P4-B / P4-C 的验证页不通过就直接砍掉对应工具，不要带着不确定性进入开发。

**如果只能做三件事**：`Cmd+K` 命令面板 → `crypto-tool` → `pdf-compress`。分别对应「让 79 个工具能被找到」「补上隐私溢价最高的空缺」「补上最长那条链的最后一环」。
