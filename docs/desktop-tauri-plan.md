# 桌面端（Windows）打包 · Tauri 2 方案

> 状态：**P0~P4 已完成（2026-09-29）。** 安装包 25.3MB；Windows 验收结果与已知问题见第十二节。实施中对方案的修正都已改进正文，改了什么、为什么改见第十一节。
> 开发规范见 [AGENTS.md](../AGENTS.md)。桌面端自己的规范在 P0 阶段写进 `desktop/AGENTS.md`。
> **本文只写桌面端怎么落地、为什么这样做**；为什么选 Tauri，只在第一节简要交代。

| 项 | 内容 |
| --- | --- |
| 目标 | 打出 Windows 安装包（NSIS），体积目标 20~30MB |
| 技术栈 | Tauri 2（Windows 上用系统自带的 WebView2，Chromium 内核）+ Next 静态导出 |
| 对 web 的影响 | **源码零改动**；根目录只动 `tsconfig.json`（必须）和 `AGENTS.md`（建议）两个文件 |
| 桌面端代码位置 | 全部在 `desktop/` |
| 支持系统 | Windows 10 / 11（WebView2 已停止支持 Win7/8） |
| 新依赖 | web 侧：无。桌面侧：`@tauri-apps/cli`、`@tldraw/assets`（都装在 `desktop/` 内），Rust crate `tauri`、`tauri-plugin-opener`。Rust 工具链 Mac 和 Windows 构建机（151）上都已有，**不需要新装全局依赖**（见第十一节） |
| 成本 | L（约 3~4 天，其中 Windows 实测部分的不确定性最大） |

---

## 一、结论先行

1. **选 Tauri 2，不选 Electron**。项目定位是纯浏览器本地处理，服务端代码只有零星几处，在桌面端都能绕开，所以不需要 Node 运行时。Electron 光壳就有约 70MB，它唯一的优势是能原样跑 Next 服务端，这里用不上。PWA 已经做了，但它没法离线分发 exe。
2. **web 源码可以一行不改**。桌面构建先把 web 源码复制到暂存区 `desktop/.stage/`，所有改造只作用在副本上（见第二、四节）。根目录只动两个文件，都不改变 web 的行为：
   - [tsconfig.json](../tsconfig.json) 的 `exclude` 加一项 `"desktop"`（**必须**）。根 `include` 写的是 `**/*.ts`，不排除的话，web 的类型检查会把桌面端代码也扫进来。桌面端代码有错，或者 web 改了桌面端引用的东西，都会让 web 构建失败，Vercel 也一样。
   - [AGENTS.md](../AGENTS.md) 加一小节「桌面端」（**建议**），写明桌面构建依赖哪几个 web 侧锚点（见 3.3）。
3. **决定安装包大小的是资源，不是壳**。模型改为首次使用时下载，安装包预计 20~30MB：

   | 内容 | 原始 | 压缩后 |
   | --- | --- | --- |
   | 4 个 ONNX 模型（超分 66M、抠图 42M、去水印 27M、MODNet 6M） | 142MB | 约 115MB（权重几乎压不动），**不打进安装包** |
   | ffmpeg core、ORT wasm、heic-to、harfbuzz | 55MB | 约 11MB |
   | 前端代码和 public 里的 worker（估算，还没做过生产构建） | — | 约 7~12MB |
   | Tauri 壳 | — | 约 3MB |

   大文件的压缩后体积用 `xz -9` 实测过：`ffmpeg-core.wasm` 从 30.7MB 压到 6.7MB，`ort-wasm-simd-threaded.jsep.wasm` 从 20.9MB 压到 2.7MB，`realesrgan-x4.onnx` 从 66.3MB 只压到 59.0MB。
4. **桌面端和 web 版的已知差异**（都不影响开工）：
   - **本地翻译**：依赖 Chrome 内置的 `Translator` API（[local-translator](../src/app/tool/local-translator/page.tsx)）。WebView2 150 有这个接口但不能用，桌面端把它藏起来，工具显示「不支持」（4.3）。
   - **本地 OCR**：tesseract 用的是默认配置（[local-ocr.ts](../src/lib/local-ocr.ts)），资源从 CDN 下载，离线时用不了。
   - **本地数据**：两端 origin 不同，看板、笔记等数据不互通。
   - **AI 生成**：两端都不可用，因为 web 版 [generate/route.ts](../src/app/api/generate/route.ts) 的 POST 处理函数整个被注释掉了。

---

## 二、暂存区构建机制

```
根目录 src/ public/ 配置 ──复制（按排除表过滤）──▶ desktop/.stage/
                                              ├─ 覆盖：overlay 同路径文件（先校验 web 原文件 sha256）
                                              ├─ 注入：桌面专用模块
                                              ├─ 补丁：锚点替换（命中次数不对就失败）
                                              └─ next.config.js = 包装 web 配置 + output:'export'
next build（cwd=.stage）──▶ .stage/out ──▶ Tauri frontendDist ──▶ NSIS 安装包
```

- **出错就立刻停**：web 侧相关代码一变，桌面构建就报错，并指出是哪条规则失效，不会悄悄打出一个坏包。
- **不干扰 web 开发**：暂存区有自己的 `.next`，不会覆盖根目录正在跑的 `next dev`。
- **不复制 `.env*`**：复制清单里没有它，所以桌面包里不会带进任何服务端密钥。
- **构建引擎零依赖**：只用 Node 内置模块。运行时资源用根目录现成的 `scripts/copy-{ffmpeg,heic,ort,harfbuzz,pdfjs}-assets.mjs` 和 `scripts/fetch-pdf-editor-assets.mjs` 准备，**不跑** `bg:models`。这些脚本复制进暂存区后在暂存区里跑，产物只写进 `.stage/public/noprecache/`，不碰根目录的 `public/`。都只复制文件、不联网（PDF 编辑器的字体在桌面版跳过，见第六节「系统字体」）。
- **暂存区自带两份第三方静态资源**：monaco 的 AMD 包（从根 `node_modules/monaco-editor/min/vs` 复制）和 tldraw 的字体、图标、翻译（从 `desktop/node_modules/@tldraw/assets` 复制），都放在 `.stage/public/noprecache/` 下。原因见 4.6。
- **Next 配置不重复维护**：根 [next.config.js](../next.config.js) 复制过去时改名为 `next.config.web.js`，再由桌面版 `next.config.js` 包一层。web 的 webpack 定制（wasm、Monaco、less）原样继承。

---

## 三、目录结构与约定

### 3.1 目录

```
desktop/
├── AGENTS.md              # 桌面端规范（P0 写）：隔离红线、目录约定、规则怎么登记、命令、清理
├── package.json           # 只装 @tauri-apps/cli、@tldraw/assets；scripts 见 3.2
├── pnpm-lock.yaml         # 独立锁文件
├── .gitignore             # .stage/  node_modules/  dist/  src-tauri/target/  src-tauri/gen/
├── tsconfig.json          # 只给编辑器和 tsc -p 用：继承根配置，include overlay/**，并覆盖掉根配置里的 exclude "desktop"
├── stage.config.mjs       # 暂存区规则：排除、覆盖登记、补丁、模型映射、第三方资源。要改桌面端行为只看这里
├── scripts/
│   ├── build-web.mjs      # 执行规则，再做产物断言、输出体积报告
│   ├── build-win.mjs      # 出 Windows 安装包：Windows 上直接 tauri build；Mac 上经 SSH 交给 Windows 构建机（3.2）
│   └── clean.mjs          # 清理构建产物
├── verify/                # Windows 验收脚本：SSH 管理构建机上的安装与启动，CDP 自动跑 8.3（第十二节）
├── overlay/               # 路径与暂存区一一对应（规则见 3.2）
│   ├── next.config.js                               # 新增：包装 next.config.web.js
│   └── src/
│       ├── desktop/DesktopBridge.tsx                # 新增
│       ├── desktop/tldraw-assets.ts                 # 新增：白板资源改读本地
│       └── actions/navigation.ts                    # 覆盖
├── .stage/                # 暂存区（构建产物，已 gitignore）
├── dist/                  # build:win 取回的安装包（已 gitignore）
└── src-tauri/             # Tauri 2 壳（用 tauri init 生成后裁剪）
    ├── tauri.conf.json
    ├── capabilities/default.json
    ├── icons/             # 由 public/icons/ 生成
    └── src/{main.rs,lib.rs}
```

### 3.2 约定

- **隔离红线**：
  - 桌面端不改 web 源码。遇到只能改 web 代码才能解决的问题，先单独提出来，不要顺手改掉。
  - web 代码不能 import `desktop/` 下的任何文件。
- **overlay 镜像规则**：`overlay/` 下的路径就是它在暂存区里的路径。
  - web 里已有同路径文件的，算「覆盖」。必须在 `stage.config.mjs` 里登记 web 原文件的 sha256，没登记就构建失败，防止误覆盖。
  - web 里没有的，算「新增」。
- **依赖隔离**：`desktop/` 是独立的 pnpm 项目，安装一律用 `pnpm -C desktop install --ignore-workspace`。它不进根 workspace，也不进根锁文件，所以 Vercel 的安装不受影响。
- **可随时清理**：`.stage/`、`dist/` 和 `src-tauri/target/` 都是构建产物，已加进 gitignore，`pnpm -C desktop clean` 一次清掉。
- **命令**（P0、P1 落地）：

  | 命令 | 作用 |
  | --- | --- |
  | `pnpm -C desktop build:web` | 暂存区构建，并做产物断言、输出体积报告 |
  | `pnpm -C desktop dev` | 先构建，再在本机打开 Tauri 窗口（Mac 上只能冒烟） |
  | `pnpm -C desktop build:win` | 出 Windows NSIS 安装包。在 Windows 上就是 `tauri build`；在 Mac 上先本机 `build:web`，再把 `src-tauri/` 和 `.stage/out` 传到 `DESKTOP_WIN_HOST`（ssh 主机名）上编译，安装包取回 `dist/` |
  | `pnpm -C desktop clean` | 清理 `.stage/`、`dist/` 和 `target/` |

### 3.3 规则失效时怎么处理

桌面构建依赖以下 web 侧锚点。根目录 AGENTS.md 要补的那一小节，写的就是这张清单：

- 被覆盖文件的内容哈希；
- `layout.tsx` 里的 `<SpeedInsights />`；
- `next.config.js` 里 next-pwa 的那一行 `disable:`；
- `/noprecache/models/` 这个模型路径前缀，以及 `scripts/fetch-bg-models.mjs` 里 `MODELS` 的写法；
- 白板 `Whiteboard.tsx` 里的 `<Tldraw` 和 tldraw 样式 import；web 升级 tldraw 时，`desktop/` 里的 `@tldraw/assets` 要升到同一版本。

改动这些地方时桌面构建会报错，这是预期行为。按报错类型处理：

- **覆盖文件哈希不符**：用 `git log -p <文件>` 看 web 改了什么，把需要的改动同步进 overlay，再更新登记的哈希。
- **补丁锚点不符**：找到新锚点，更新补丁。如果锚点已经不存在，说明 web 结构变了，要重新评估这条补丁还需不需要。
- **模型映射不一致**：web 新增或重命名了模型，调整解析规则或映射。
- **第三方资源版本不一致**：web 升级了 tldraw，把 `desktop/package.json` 里的 `@tldraw/assets` 改成同一版本再装一次。

---

## 四、暂存区规则（`desktop/stage.config.mjs`）

### 4.1 排除（不复制）

| 路径 | 原因 |
| --- | --- |
| `src/app/api/`（generate Route Handler） | 静态导出不支持，桌面端也没有服务端 |
| [src/middleware.ts](../src/middleware.ts) | 只设置了 X-Frame-Options，而 [next.config.js](../next.config.js) 和 [vercel.json](../vercel.json) 里已经设过；静态导出不支持 middleware |
| [src/app/actions.ts](../src/app/actions.ts) | web-push 的 server action，没有任何调用方。静态导出一遇到 server action 就报 `ExportError`（已在 Next 15.2.8 源码中确认） |
| `public/noprecache/` 整个目录 | 里面全是 web 构建前生成的文件，不进 git。其中 `models/` 是 142MB 模型，改为运行时下载（第五节）；ffmpeg、ort、heic-to、harfbuzz、pdfjs、pdf-editor 这 6 份运行时由脚本在暂存区里重新生成（第二节），这样产物不受根目录 `public/` 里残留文件的影响 |
| `public/sw.js*`、`workbox-*`、`swe-worker-*`、`fallback-*` | PWA 历史构建留下的文件 |

### 4.2 覆盖

| 文件 | 桌面版行为 | 原因 |
| --- | --- | --- |
| [src/actions/navigation.ts](../src/actions/navigation.ts) | 改成普通函数：`goToToolHome()` 调用 `window.location.assign("/tool")` | 原版是 server action，[GoDashboard.tsx](../src/components/home/GoDashboard.tsx) 把它当 `<form action>` 用，静态导出会失败 |
| [src/lib/pdf-editor/fonts.ts](../src/lib/pdf-editor/fonts.ts) | PDF 编辑器的补字字体改读 Windows 自带的（第六节「系统字体」） | 随站点发布的字体约 39MB，打进安装包会超出体积目标 |

### 4.3 注入

新增 `src/desktop/DesktopBridge.tsx`，是一个 client 组件，渲染为 null。模块加载时它会装一个 fetch 守卫：**同源的 `/api/*` 请求立即返回 404**。

为什么需要这个守卫：已查 Tauri 源码（`crates/tauri/src/manager/mod.rs` 的 `get_asset`）确认，找不到的路径会依次回退到 `x.html`、`x/index.html`，最后回退到 `index.html`，并且**返回 200**，也不区分 HTTP 方法。这样一来，请求接口的代码（如笔记的 AI 生成 `/api/generate`）会拿到一个「成功」的 HTML、当成正常结果处理。守卫返回 404，模拟的正是「没有服务端」。（最初是为动图 WebP 转 GIF 加的，那个接口已在 2026-12-22 删除。）

同一个模块还隐藏了 WebView2 里「有接口、不能用」的 `Translator` / `LanguageDetector`（实测见第十一节），让本地翻译工具走它现成的「不支持」提示，而不是卡在「翻译中…」。

它还装了一个**拖放守卫**：拖动经过页面上没有拖放区接手的地方时（`dragover` / `drop` 冒泡到 window 时还没被 `preventDefault`），取消浏览器的默认处理，光标显示为禁止。原因见第六节「拖放」：壳把拖放交还 WebView2 之后，文件、链接、页面里的图片拖到没人接的地方，默认会把整个窗口导航过去，而应用没有地址栏和后退按钮。文字拖进文本框、文件拖到 `<input type="file">` 上是浏览器原生就接得住的，照常放行。守卫必须排在所有工具的拖放监听之后：React 的事件委托挂在 document 上，天然在 window 之前；工具自己挂在 window 上的监听，靠每次拖进窗口时把守卫重新挂到队尾来保证。

它还把 monaco 的加载地址改到本地：`loader.config({ paths: { vs } })`，`vs` 指向暂存区自带的 `/noprecache/monaco/<版本>/vs`（原因见 4.6）。`@monaco-editor/react` 和这里用的是同一个 `@monaco-editor/loader` 实例（pnpm 里只有 1.5.0 一份），所以配置能生效。

另新增 `src/desktop/tldraw-assets.ts`，用 `@tldraw/assets/selfHosted` 的 `getAssetUrls({ baseUrl })` 生成白板的本地资源地址，由 4.4 的补丁传给 `<Tldraw assetUrls>`。

两处的本地路径由 `build-web.mjs` 通过 `NEXT_PUBLIC_DESKTOP_*` 环境变量传进构建，版本号取自实际安装的包，不在代码里写死。

以后桌面端要加的其它前端行为（比如屏蔽默认右键菜单）也统一放在这个组件里。

### 4.4 补丁（精确锚点，命中次数必须等于预期值）

| 文件 | 替换 | 原因 |
| --- | --- | --- |
| [src/app/layout.tsx](../src/app/layout.tsx) | `SpeedInsights` 的 import 和 `<SpeedInsights />` 换成 `DesktopBridge` | 去掉 Vercel 测速脚本，同时拿到一个注入点 |
| `next.config.web.js`（根 [next.config.js](../next.config.js) 的副本） | `disable: process.env.NODE_ENV === 'development'` 改成 `disable: true` | 关掉 PWA：资源都在本地，service worker 没有用处 |
| 模型 URL：[bg-removal.ts](../src/lib/bg-removal.ts) ×2、[inpaint.ts](../src/lib/inpaint.ts)、[upscale-engine.ts](../src/lib/upscale-engine.ts) | `"/noprecache/models/<file>"` 换成远端完整 URL | 见第五节 |
| [Whiteboard.tsx](../src/components/tool/whiteboard/Whiteboard.tsx) | 在 tldraw 样式 import 后面加一行 import `desktopTldrawAssetUrls`；`<Tldraw` 换成 `<Tldraw assetUrls={desktopTldrawAssetUrls}` | 白板资源改读本地，见 4.6 |

### 4.5 桌面版 Next 配置（`overlay/next.config.js`）

先 `require('./next.config.web.js')`，再覆盖三项：`output: 'export'`、`images.unoptimized: true`，并删掉 `headers`。已在 Next 15.2.8 源码确认，导出模式下 `headers` 不生效，只会报警告。

### 4.6 已核实、无需处理

- **PWA 安装横幅**：[install-prompt.tsx](../src/components/pwa/install-prompt.tsx) 只在收到 `beforeinstallprompt` 时显示，WebView2 不会触发这个事件。
- **`next/image`**：代码里一处都没用，所以不受静态导出对默认 loader 的限制。
- **动态路由、`cookies()`、`headers()`**：都没有用到。
- **远程 CDN**（开工前复核时修正）：`src` 下的代码和 CSS 确实没有直接引用 CDN，但有两个库的**默认配置**会走 CDN，离线时工具直接不可用，所以要在桌面端处理：
  - **代码运行**：`@monaco-editor/react` 没配 `loader.config` 时，`@monaco-editor/loader@1.5.0` 默认从 `cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs` 加载，断网后编辑器一直停在骨架屏。处理见 4.3。
  - **白板**：tldraw 3.11 的图标、字体、翻译默认都从 `cdn.tldraw.com/3.11.1/` 取，断网后工具栏图标全部空白。处理见 4.3、4.4。
  - tesseract 仍按一、4 处理，不在本期范围。

---

## 五、模型按需下载：只换 URL，不写新下载器

- **现有逻辑直接复用**：web 里的 `fetchModel`（[bg-removal.ts](../src/lib/bg-removal.ts) 里的实现，inpaint 和 upscale 的结构相同）已经做到「先查 Cache Storage，未命中再带进度下载，下完写回缓存」。桌面端只要把 URL 指向远端，首次使用时会显示下载进度，之后离线也能用。页面上现有的「清理缓存」入口照常可用。
- **映射不另外维护**：「文件名 → 远端路径」直接从 [scripts/fetch-bg-models.mjs](../scripts/fetch-bg-models.mjs) 的 `MODELS` 里解析。两个方向都校验：源码里的每个 `/noprecache/models/<file>` 都必须有映射，每条映射也都必须被用到，任何一边对不上就让构建失败。
- **下载源**：沿用 web 脚本里的同名变量 `BG_MODEL_BASE_URL`，默认值是 `https://huggingface.co`。要换源，构建时设置这个变量即可，前提是镜像保持 HF 的路径结构并开启 CORS。
- **产物断言**：构建产物里不能再出现 `/noprecache/models/`。一旦漏掉，Tauri 会返回 200 的 `index.html`，它会被当成模型写进 Cache Storage，之后一直加载失败，只能手动清缓存才能恢复。

---

## 六、Tauri 壳

**配置（`tauri.conf.json`）**

- **构建**：`build.frontendDist` 设为 `"../.stage/out"`；`beforeBuildCommand` 和 `beforeDevCommand` 都执行 `node scripts/build-web.mjs`，其中 dev 那条要设 `wait: true`。
- **安装包**：`bundle.targets` 设为 `["nsis"]`；`nsis.installMode` 设为 `"currentUser"`，安装不需要管理员权限；`nsis.languages` 设为 `["SimpChinese"]`。
- **WebView2**：`webviewInstallMode` 用默认的 downloadBootstrapper，只有机器上没有 WebView2 时才联网下载。给内网或离线用户打包时，可以换成 `embedBootstrapper`（安装包多约 1.8MB）或 `offlineInstaller`（多约 127MB）。
- **版本号**：`version` 读 `desktop/package.json`，桌面端和 web 的版本号互不影响。
- **名称和标识**：`productName`、`identifier` 见第九节。

**Rust 侧只负责创建主窗口和导航策略**。用到的 `on_navigation`、`on_new_window` 两个 API 已在 Tauri 源码中确认存在，具体 API 名以开工时锁定的版本为准。

| 场景 | 例子 | 处理 |
| --- | --- | --- |
| 外部 http(s) 链接 | EXIF 页的 OSM 链接（[image-exif](../src/app/tool/image-exif/page.tsx)） | 交给系统浏览器打开（`tauri-plugin-opener`），应用内不跳转 |
| 同源页面新开窗口 | 录屏页里的 `window.open("/tool/video-transcoder")`（[screen-recorder](../src/app/tool/screen-recorder/page.tsx)） | 新建一个 Tauri 窗口。WebView2 默认弹出的窗口很可能不走 Tauri 的资源处理，页面会打不开（P4 验证） |
| `about:blank` 弹窗 | Markdown 导出 PDF：先 `document.write` 再调起打印（[markdown-converter](../src/app/tool/markdown-converter/page.tsx)） | 放行 |
| 本地文件（`file:`） | 照片拖到页面上没有拖放区的地方，WebView2 默认把窗口导航到 `file:///…` | 拒绝，页面不动（见下方「拖放」） |

**拖放**：建窗口时调用 `disable_drag_drop_handler()`，关掉 Tauri 的原生拖放，交还 WebView2 处理。Tauri 默认开着它：wry 会对 WebView2 调 `SetAllowExternalDrop(false)`，再在窗口上挂自己的 `IDropTarget`，拖进来的文件只变成 Rust 侧带本地路径的 `DragDrop` 事件。前端不用 Tauri JS API，这些事件没人接，页面又收不到 `drop`，于是四十多个带拖放区的工具在桌面端都拖不进文件，页面内的 HTML5 拖拽（如 css-effects 的阴影层排序）也会失效。web 工具读的是 `dataTransfer.files`，用不着本地路径；交还 WebView2 之后行为和 Chrome 一致，web 代码不用改。

交还之后要防误拖：文件拖到没有拖放区的地方，WebView2 默认会把整个窗口导航到这个文件，应用没有后退按钮，手上的编辑也丢了。前端由 DesktopBridge 的拖放守卫拦住（4.3）；壳再兜一层底，`file:` 导航一律拒绝（应用自己从不导航到本地文件），守卫还没装好的启动瞬间也不会被拖走。

**安全面**：前端不用任何 Tauri JS API，`withGlobalTauri` 设为 false，capabilities 只保留 `core:default`，尽量少暴露 IPC。CSP 和 web 版一致，暂时不设。

**系统字体**：PDF 编辑器改字时要把字形写进文档，得拿到字体文件本身。安装包不带字体，壳注册一个 `system-font` 协议（`src-tauri/src/system_fonts.rs`）把 Windows 自带的交给页面，不需要开 IPC：

- 根路径返回本机装了哪些，`/<文件名>` 返回内容。只认代码里写明的二十来个文件名，页面没法借它读别的文件。
- TTC（雅黑、宋体）在壳里拆成单个字体再给：PDFium 的字体回调不认字体集合。
- 选哪款由前端定（`overlay/src/lib/pdf-editor/fonts.ts`）：有思源用思源，没有用微软雅黑、宋体。两边的文件清单要一致。
- 没有用 Chromium 的 Local Font Access：它要弹授权框，而且只能在用户操作时调用，缺字补字发生在 Worker 里。

**下载**：文件直接存进「下载」文件夹，这和 Chrome 的默认行为一样。原生「另存为」对话框不在本期范围内。

桌面版没有浏览器的下载栏，PDF 拆分这类工具导出后用户不知道文件去了哪里，所以壳用 `on_download` 接管下载（2026-12-17）：

- **保存**：位置仍是 WebView2 给的默认路径；目标已有同名文件时改成「名称 (1).扩展名」，不覆盖用户已有的文件。接管后 wry 会把下载标为已处理，WebView2 自带的下载浮窗不再出现。
- **提示**：保存结束后壳往页面里 `eval` 一段脚本，调用 DesktopBridge 装好的 `window.__tmDesktopDownload`，用 sonner 弹出「已保存：文件名」和「保存位置：文件夹」；失败时弹错误提示。页面没装好这个函数时什么也不做。
- **打开文件夹**：提示上的按钮调用同源的 `window.open("/__desktop/reveal-download?id=…")`，`on_new_window` 认出这个路径后拒绝开窗、在资源管理器里定位文件（文件已被移走时打开原文件夹）。这相当于一条很窄的前端→壳通道，没有为此开 IPC：页面只能传序号，壳只认本次运行里自己存下的文件，定位不了任意路径。

---

## 七、分阶段实施

| 阶段 | 内容 | 前置条件 | 通过标准 |
| --- | --- | --- | --- |
| P0 约束先行 | 写 `desktop/AGENTS.md`；根 AGENTS.md 加「桌面端」小节；根 tsconfig 加 exclude；新建 `desktop/.gitignore`、`package.json`、`tsconfig.json` | 无 | 根目录 `npx tsc --noEmit` 通过 |
| P1 暂存区静态导出 | 写 `stage.config.mjs`、`scripts/build-web.mjs` 和 overlay 文件，跑通 `next build` 静态导出。**导出报错只能靠暂存区规则解决** | 只需要 Node | 8.1、8.2 全部通过 |
| P2 Tauri 壳 | 在 `desktop/` 内安装 `@tauri-apps/cli`；搭 src-tauri 脚手架、写配置、从 `public/icons/` 生成图标、实现导航策略 | Rust 工具链（Mac 上已有） | Mac 上 `pnpm -C desktop dev` 冒烟通过。Mac 用的是 WKWebView，只能冒烟，不能算验收 |
| P3 Windows 安装包 | 产出 NSIS 安装包，记录体积 | 构建路线已定为 Windows 构建机 151（第九节第 3 条），不需要装交叉编译依赖 | 安装包不超过 30MB |
| P4 Windows 验收 | 按 8.3 逐项验收，修复一律只在 `desktop/` 内完成 | Windows 10/11 实机或虚拟机（151 本身是 Win10） | 清单全部通过，或者列出已知问题并经你确认 |

---

## 八、验收方式

### 8.1 web 不受影响

- `git status`：根目录只有 `tsconfig.json`、`AGENTS.md` 两处修改，外加新增的 `desktop/`。
- 根目录 `npx tsc --noEmit` 通过，`npx biome check <改动文件>` 通过。
- 根目录 `pnpm build` 通过。它会覆盖根目录的 `.next`，跑之前先停掉 dev server。
- 没有 `desktop/node_modules` 时（等同于 Vercel 的环境），web 构建照样通过。

### 8.2 桌面构建

- `pnpm -C desktop build:web`：每条规则都按预期命中，产物断言通过（没有 `/noprecache/models/`；ffmpeg、ort、heic、harfbuzz、pdfjs、pdf-editor 运行时和 monaco、tldraw 资源齐全；`src/app` 下的每个页面都导出了对应的 html），并输出体积报告。
- `npx tsc -p desktop/tsconfig.json --noEmit` 通过。
- **CSS 完整性抽查**：Tailwind v4 以 cwd（也就是暂存区）为起点自动扫描，而暂存区在 gitignore 里，所以要抽查几个只有某个工具才用到的类名是否进了 CSS。如果缺了，就加一条补丁，在暂存区的 `globals.css` 里显式写 `@source`。

### 8.3 Windows 验收清单

1. **安装与卸载**：安装包体积；不需要管理员权限；安装界面是中文；卸载时可以选择删除数据。
2. **路由**：首页和工具页来回跳转；按 F5 刷新后仍停在当前页；工作台浮窗（用 iframe 加载 `?bare=1`）正常。
3. **WASM 与 worker**：音频剪辑（ffmpeg）、HEIC 转换、字体子集（harfbuzz）、PDF（pdfjs）、代码运行（monaco）、SVG 描摹（vtracer）都能用。
4. **模型工具**：抠图（WebGPU，以及 WASM 回退）、去水印、超分都能用；首次下载有进度；断网重启后能命中缓存。
5. **导出**：文件落到「下载」文件夹，同名不覆盖；中文文件名的 ZIP 正常；保存后弹出文件名和保存位置，「打开文件夹」能在资源管理器里选中文件（资源管理器是原生 UI，人工确认）。
6. **权限**：剪贴板读图、录屏（getDisplayMedia）的授权弹窗能正常授权。
7. **持久化**：看板、笔记等 IndexedDB 数据重启后还在。
8. **链接与窗口**：OSM 链接在系统浏览器打开；录屏页能打开转码工具；Markdown 导出 PDF 能正常打印。
9. **降级路径**：
   - 动图 WebP 转 GIF 走客户端路径，产出的 GIF 正确，说明 fetch 守卫生效；
   - 编辑器插图走本地；
   - 本地翻译显示「不支持」，而不是报错；
   - OCR 联网时可用。
10. **离线**：断网后，纯本地工具全部可用。
11. **拖放**：从资源管理器把照片拖到工程记录水印窗口的任意位置都能添加；在没有拖放区的页面上，光标显示禁止，松手后窗口不跳转；css-effects 的阴影层能拖拽排序。自动化部分见 `verify/run.mjs` 的 `dragDrop`，从资源管理器拖入要人工确认（CDP 绕过了系统拖放层）。

---

## 九、待确认决策（先按默认值做，随时可改）

1. **名称和标识**：默认名称 `Tools Master`（沿用站点 metadata），identifier 为 `com.toolsmaster.desktop`。**首个正式版发布之前必须定下来**：identifier 决定用户数据存在哪个目录，发布后再改，用户已有的本地数据就找不到了。
2. **模型下载源**：默认用 Hugging Face，**国内基本访问不了**。正式分发前应换成你自己的对象存储：按 HF 的路径结构镜像这 4 个文件并开启 CORS，构建时设置 `BG_MODEL_BASE_URL`。
3. **构建路线**（2026-09-29 已定）：用 Windows 构建机 151（Win10 x64）原生编译，不在 Mac 上交叉编译。前端静态导出和平台无关，在 Mac 上做；只有 Rust 壳和 NSIS 打包交给 151。151 上已有 MSVC Rust 工具链、VS 2022 BuildTools、Node、pnpm、WebView2，Tauri 的 NSIS 工具也已缓存在 `%LOCALAPPDATA%\tauri`，所以**原方案里的 cargo-xwin、llvm、nsis 都不用装**。Tauri 官方也把「非 Windows 上打 NSIS」标为实验性，原生构建更可靠。
4. **Windows 验收环境**：同样用 151。WebView2 相关的行为只能在 Windows 上验证。

---

## 十、明确不做（本期）

- **代码签名**：不签名的话，安装时会被 SmartScreen 拦下（提示「Windows 已保护你的电脑」）。对外分发前再单独决定。
- **体验增强**：自动更新、原生「另存为」对话框、记住窗口位置和大小、单实例运行。
- **ORT 多线程**：Tauri 可以加 COOP/COEP 头开启跨源隔离，但 web 端把 `numThreads = 1` 写死了（见 [upscale-runtime.ts](../src/lib/upscale-runtime.ts)）。不改 web 代码就没有收益，所以单独提。
- **OCR 离线化**：需要自己托管 tesseract 的 worker、核心和语言包。
- **本地翻译的替代方案**。
- **发布流水线**：GitHub Actions 发布流程（属于 CI 配置）；让 Vercel 跳过只改 `desktop/` 的提交（目前这类提交也会触发一次部署，但产物不变）。

---

## 十一、实施记录

按时间顺序记录实施中对方案的修正和实测结论。正文已经同步改过，这里只说改了什么、为什么。

### 2026-09-29 开工前复核

- **锁定 Tauri 2.11**：crate `tauri` 2.11.6、`tauri-build` 2.6.3、`tauri-plugin-opener` 2.5.5，CLI `@tauri-apps/cli` 2.11.5。2.12.0 在 2026-09-26 才发布，不满足本机 `.npmrc` 里 `min-release-age=7` 的要求，所以不用。第六节用到的 `on_navigation`、`on_new_window`（返回 `NewWindowResponse::{Allow, Create, Deny}`）已在 2.11.6 源码中确认。
- **构建路线改为 Windows 构建机 151**：原方案要在 Mac 上装 cargo-xwin、llvm、nsis 三个全局依赖。151 上工具链齐全，改走原生构建后这三个都不用装（第九节第 3 条）。
- **新窗口策略按调用方的实际用法定**：录屏页的 `window.open` 带了 `noopener`，不需要拿回窗口句柄，所以同源链接的处理是拒绝原请求、另开一个独立的 Tauri 窗口，不用 `NewWindowResponse::Create`（后者要求新窗口和原窗口共享 WebView2 环境）。Markdown 导出 PDF 要往弹窗里 `document.write`，必须保留 opener 关系，所以 `about:blank` 放行（`Allow`）。
- **补上两个隐性 CDN 依赖**：monaco 和 tldraw 的默认配置都走 CDN（4.6），原方案漏了。两处都能在 `desktop/` 内解决，不用改 web 代码（4.3、4.4）。
- **`public/noprecache/` 整个不复制**：原方案只排除 `models/`。其余 4 份运行时本来就是生成物，改为在暂存区里重新生成，产物不再依赖根目录 `public/` 的状态（4.1）。

### 2026-09-29 P1、P2 实测

- **Tailwind 扫描**：方案 8.2 担心的「暂存区在 gitignore 里，Tailwind 会整个跳过」在 Tailwind 4.0.17 上不成立：扫描的起点就是暂存区本身，上层的 gitignore 不会把它挡掉。真正的偏差相反：暂存区里没有 web 根目录那份 `.gitignore`，`public/noprecache/` 下的 monaco、tldraw、ffmpeg 等第三方文本也被扫了进去（候选类名从 2.2 万涨到 12 万）。现在构建时生成 `.stage/.gitignore`，让扫描范围和 web 一致。另外每次构建写一个随机哨兵类名并断言它进了 CSS，用来证明这次构建确实扫了暂存区。哨兵必须写成字符串字面量，因为紧挨着全角冒号时 Tailwind 提取不出任意属性类。
- **模块解析要和 web 一致**：web 里有几处没在 package.json 声明、靠 pnpm 隐藏提升才解析得到的依赖（如 `novel-editor` 引的 `katex/dist/katex.min.css`）。web 的 `pnpm build` 经由 `node_modules/.bin/next` 垫片启动，垫片会导出含 `node_modules/.pnpm/node_modules` 的 `NODE_PATH`，Next 再把它加进 webpack 的解析路径。所以桌面构建也必须经同一个垫片启动 next，不能直接 `node next/dist/bin/next`。
- **Tauri 内部 crate 要一起锁**：只锁 `tauri = "=2.11.6"` 不够。它用 `^` 依赖 `tauri-runtime`、`tauri-utils` 等内部 crate，cargo 会配上 2.12 那一代，而内部 crate 跨小版本不兼容，tauri 自身就编译不过。现在 `Cargo.toml` 里显式约束了这几个内部 crate（注释写的是「只为锁版本」），升级 Tauri 时要一起改。
- **opener 插件默认注入的点击拦截脚本要关掉**：`tauri-plugin-opener` 默认会注入一段 JS，拦截 `target="_blank"` 的 http(s) 链接，先 `preventDefault` 再通过 IPC 打开。前端没有开放 IPC 权限，结果就是链接点了没反应，同源的 `_blank` 链接也会被它拦下。现在用 `open_js_links_on_click(false)` 关掉，外链统一由 Rust 侧的导航回调处理。
- **wry 不设 new-window 回调就拒绝所有 `window.open`**：wry 0.55 的 Windows 实现里，没有回调时直接 `SetHandled(true)`。所以第六节的 `on_new_window` 是必需的，不是可选的增强。
- **体积**：暂存区产物原始 102MB，按 Tauri 嵌入资源时用的 brotli q9 实测压缩后是 25.3MB，加上壳，安装包会贴近 30MB 的上限。所以把 web 的历史遗留 `public/monaco-editor-workers/`（7MB，源码无引用）也排除掉了（4.1）。
- **体积（2026-12-31 复测）**：加上 PDF 编辑器和 pdfjs 资源后，产物原始 104.6MB，brotli q9 压缩后 28.4MB。PDF 编辑器用的 `pdfium.wasm` 占其中 1.8MB（原始 4.4MB）；补字字体没有打进来（第六节「系统字体」）。

### 2026-09-29 P3 构建机实测

- **151 的外网极慢，Rust 依赖改为随包上传**：在 151 上，无论经本机代理、直连 crates.io，还是走清华、rsproxy 镜像，每个 HTTP 请求都要二十多秒（下载单个 crate 22 秒；每建一个 SSH 会话也要约 20 秒，很可能是同一个原因）。首次在线拉取 470 个 crate 的索引和源码要近一小时。所以 `build:win` 改为在发起构建的机器上执行 `cargo vendor --locked`（本机 22 秒），把依赖源码压缩后（78MB）经局域网传过去，同时生成 `.cargo/config.toml`，让构建机只用 vendor、离线编译。vendor 按 `Cargo.lock` 的哈希缓存在构建机上，锁文件不变就不重传。
- **151 上启动任何非系统程序都要固定多等约 20 秒**：`cmd` 只要 39ms，但 node、git（已签名）和 rustc、cargo（未签名）每次启动都是 20.3 秒左右，SSH 每建一个会话也是 20 秒。进程创建本身不慢，PATH 里也没有网络路径，更像是安全软件在做云端查询，而外网慢导致每次都等到超时。这是机器环境问题，没有去改它的安全配置。影响有两点：tauri CLI 构建前会调两次 `cargo metadata`，每次约 3 分钟；首次全量编译时每个 rustc 进程也要多等 20 秒。之后的增量构建只重编少数几个 crate，受的影响小得多。

### 2026-09-29 P4 验收环境实测

- **151 上的 WebView2 已损坏**：「已安装程序」里登记着 Microsoft Edge 和 WebView2 Runtime 150.0.4078.48，但两者的程序目录都已被删掉（默认浏览器是 Firefox，像是用过只删文件的「卸载 Edge」脚本）。我们的安装包用 `downloadBootstrapper` 模式，按注册表判断运行时「已安装」就跳过了，应用启动后拿不到 WebView2，窗口出不来。验收时没有修复这台共享机器的系统组件，而是把微软官方的**固定版本运行时**（150.0.4078.105，免安装）解压到验收目录，只在启动应用时用 `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` 指过去。它和常青版是同一个内核，验收结果有代表性。这个现象同时是一条真实风险，记入第十二节的已知问题。
- **验收要用专门的构建打开 CDP 端口**：WebView2 150 起，宿主进程提权时（151 上是内置 Administrator）会丢弃 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`；而且 wry 总会经 API 设置自己的启动参数，并且 API 参数优先，注册表策略同样不生效。所以壳加了一个默认关闭的 Cargo feature `verify-cdp`，经 API 带上 `--remote-debugging-port=9222`。`pnpm -C desktop build:win --verify` 产出 `dist/tools-master-verify.exe`，只用于自动化验收，不能分发。它的 identifier、数据目录和正式版相同，持久化类的验收照样成立。
- **编辑器插图的覆盖版原本有时序 bug**：P4 实测发现，4.2 原来的写法「`onUpload` 直接 resolve 这个 File」会让图片插不进去。novel 在 `onUpload` 兑现后才把占位符换成图片，而占位符要等它自己的 FileReader 读完才插入；立即 resolve 时 `then` 一定先执行，找不到占位符，图片就被丢掉了（web 版要等网络返回，碰不到）。现在覆盖版自己读出 data URL，并让出一个宏任务后再 resolve。
- **本地翻译在 WebView2 里会卡死**：WebView2 150 暴露了 `Translator`、`LanguageDetector` 接口，但 `Translator.availability` 对 en→zh、en→ja 都是 `unavailable`，`LanguageDetector.create()` 永远不返回。工具只按「接口在不在」判断，于是默认的自动检测一直停在「翻译中…」。DesktopBridge 把这两个接口藏了起来，工具走它现成的「不支持」提示（4.3）。

### 2026-10-13 拖放交还 WebView2

- **现象**：桌面端所有工具都拖不进文件（在工程记录水印上发现），web 版正常。
- **原因**：原方案漏了 Tauri 的原生拖放。它默认开启，wry 0.55.1（`src/webview2/mod.rs`）会对 WebView2 调 `SetAllowExternalDrop(false)`，再用 `RevokeDragDrop` / `RegisterDragDrop` 换上自己的 `IDropTarget`，页面收不到任何拖放事件。源码里带 `onDrop` 的文件有 42 个，全部受影响。
- **改法**：壳关掉原生拖放，并拒绝 `file:` 导航（第六节「拖放」）；DesktopBridge 加拖放守卫（4.3）；8.3 加第 11 项。没有走「保留原生拖放、经 IPC 把路径传给前端」的路子：那要开 IPC、还得在前端把路径还原成 File，而工具要的本来就是 `dataTransfer.files`。
- **同时发现的 web 侧问题**：工程记录水印的拖放区本身只有约 1/3 的概率接得住（Chrome 实测 3/12）。拖到预览框上时弹出的遮罩会成为新的命中目标，预览框随即收到 dragleave、遮罩消失，如此往复；而目标切换的那一拍浏览器只发 dragenter，没人取消就算「没人接」。按需求改成了整窗接收（根目录 AGENTS.md「文件拖入」、`src/hooks/use-file-drop.ts`），这个问题一并消失（18/18）。这是 web 代码的改动，web 版同样受益。随后其余带拖放区的工具也都改成了整窗接收（连同工程记录水印共 42 处 `useFileDrop`；css-effects 的阴影层排序是页面内拖拽，不涉及文件，没动）：工作台里只接本浮窗，处理中照样接住、只提示「完成后再拖入」。

---

## 十二、P4 验收结果与已知问题（2026-09-29）

验收在 151（Windows 10 19045，GTX 1660 Ti）上进行。原生 UI（安装和卸载向导、错误对话框）通过会话里的窗口文字核对；页面行为通过验收构建（`--verify`，见第十一节）经 CDP 自动化，脚本覆盖了 8.3 里能自动化的全部项目。

| 8.3 | 结果 | 依据 |
| --- | --- | --- |
| 1 安装与卸载 | 通过 | 最终安装包 25.3MB（`tools-master.exe` 27.2MB，前端资源以 brotli 压缩后嵌在里面）。安装包清单是 `asInvoker`，NSIS 为 `currentUser`（`RequestExecutionLevel user`），静默安装到 `%LOCALAPPDATA%\Tools Master`、卸载信息写在 HKCU，不需要管理员权限。安装向导是中文（「欢迎使用 Tools Master 安装程序」「下一步(N) >」），没有语言选择。卸载确认页有「删除应用程序数据」复选框：实际点着卸载向导走了一遍，勾选后安装目录、数据目录 `%LOCALAPPDATA%\com.toolsmaster.desktop` 和卸载注册表项都被删掉；不勾选（静默卸载）时数据目录保留 |
| 2 路由 | 通过 | 首页「进入工具」、页头「Tools」（桌面覆盖版 GoDashboard）、工具卡片（客户端路由跳转），F5 刷新后仍停在当前页。工作台浮窗以 iframe 加载 `/tool/whiteboard?bare=1`，里面没有侧边栏 |
| 3 WASM 与 worker | 通过 | 音频剪辑（ffmpeg）导出 mp3；HEIC 解码出 640×480；字体子集化省 58%；pdfjs 渲染出 3 页缩略图；代码运行时 monaco 本地请求 5 个、jsdelivr 请求 0 个，能跑出结果；vtracer 生成了路径 |
| 4 模型工具 | 通过 | 抠图走 WebGPU（NVIDIA），首次下载有逐步进度（212.9 KB → 42.35 MB）；关掉 WebGPU 后走 WASM 回退；去水印、AI 超分（webgpu）都能用；重启后断网，抠图命中 Cache Storage |
| 5 导出 | 通过 | 文件都存进了「下载」文件夹，中文文件名正常（`tone-01-片段 1.mp3`、`HEIC转换.zip`）；中文名 ZIP 里的 `中文名-说明.txt` 带 UTF-8 标志位，内容正确 |
| 6 权限 | 需人工确认 | 剪贴板读权限状态为 `prompt`（会弹 WebView2 默认授权框）。授权框和录屏的屏幕选择器都是原生 UI，CDP 看不到，要在 Windows 桌面上点一次确认 |
| 7 持久化 | 通过 | 看板（`kanban-db`）和笔记（Dexie `noteAppDB`）写入后重启应用，数据还在，页面上也能看到 |
| 8 链接与窗口 | 通过（打印对话框需人工看一眼） | OSM 链接点击后应用内不跳转、不开窗口，系统默认浏览器（151 上是 Firefox）被拉起；录屏页同款的 `window.open("/tool/video-transcoder")` 另开了一个应用窗口，并正常渲染；Markdown「导出 PDF」的弹窗有内容，也调起了 `print()` |
| 9 降级路径 | 通过，另有 2 个已知问题 | fetch 守卫让 `/api/*` 立即返回 404，动图 WebP 转 GIF 走了客户端路径（见已知问题 1）；编辑器插图以 data URL 本地插入（见已知问题 2）；本地翻译显示「不支持」；OCR 联网时 1~3 秒识别出文字 |
| 10 离线 | 通过 | 用 CDP 让所有非 `tauri.localhost` 的请求都以断网失败：JSON 格式化、代码运行、白板、HEIC 转换正常，抠图命中模型缓存，只有测试自己的外网探测被拦下 |

### 已知问题（建议本期接受，不阻塞发布）

1. **动图 WebP 转 GIF 只保留首帧**（2026-12-22 已在 web 端修复：改为前端逐帧解码，两端都保留全部帧）：桌面端没有服务端，走的是 web 现有的客户端降级路径。这条路径用 `<img>` 只画了一帧，产出的是合法 GIF89a，但只有 1 帧。要修得改 web 代码（比如改用 WebCodecs 的 `ImageDecoder` 逐帧解码，WebView2 和 Chrome 都支持），web 端走降级路径时也会受益。按隔离红线单独提出，桌面端不绕开。
2. **全新的空笔记里，第一次粘贴图片没有效果**：新建笔记的文档是完全空的（连段落都没有），novel 的上传占位这时插不进去；先输入任意一个字就正常。这是 web 端和 novel 本来就有的行为，与桌面端无关，同样单独提出。
3. **WebView2 文件被删、注册表还在的机器**（151 就是这种情况）：安装程序按注册表判断运行时已装，会跳过安装；应用启动时弹出 Tauri 自带的英文提示「Could not find the WebView2 Runtime. Make sure it is installed or download it from …」，附带微软的下载链接，用户照着装上即可。要彻底避开，只能用 `fixedRuntime` 模式把运行时打进安装包（多约 190MB），本期不采用。
4. **需要在 Windows 桌面上人工确认的三处原生 UI**：剪贴板授权框、录屏的屏幕选择器、打印对话框。自动化已经确认它们会被调起（权限状态为 `prompt`，`print()` 被调用），但弹窗本身要人看。

复跑方式见 [desktop/AGENTS.md](../desktop/AGENTS.md)「Windows 验收」：`desktop/verify/` 里的脚本覆盖了上表除人工项以外的全部内容，以后每次改桌面端都可以在构建机上重跑一遍。
