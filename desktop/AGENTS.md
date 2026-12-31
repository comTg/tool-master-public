# desktop/AGENTS.md · 桌面端（Windows）打包规范

`desktop/` 把 web 版打成 Windows 安装包（Tauri 2 + Next 静态导出）。方案与决策记录见 [docs/desktop-tauri-plan.md](../docs/desktop-tauri-plan.md)，web 侧规范见根目录 [AGENTS.md](../AGENTS.md)。**在 `desktop/` 下动手前先读本文件。**

## 隔离红线

- **桌面端不改 web 源码。** 只能改 web 代码才能解决的问题，先单独提出来，不要顺手改掉。
- **web 代码不能 import `desktop/` 下的任何文件。** 根 `tsconfig.json` 的 `exclude` 里有 `"desktop"`，不能删。
- **`desktop/` 是独立的 pnpm 项目**：安装一律 `pnpm -C desktop install --ignore-workspace`，不进根 workspace，也不进根锁文件，Vercel 的安装因此不受影响。
- **不复制 `.env*`**：复制清单里没有它，桌面包里不能带进任何服务端密钥。

## 目录约定

| 路径 | 放什么 |
| --- | --- |
| `stage.config.mjs` | 暂存区的全部规则：复制清单、排除、覆盖登记、补丁、模型映射、第三方资源。**要改桌面端行为只改这里** |
| `scripts/build-web.mjs` | 执行规则、跑 `next build`、做产物断言、输出体积报告。只用 Node 内置模块，兼容 Node 18 |
| `scripts/build-win.mjs` | 出 Windows 安装包（本机是 Windows 就直接 `tauri build`，否则经 SSH 交给构建机） |
| `scripts/clean.mjs` | 清理构建产物 |
| `verify/` | Windows 验收脚本（方案 8.3、第十二节）：经 SSH 在构建机上安装 / 启动应用，经 CDP 自动跑验收项。只放脚本和小体积素材，不放结果；结果和截图写进系统临时目录 |
| `overlay/` | 路径就是它在暂存区里的路径（镜像规则见下） |
| `overlay/src/desktop/` | 桌面端新增的前端模块。桌面专属的前端行为统一放进 `DesktopBridge.tsx` |
| `src-tauri/` | Tauri 壳。Rust 侧负责窗口、导航和正式版更新，前端不用任何 Tauri JS API |
| `.stage/`、`dist/`、`src-tauri/target/`、`src-tauri/gen/` | 构建产物，已 gitignore，随时可删 |

命名：overlay 里新增的文件用 kebab-case（组件文件沿用 web 的 PascalCase）；构建产物目录不要放任何手写文件。

## 规则怎么登记（都在 `stage.config.mjs`）

- **覆盖**：`overlay/` 下的文件在暂存区里已有同路径文件（即 web 里有），就是覆盖。必须在 `overrides` 里登记 web 原文件的 sha256，否则构建失败。web 改了原文件导致哈希不符时：`git log -p <文件>` 看 web 改了什么，把需要的改动同步进 overlay，再更新哈希。
- **新增**：暂存区里没有同路径文件，就是新增，不用登记。web 以后在同路径加了文件，会自动变成「未登记的覆盖」而报错，这是预期行为。
- **补丁**：`patches` 里每条写明文件、原文锚点、替换内容和**预期命中次数**，次数不对就失败。锚点要选 web 里足够独特的原文，别选会随手改动的注释。
- **排除**：`exclude` 用相对 web 根目录的路径前缀或 `*` 通配（只匹配单段）。新增排除项要在方案文档 4.1 写明原因。
- **模型映射**：从 `scripts/fetch-bg-models.mjs` 的 `MODELS` 解析，不另外维护。源码里每个 `/noprecache/models/<file>` 都要有映射，每条映射也都要被用到。
- **第三方资源**：`vendorAssets` 里的包会被复制进 `.stage/public/noprecache/`，本地路径经 `NEXT_PUBLIC_DESKTOP_*` 环境变量传进构建，不在代码里写死版本号。

规则失效时的处理见方案文档 3.3，桌面构建依赖的 web 侧锚点清单也在那里（根 AGENTS.md 的「桌面端」小节是同一份清单）。

## 壳（src-tauri）的约定

- **前端不用任何 Tauri JS API**：`withGlobalTauri` 为 false，capabilities 只有 `core:default`。要加前端能调的原生能力，先在方案里说明为什么要开 IPC。
- **导航策略只在 Rust 侧**（`src/lib.rs`）：外部 http(s) 交给系统浏览器，同源 `window.open` 另开应用窗口，`about:blank` 放行，`file:` 拒绝。不要打开 opener 插件的 `open_js_links_on_click`，它注入的脚本会拦掉链接点击，而前端没有 IPC 权限，结果是链接点了没反应。
- **`on_new_window` 不能删**：wry 在没有这个回调时会拒绝所有 `window.open`（Markdown 导出 PDF、录屏跳转码都会失效）。下载提示的「打开文件夹」也走它（同源路径 `/__desktop/reveal-download`）。
- **`on_download` 负责下载提示**：接管后 WebView2 自带的下载浮窗不再出现，保存位置只靠壳注入、DesktopBridge 弹出的提示告诉用户；删掉它用户就又不知道文件存到哪了（方案第六节「下载」）。
- **`disable_drag_drop_handler()` 不能删**：Tauri 默认的原生拖放会截走 WebView2 的拖放，拖进来的文件只变成 Rust 侧事件，各工具的拖放区全部失效。交还 WebView2 之后，误拖到别处的兜底有两层：前端是 DesktopBridge 的拖放守卫，壳里是拒绝 `file:` 导航（方案第六节「拖放」）。
- **`system-font` 协议只读白名单里的系统字体**（`src/system_fonts.rs`，方案第六节「系统字体」）：加字体时同时改它的 `FONTS` 和 `overlay/src/lib/pdf-editor/fonts.ts`，不要改成接受任意路径。改完跑 `cargo test --lib`。
- **「应用自身页面」的判定要包括 dev 服务器**：`tauri dev` 没配 devUrl 时会起一个内置静态服务器（127.0.0.1:1430），它的 origin 只在 `cfg!(dev)` 下算应用自身，否则开发时主窗口一加载就被当成外链拦掉。
- **Tauri 版本整代一起升**：`Cargo.toml` 里带「只为锁版本」注释的内部 crate（runtime、utils、macros、codegen、plugin）要和 `tauri` 同一代，`@tauri-apps/cli` 也跟着同一个小版本。只升 `tauri` 会编译失败。
- **正式版更新由 Rust 侧处理**：仅签名发版时启用 `github-updater`；本地与验收构建不检查更新。GitHub Actions、密钥设置和发布步骤见 [Windows 桌面版发版指南](../docs/desktop-release.md)。
- **发布后不能改的两样**：`identifier`（决定 `%LOCALAPPDATA%\<identifier>` 数据目录）和页面 origin（Windows 上是 `http://tauri.localhost`，别打开 `useHttpsScheme`）。两者任一变化，用户已有的看板、笔记、模型缓存都会「消失」。

## 命令

| 命令 | 作用 |
| --- | --- |
| `pnpm -C desktop install --ignore-workspace` | 安装桌面端依赖 |
| `pnpm -C desktop build:web` | 暂存区构建 + 产物断言 + 体积报告，产物在 `.stage/out` |
| `pnpm -C desktop dev` | 先 `build:web`，再在本机打开 Tauri 窗口（Mac 上只能冒烟，WKWebView 不代表 WebView2） |
| `pnpm -C desktop build:win` | 出 Windows NSIS 安装包，放在 `dist/` |
| `pnpm -C desktop clean` | 删掉 `.stage/`、`dist/`、`src-tauri/target/` |

`build:win` 在非 Windows 机器上要设置：

- `DESKTOP_WIN_HOST`：Windows 构建机的 ssh 主机名（写在 `~/.ssh/config` 里，要能免密登录）。
- `DESKTOP_WIN_DIR`（可选）：构建机上的工作目录，默认是远端用户主目录下的 `tool-master-desktop`。
- `BG_MODEL_BASE_URL`（可选）：模型下载源，默认 `https://huggingface.co`，见方案第五节。

构建机不需要访问外网：`build:win` 会在本机 `cargo vendor` 后把 Rust 依赖随包上传，构建机离线编译（vendor 按 `Cargo.lock` 哈希缓存，锁文件不变不重传）。所以本机要有 Rust 工具链。

## Windows 验收（`verify/`）

页面行为靠 CDP 自动化，需要验收构建：`pnpm -C desktop build:win --verify` 产出 `dist/tools-master-verify.exe`（Cargo feature `verify-cdp`，自带 9222 调试端口，**不能分发**）。环境变量 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 在这里不起作用，原因见方案第十一节。

```sh
export DESKTOP_WIN_HOST=151 DESKTOP_VERIFY_DIR=D:/tm-desktop-verify   # 验收目录，默认 C:/tm-desktop-verify
node desktop/verify/session.mjs setup          # 上传辅助脚本和素材
node desktop/verify/session.mjs install        # 静默安装 dist/ 里最新的正式版安装包
node desktop/verify/session.mjs upload-verify  # 上传验收构建
node desktop/verify/session.mjs launch verify  # 在构建机的交互会话里启动验收构建
node desktop/verify/session.mjs tunnel &       # 本机 19222 → 构建机 9222
node desktop/verify/run.mjs [检查名 ...]        # 不带参数跑全部
node desktop/verify/session.mjs native <smoke|uninstall|installer-ui|uninstall-ui>   # 原生 UI 的核对
```

- 本机转发端口用 19222，不用 9222：9222 常被本机 Chrome 的远程调试占用，连错了会直接操作到自己的浏览器。
- 构建机上 GUI 程序要跑在用户的交互会话里（SSH 在会话 0，起不了窗口）：`tm.ps1` 用 `/IT` 计划任务把命令送进去。
- 构建机的 WebView2 损坏时（如 151），把微软的固定版本运行时解压到 `<验收目录>\wv2\`，`tm.ps1` 会自动用 `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` 指过去（步骤见 `verify/win/wv2-setup.ps1` 的注释）。
- 剪贴板授权框、录屏选择器、打印对话框是原生 UI，CDP 看不到，只能人工确认。

## 改完怎么验证

- 动了 `overlay/`：`npx tsc -p desktop/tsconfig.json --noEmit`，再 `npx biome check <改动文件>`。
- 动了规则或构建脚本：`pnpm -C desktop build:web` 必须通过，并看一眼体积报告有没有异常增长。
- 动了 `src-tauri/`：Mac 上 `cd desktop/src-tauri && cargo check`，再 `pnpm -C desktop dev` 冒烟；涉及 WebView2 行为的改动要在 Windows 上验。
- 碰了根目录任何文件：根目录 `npx tsc --noEmit` 和 `pnpm build` 都要通过（`pnpm build` 会覆盖根目录 `.next`，先停 dev server）。
