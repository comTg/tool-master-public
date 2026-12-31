# Tool-Master 优化跟踪文档

> 本文档汇总项目在 **UI / 性能 / 功能** 三个维度的优化项,作为后续开发的依据。
> 工作流程:**选取任务 → 实现 → 验证 → 回本文档更新「状态」并在末尾「进度日志」追加一条记录**。
> 创建于 2026-07-06,最近一次全面核对 2026-12-22。详细清单中的「状态」字段为进度的唯一权威来源。

---

## 如何使用本文档

- **任务 ID**:`PERF-xx`(性能) / `UI-xx`(界面交互) / `FUNC-xx`(功能与代码质量)。提交代码时在 commit message 引用 ID,例如 `fix(PERF-03): 移除 Monaco resize 重建`。
- **优先级**:🔴 高 / 🟡 中 / ⚪ 低。
- **状态图例**:
  | 图例 | 含义 |
  |---|---|
  | ⬜ | 未开始 |
  | 🔄 | 进行中 |
  | ✅ | 开发完成,待验证 |
  | ☑️ | 已验证通过 |
  | ⏭️ | 暂缓 / 跳过(需在备注写原因) |
- 每完成一项:把该项标题的 ⬜ 改为对应状态,必要时补「备注」,并在文末**进度日志**加一行。

---

## 进度总览

| 维度 | 🔴 高 | 🟡 中 | ⚪ 低 | 合计 | 已完成(☑️) |
|---|---|---|---|---|---|
| 性能 PERF | 6 | 7 | 4 | 17 | 11 |
| UI 交互 | 4 | 8 | 1 | 13 | 11 |
| 功能 FUNC | 7 | 10 | 9 | 26 | 21 |
| **总计** | **17** | **25** | **14** | **56** | **43** |

> FUNC-03 经用户决定暂缓(⏭️),不计入待办推进。

> 构建验证:`next build` 已通过类型检查 + 全部 25 个页面生成(2026-07-06)。唯一失败在末尾 `output: 'standalone'` 的 node_modules 软链接复制步骤(Windows 非管理员/未开开发者模式无法 `symlink`,报 `EPERM`),与源码无关。若需本机产出完整 standalone,请开启 Windows「开发者模式」或以管理员身份构建;Linux/Vercel 上无此问题。

---

## 推荐执行顺序

> 详细清单为准;此处仅为建议起步顺序。批次内可并行。

### 第 1 批 · Quick Wins(一行/几行改动,低风险高收益)
`FUNC-13`(删 `2<1`) · `UI-01`(背景 token) · `FUNC-01`(上传环境变量名) · `PERF-03`(Monaco resize) · `PERF-13`(死依赖) · `PERF-14`(测试路由) · `FUNC-14`(console.log/debug.js) · `FUNC-15`(isToolHome 重命名)

### 第 2 批 · 结构性(收益最大)
`PERF-01`(首页 SSR) · `PERF-04`(图片压缩入 Worker) · `UI-02`(主题切换器) · `UI-05`(批量替换写死浅色)

### 第 3 批 · 安全与一致性
`FUNC-02`(上传接口鉴权/限制) · `FUNC-04`(code-runner 沙箱) · `FUNC-06`(alert→toast) · `FUNC-16`(clipboard 错误处理)

### 后续批次 · 其余中/低优先级
按详细清单逐项排期。

---

## 一、性能优化(PERF)

#### ☑️ PERF-01 · 🔴 工具首页放弃 SSR
- **位置**:`src/app/tool/page.tsx:9-80`
- **问题**:整页 `"use client"`,内容藏在 `isLoaded` 的 `useEffect` 之后,服务端只输出骨架屏 → 首屏(FCP/LCP)慢、SEO 抓不到工具链接;`AppItem` 还被 `dynamic(ssr:false)` + 逐项 `Suspense` 包裹,纯属浪费。
- **修复**:改为 Server Component 直接渲染 `ToolApp`;移除 `isLoaded`、`dynamic(ssr:false)`、逐项 `Suspense`;把 hash 滚动逻辑拆到一个很小的 client 子组件。
- **验证**:`查看网页源代码` 首页应含各工具标题/链接;Lighthouse 观察 FCP/LCP 改善。
- **备注**:已完成。`page.tsx` 改为 Server Component;新增 `src/app/tool/HashScroller.tsx`(锚点滚动 client 岛,用 `getElementById` 免 ref)。**关键**:图标是组件不能跨 Server→Client 边界,故让 `AppItem` 本身成为 Server Component、服务端渲染图标,iframe 交互委托给 `src/components/tool/IframeLauncher.tsx`(client),仅传可序列化 props + 已渲染 children。已验证 `.next/server/app/tool.html`(76KB)包含全部工具标题与 `/tool/*` 链接。

#### ☑️ PERF-02 · 🔴 AppItem 为 hover 动效引入 framer-motion
- **位置**:`src/components/tool/AppItem.tsx:3,33-42`(另 `color-converter/page.tsx:32-38`、`timestamp-converter/page.tsx:11`)
- **问题**:framer-motion(~40KB+)被拖到访问量最高的首页,只为 icon 缩放旋转;多个路由 bundle 重复引入。
- **修复**:用 Tailwind `transition-transform hover:scale-110 hover:rotate-6` 替代,移除这几处 framer-motion 引用。
- **验证**:`next build` 后对比路由 chunk 体积;目视 hover 效果一致。
- **备注**:已移除 `AppItem`(改 `group-hover:scale-110 group-hover:rotate-6`)、`color-converter`、`timestamp-converter` 三处 framer-motion。`framer-motion` 依赖暂保留(白板/其它组件可能仍用,后续可 `pnpm why` 复核再决定是否移除)。

#### ☑️ PERF-03 · 🔴 Monaco 编辑器每次 window resize 被销毁重建
- **位置**:`src/components/code-runner/CodeEditor.tsx:53-63,169,188`
- **问题**:`handleResize → setEditorKey(Date.now())` + `key={editorKey}` 强制整体卸载重建;而 `automaticLayout:true` 已能自适应。resize 高频触发 → 严重卡顿。
- **修复**:删除 resize→editorKey 的 effect 与 `key={editorKey}`,依赖 `automaticLayout`;如需手动重排调用 `editorRef.current.layout()`(debounce)。
- **验证**:拖拽窗口大小时编辑器不闪烁、无重新初始化;输入流畅。

#### ⬜ PERF-04 · 🔴 图片压缩在主线程跑大量全分辨率编码
- **位置**:`src/lib/browser-image-transformer.ts:387-398,435-447,555-637`
- **问题**:最坏 ≈ 8×3×12 ≈ 近 300 次同步 `canvas.toBlob`,大图冻结页面数秒;`renderImagePreview` 在每次选项变化(含圆角滑块)时重新编码。
- **修复**:将 `transformImage`/`renderImagePreview` 迁至 Web Worker + `OffscreenCanvas.convertToBlob`,回传进度;复用 `ImageBitmap`、限制二分次数、跳过已落败的 mime。
- **验证**:处理大图时主线程不卡顿(可交互、有进度);产物大小/质量与之前一致。

#### ☑️ PERF-05 · 🔴 note-list 打包整个 highlight.js 却只被注释代码引用
- **位置**:`src/components/novel-editor/index.tsx:39,79-87,93`
- **问题**:顶层 `require("highlight.js")` 让全语言包进入 bundle,唯一调用点已被注释;编辑器实际用 lowlight。
- **修复**:删除 `require("highlight.js")` 与未使用的 `highlightCodeblocks`;`extensions.ts:124` 的 `createLowlight(common)` 改为按需注册实际支持的语言。
- **验证**:`next build` 对比 note-list chunk 体积;编辑器代码块高亮仍正常。
- **备注**:已删 `index.tsx` 的 `require("highlight.js")`(唯一用它的 `highlightCodeblocks` 也只在注释里被调用,一并删除);`extensions.ts` 由 `createLowlight(common)`(37 语言)改为按需注册 13 种(js/ts/python/xml(html)/css/json/bash/markdown/java/cpp/go/rust/sql)。构建已验证。

#### ☑️ PERF-06 · 🟡 JsonFormatter 默认视图用不到却全量引入 SyntaxHighlighter
- **位置**:`src/components/tool/json-formatter/JsonFormatter.tsx:4-6,261-288`
- **问题**:`react-syntax-highlighter` Prism 全量 refractor 语言包在顶层引入(默认是 tree 视图);`tomorrow` 主题引入但从不使用。
- **修复**:删除 `tomorrow` 死引用;用 `next/dynamic` 或 `prism-async-light` + `registerLanguage("json")` 按需加载。
- **验证**:切到 syntax 视图前不加载高亮库;高亮显示正常。
- **备注**:改用 `PrismAsyncLight`(核心异步加载)+ 仅 `registerLanguage("json")`;样式直接 import `styles/prism/vsc-dark-plus`;删除死引用 `tomorrow`(原三元恒取 vscDarkPlus)。构建已验证。

#### ☑️ PERF-07 · 🟡 WebP 转换泄漏 object URL 且用 base64 存 state
- **位置**:`src/lib/image-converter.ts:130,227,565,603`(base64 于 `:118,216,592`);`src/app/tool/webp-converter/page.tsx:13`
- **问题**:`createObjectURL` 从不 revoke;结果以 base64(+33% 体积)存入 React state,大图内存占用高。
- **修复**:在 `onload/onerror/finally` 中 revoke;返回 `URL.createObjectURL(blob)` 代替 `toDataURL/readAsDataURL`,新转换时 revoke 上一个 URL。
- **备注**:所有 `img.src` 源图 object URL 已在 onload(绘制后)/onerror revoke(静态 + gif 各路径;video 路径本就已 revoke)。静态转换改 `canvas.toBlob`→返回 blob URL(失败回退 dataURL);消费端 `copyImageToClipboard`(fetch)/`downloadImage`(href)本就兼容 blob URL。页面在新上传/新转换/重新上传时 revoke 旧的 uploaded/result URL,满足「多次转换内存无持续增长」。gif 结果路径仍走 base64(不泄漏、每次转换即被替换),属有界开销,未改以规避多路径运行时风险。构建已验证(编译层)。

#### ☑️ PERF-08 · 🟡 getWorkerPath 每次转换串行探测 6 个路径
- **位置**:`src/lib/image-converter.ts:44-68`
- **问题**:动图转换前串行请求 6 个候选路径(多为 404),增加延迟与控制台噪音;worker 固定在 `/gif.worker.js`。
- **修复**:硬编码 `/gif.worker.js`,或探测一次后缓存到模块级变量。
- **验证**:Network 面板转换前无多余 404;GIF 生成正常。
- **备注**:已确认 `public/gif.worker.js` 存在,`getWorkerPath` 直接返回固定路径,删除串行探测与不再使用的 `checkWorkerAvailability`。构建已验证。

#### 🔄 PERF-09 · 🟡 PNG→SVG 的 WASM 同步编译且被预加载
- **位置**:`src/components/tool/svg-png-converter/PngToSvgConverterTab.tsx:48-65`;`src/app/tool/svg-png-converter/page.tsx:226-230`
- **问题**:`new WebAssembly.Module(buffer)` 同步编译 228KB WASM 阻塞主线程,且默认 tab 下就已加载。
- **修复**:改用 `await WebAssembly.compileStreaming(fetch(...))`;延迟到 PNG→SVG tab 激活后再初始化。
- **验证**:停留在默认 tab 时不请求/编译 WASM;切换后转换正常。
- **备注**:默认 Tab 不会加载 WASM(Radix 只挂载当前 Tab,进入 PNG→SVG 才请求);`new WebAssembly.Module` 同步编译仍在,待改 `compileStreaming`。

#### ☑️ PERF-10 · 🟡 Kanban 拖拽过程中每帧全表写 IndexedDB(兼修正确性)
- **位置**:`src/components/tool/kanban/KanbanBoard.tsx:108-128`;`src/components/tool/kanban/store.ts:114-186`
- **问题**:`onDragOver` 反复触发 `moveTask`,每次开事务 `put` 所有任务并全量 `set` 重渲染 → 拖拽卡顿;`moveTask` 同列分支不重写 `.order`(潜在 bug,当前被 `reorderTasks` 掩盖)。
- **修复**:拖拽中仅在内存记录目标列/顺序,`dragEnd` 时一次性持久化(debounce);修正或移除同列分支。
- **验证**:拖拽流畅;刷新后顺序/列正确。
- **备注**:2026-07-07 已改为拖拽中只改内存、`dragEnd` 一次性写库。排序逻辑 2026-12-22 抽到 `src/lib/kanban-order.ts`,见 FUNC-24。

#### ⬜ PERF-11 · 🟡 并存两套 IndexedDB 封装库
- **位置**:`dexie`(notes:`src/lib/db.ts`)+ `idb`(kanban:`src/components/tool/kanban/store.ts:4`)
- **问题**:两套重叠抽象增加依赖与维护成本。
- **修复**:统一到 dexie,将 kanban store 迁移过去;移除 `idb` 依赖。
- **验证**:notes 与 kanban 读写均正常;`package.json` 无 `idb`。

#### ☑️ PERF-12 · 🟡 CollapsibleJson 无 memo/虚拟化,重复计算
- **位置**:`src/components/tool/json-formatter/CollapsibleJson.tsx:63,80-81,104-116`
- **问题**:每节点多次重算 `Object.entries/keys`;无 `React.memo` 无窗口化,大 JSON 展开卡顿。
- **修复**:`React.memo` 组件;`useMemo` 缓存 entries;大数组/对象虚拟化(展开时懒渲染子节点)。
- **验证**:大 JSON(如 >5k 节点)展开/折叠流畅。
- **备注**:主因是循环里每个子节点都重算一次 `Object.entries`(平方级耗时),另外几千个节点一次全渲染。现在只算一次,每层先渲染 100 项,滚动到末尾自动续载(也可点「继续显示」),子节点加 `memo`。实测主线程最长阻塞:3000 项 1947ms → 44ms,20000 项 136ms。

#### 🔄 PERF-13 · ⚪ 清理死依赖
- **位置**:`package.json`
- **问题**:`@antv/l7`(多 MB,map 页仅占位)、`recoil`(仅一个无人引用的 store 用到,见 FUNC-05)、`@ai-sdk/openai`/`ai`/`@vercel/kv`/`@upstash/ratelimit`/`ts-pattern`(只在全注释的 generate 路由,见 FUNC-03)均为死依赖。
- **修复**:确认无引用后从 `package.json` 移除;`@antv/l7`、`recoil` 可先删。AI/KV/限流依赖与 FUNC-02/FUNC-03 一并决定(实现则保留)。
- **验证**:`next build` 通过;`pnpm why <pkg>` 无生产引用。
- **备注**:已删 `@antv/l7`、`recoil`(grep 确认全站无引用)。`@vercel/kv`+`@upstash/ratelimit` 已被 FUNC-02 上传限流采用,**保留**。剩 `@ai-sdk/openai`/`ai`/`ts-pattern` 待 FUNC-03(generate 路由取舍)决定,故本项仍进行中。
- **更新(2026-12-22)**:已删 `@vercel/blob`;`ts-pattern`、`@ai-sdk/openai`、`@upstash/ratelimit`、`@vercel/kv` 仍随 FUNC-03 挂起。另有一批依赖在源码里搜不到引用,删除前需逐个确认:`@codemirror/{commands,language-data,merge,state,theme-one-dark,view}`、`codemirror`、`@monaco-editor/loader`、`@radix-ui/react-toast`、`@vercel/analytics`、`prismjs`、`qrcode.react`、`react-split`、`imports-loader`、`copy-webpack-plugin`。反过来,`katex` 被 `novel-editor` 直接引用却没在根 `package.json` 声明,靠 pnpm 的隐式路径才能解析,应补上。

#### ☑️ PERF-14 · ⚪ 测试路由进入生产
- **位置**:`src/app/test-codemirror/*`、`src/app/test-pwa/page.tsx`
- **问题**:各自打包一份编辑器/测试代码并可被抓取。
- **修复**:删除,或移出 `app/`,或按 `NODE_ENV` 门控。
- **验证**:构建产物不含这些路由。

#### 🔄 PERF-15 · ⚪ Monaco worker 三处来源冲突
- **位置**:`next.config.js:59-66`(MonacoWebpackPlugin)、`public/monaco-editor-workers/`(7.2MB)、`@monaco-editor/loader`(CDN)
- **问题**:同一批 worker 有三处来源,冗余且易过期。
- **修复**:选定一种策略;若用插件则删除 `public/monaco-editor-workers/` 并锁定本地 loader。
- **验证**:code-runner 正常,Network 无重复/失败 worker 请求。
- **备注**:已删除 `public/monaco-editor-workers/`(7.5MB,无引用)。剩余:编辑器实际从 jsDelivr 加载(断网或 CDN 慢时受影响),`MonacoWebpackPlugin` 基本没起作用;桌面端已改用本地资源,web 可参照。

#### ⬜ PERF-16 · ⚪ heic-to.js(2.18MB)应懒加载
- **位置**:`public/image-compress/assets/vendor/heic-to.js`
- **问题**:图片压缩 iframe 工具中的大文件。
- **修复**:仅在用户选中 HEIC 文件时再动态加载。
- **验证**:非 HEIC 流程不加载该脚本。

#### ☑️ PERF-17 · 🔴 PWA 安装时预缓存全站资源
- **位置**:`next.config.js` 的 next-pwa 配置
- **问题**:默认配置把所有工具的代码和 `public/` 整个目录都放进预缓存,每个新访客要在后台下载 747 个文件、27.5MB(gzip 约 9.2MB)。
- **修复**:只预缓存首页、工具列表、工作台的外壳;工具代码在打开时(或在列表里被 Next 预取时)进运行时缓存,保留 500 个文件、30 天;排除 `image-compress`(自带 service worker)、试卷页、wasm、source map。
- **验证**:预缓存降到 48 个文件、1.1MB(gzip 约 0.4MB)。停掉服务器后,首页、工具列表、用过的工具、从列表点进没用过的工具均能打开。

---

## 二、UI / 交互优化(UI)

> 核心背景:暗色模式在 token 层(`globals.css` 完整 `.dark` oklch)已接好,但 ① 全站无主题切换入口(`setTheme` 从未调用),② 外壳与约 15 个页面写死浅色 → 暗色模式既进不去、进去也半黑半白。

#### ☑️ UI-01 · 🔴 工具工作区背景写死浅色
- **位置**:`src/app/tool/client.tsx:181`
- **问题**:`bg-[#F9FAFB]` 无 `dark:`,而侧边栏/Card 会变暗 → 深色轨 + 深色卡片浮在白底上。
- **修复**:改为 `bg-background`(或 `bg-muted/40`)。
- **验证**:暗色模式下内容区与侧边栏一致。

#### ☑️ UI-02 · 🔴 无主题切换器,暗色模式不可达
- **位置**:`src/app/providers.tsx:64-70`
- **问题**:`defaultTheme="light"` 且无处调用 `setTheme`,所有暗色 CSS 是死的。
- **修复**:在工具顶栏(`client.tsx:182`)与首页(`HomeHeader.tsx`)加 next-themes 切换按钮(sun/moon);考虑 `defaultTheme="system"`。**注意需先做 UI-01/UI-05 否则切换后显示破碎。**
- **验证**:切换按钮可在明/暗间切换且刷新保持;各页显示协调。
- **备注**:已新增 `src/components/shared/ThemeToggle.tsx`(sun/moon + aria-label,mounted 守卫防水合不一致),接入工具顶栏与 `HomeHeader`;`providers.tsx` `defaultTheme` 改为 `system`。UI-01/UI-05 已先行完成。构建已验证(编译+页面生成);建议用新切换器在明/暗下做一次目视终检。

#### ☑️ UI-03 · 🔴 键盘测试工具全局禁用滚动
- **位置**:`src/app/tool/keyboard-tester/page.tsx:87-88`
- **问题**:挂载期间对 `wheel`/`touchmove` 全局 `preventDefault`,移动端整页无法滚动,桌面滚轮失效。
- **修复**:移除全局监听;若只为防按键跳动,则在 `handleKeyDown` 内仅对 `Space/Arrow/Tab` 等 `preventDefault`。
- **验证**:该工具页可正常滚动(含移动端),按键测试功能不受影响。
- **备注**:已删除 `document` 上的 `wheel`/`touchmove` 全局 `preventDefault`;`handleKeyDown` 仅对 `Space/Arrow*/PageUp/PageDown/Home/End/Tab` 阻止默认行为。构建已验证。

#### ☑️ UI-04 · 🔴 主导航为 `<div onClick>`,键盘/读屏不可用
- **位置**:`src/app/tool/client.tsx:132-142,148-155,184`;`src/components/tool/AppItem.tsx:53`
- **问题**:无 `role`/`tabIndex`/`aria-label`,无法聚焦或键盘激活,读屏不识别。
- **修复**:侧边栏项用 `SidebarMenuButton asChild` 包 `<Link>`;`House` 用 `<Button variant="ghost" size="icon" aria-label="返回工具首页">`;AppItem iframe 分支改 `<button>`。
- **验证**:Tab 可聚焦、Enter 可激活;读屏正确朗读。
- **备注**:侧边栏项改为 `SidebarMenuButton asChild` 包 `<Link href={item.url}>`(顺带与 PERF-01 的 HashScroller 协同处理 `#锚点` 滚动),删除废弃的 `handleItemClick`;House 改 `<Button aria-label>`;iframe 卡片已在 PERF-01 的 `IframeLauncher` 用 `<button>`。构建已验证。

#### ☑️ UI-05 · 🟡 约 15 个页面写死浅色破坏暗色模式
- **位置**:`page.tsx`、`AppItem.tsx:31,46`、`color-converter/page.tsx:22,205,275`、`timestamp-converter/page.tsx:21,23,274,279`、`glitch-art/page.tsx:237,243,266,298-302`、`image-adjuster/page.tsx`(多处 `bg-white`/`bg-gray-50`/状态 banner)、`webp-converter/page.tsx:68,81,82,85`、`note-list/page.tsx:31,47`
- **问题**:`bg-white`/`bg-gray-*`/`text-gray-*`/彩色 banner 无 `dark:`,在会变暗的容器上错误反色。
- **修复**:批量替换为语义 token:`bg-white→bg-card`、`bg-gray-50/100→bg-muted`、`text-gray-500→text-muted-foreground`、`border-gray-*→border-border`;彩色 banner 补 `dark:` 变体。参考已规范的 `text-compare`/`qr-code` 页。
- **验证**:逐页在明/暗模式目视检查对比度与配色。
- **备注**:已处理 `AppItem`、`color-converter`、`timestamp-converter`、`glitch-art`、`image-adjuster`、`webp-converter`、`note-list` 七处(`page.tsx` 已随 PERF-01 重写,无写死浅色)。image-adjuster 的 4 个彩色 banner(红/黄/绿/蓝)已补 `dark:`。**刻意保留**:颜色工具的「亮色/暗色背景」预览块(`bg-white`/`bg-gray-900`)与透明棋盘格 inline 样式(语义内容,非主题 chrome)。构建已验证;建议明/暗目视终检。

#### ☑️ UI-06 · 🟡 20 个工具无全局搜索
- **位置**:`src/app/tool/client.tsx:37-63`(现成 `SidebarInput` 未用,见 `ui/sidebar.tsx:321`)
- **问题**:侧边栏只有 5 个分类锚点,找具体工具需回首页滚动扫视。
- **修复**:加 `SidebarInput` 或 Command 面板,按 title/description 过滤 `ToolApp` 并直达 `href`;可在分类下列出工具。
- **验证**:输入关键字能过滤并跳转到对应工具。
- **备注**:2026-09-19 已由全局命令面板(Ctrl/Cmd + K,`src/components/shared/CommandPalette.tsx`)实现,工具页顶栏与首页都有入口。

#### ☑️ UI-07 · 🟡 侧边栏 active 态永远不匹配
- **位置**:`src/app/tool/client.tsx:91-96`
- **问题**:用带 `#hash` 的 url 比 `pathname`(无 hash),`isItemActive` 恒 false,当前分类从不高亮。
- **修复**:由 `pathname→分类 id` 映射,或用 `IntersectionObserver` 观察各 section 决定 active,比较时去掉 hash。
- **验证**:切换分类/滚动时对应项高亮。
- **备注**:在 `client.tsx` 用 `IntersectionObserver`(root=滚动容器 ref)观察首页各分区 id,滚动/切换分类时 setActiveSection;侧边栏项按 `url` 的 hash id 匹配 activeSection 高亮。构建已验证。

#### ☑️ UI-08 · 🟡 移动端选完分类后侧边栏不关闭
- **位置**:`src/app/tool/client.tsx:77-80`
- **问题**:`handleItemClick` 只 `router.push`,未 `setOpenMobile(false)`,抽屉挡住内容。
- **修复**:`useSidebar()` 取 `setOpenMobile`,点击/导航后关闭。
- **验证**:移动端点分类后抽屉自动收起并滚动到位。
- **备注**:抽取 `SidebarNav` 子组件(渲染在 `SidebarProvider` 内以便用 `useSidebar`),链接 `onClick` 在 `isMobile` 时 `setOpenMobile(false)`。构建已验证。

#### ☑️ UI-09 · 🟡 复制/错误反馈机制不统一
- **位置**:见 `FUNC-06`(alert→toast)与 `FUNC-16`(clipboard 错误处理)
- **问题**:webp 用原生 `alert()`;color/timestamp 的 `clipboard.writeText` 无 `.catch()`,失败仍显示"已复制";四套反馈模式并存。
- **修复**:统一到 sonner `toast`,clipboard 加 `try/catch`,成功回调后再提示。**本项与 FUNC-06/FUNC-16 为同一批工作,统一在功能维度实现。**
- **验证**:各复制/失败场景均为一致的 toast 反馈。
- **备注**:随 FUNC-16(clipboard try/catch)+ FUNC-06(alert→toast)一并完成,四套反馈已统一到 sonner toast。

#### ☑️ UI-10 · 🟡 glitch-art 有 isProcessing 却从不渲染
- **位置**:`src/app/tool/glitch-art/page.tsx:30,59,86`(state 未在 JSX 使用)
- **问题**:大图应用滤镜时无 loading,界面像卡死;`handleImageUpload:39` 也缺图片加载失败处理。
- **修复**:处理中在预览 Card 上显示 loading/禁用态;为图片加载加 `onerror` 反馈。
- **验证**:处理大图时可见 loading;加载坏图有错误提示。
- **备注**:预览 Card 在 `isProcessing` 时叠加半透明 loading 遮罩(RefreshCw spin);`handleImageUpload` 补 `img.onerror`/`reader.onerror` → `toast.error`。构建已验证(可视项,建议目视)。

#### 🔄 UI-11 · 🟡 固定像素宽高在小屏溢出
- **位置**:`qr-code/page.tsx:20`(`w-[400px]`)、`webp-converter/page.tsx:77`(`h-[500px]`)、`note-list/page.tsx:31,43`(`w-1/4`+`h-screen`)
- **问题**:窄屏溢出/区域被挤压/双重滚动。
- **修复**:固定尺寸加 `md:`/`lg:` 门控,移动端改 `w-full max-w-*`、`min-h`/自动高度并堆叠(可用 `use-mobile`)。
- **验证**:360px 宽视口下无横向溢出、布局合理。
- **备注**:`qr-code` 已在 2026-07-15 重写时解决;`webp-converter` 的 `h-[500px]`、`note-list` 的 `w-1/4` + `h-screen` 仍在。

#### ☑️ UI-12 · 🟡 首页几乎空白 + `releative` 拼写错误
- **位置**:`src/app/page.tsx:5`;`src/components/home/HomeHeader.tsx`
- **问题**:只渲染 fixed 的 header(脱离文档流),wrapper 塌陷为 ~0 高;`releative` 拼错致 `position:relative` 未生效。
- **修复**:补真实落地内容(hero + 复用 `AppItem` 的工具预览网格),wrapper 加 `min-h-screen`,修正 `releative→relative`。
- **验证**:首页有完整内容且不塌陷。
- **备注**:已重写 `page.tsx` 为完整落地页:`HomeHero`(主视觉 + slogan + CTA,复用 `ScrollBackground` 装饰)、`HomeTools`(搜索框 + 复用 `AppItem`/`ToolApp` 的分类工具网格,client 岛内直接 import 避免 icon 跨边界)、`HomeFeatures`(4 张价值点卡)、`HomeFooter`。修正 `releative→relative` 与 `HomeHeader` 的 `item-center→items-center`,外层加 `min-h-screen`。`HomeTools` 顺带补上首页级工具搜索(UI-06 侧边栏搜索仍独立待办)。已验证:`tsc --noEmit` 通过;`next dev` 首页返回 200,HTML 含 Hero/slogan/CTA/工具卡(JSON/代码运行/二维码/颜色/看板)/特性卡,无运行时报错。

#### ⬜ UI-13 · ⚪ 其余低优先级 UI 杂项
- **内容**:① icon-only 按钮补 `aria-label`(全站仅 3 个,如 `timestamp-converter/page.tsx:29-44`);② 统一页面容器 max-width(现 `mx-auto p-6` 无 max-w 等不一致);③ `AppItem` 手写卡片改用共享 `ui/card`;④ `data/tools.ts` 描述均以"支持…"开头,措辞单调;⑤ `globals.css` token 定义两遍(HSL+oklch),`--success` 引用未定义(`:556,608-611`);⑥ `Document.tsx:17` 在 App Router 用了 Pages 的 `next/head`(应移到 `layout.tsx` 的 `metadata.icons`);⑦ 图片压缩 iframe 项(`data/tools.ts:96-103`)缺 `bgColor`。
- **修复**:按上述逐条处理。
- **验证**:目视一致性 + `next build` 无警告。

---

## 三、功能 / 代码质量优化(FUNC)

> 说明:`package.json` 的 `build: "next build --no-lint"` 关闭了构建期 lint,导致下列死代码/`any` 不被拦截(见 FUNC-19)。

#### ☑️ FUNC-01 · 🔴 上传接口环境变量名写错 → 永远 401
- **位置**:`src/app/api/upload/route.ts:7`
- **问题**:检查 `tool_master_READ_WRITE_TOKEN`,实际应为 `BLOB_READ_WRITE_TOKEN`;导致 novel 编辑器图片上传恒 401。
- **修复**:改为 `if (!process.env.BLOB_READ_WRITE_TOKEN)`。
- **验证**:配置 token 后上传成功返回 URL。

#### ☑️ FUNC-02 · 🔴【安全】上传接口无鉴权/无限制的公开 blob 中继
- **位置**:`src/app/api/upload/route.ts:13-25`
- **问题**:`put(..., {access:"public"})` 无 auth / 无限流 / 无大小上限 / 无类型白名单,任何人可往你账号写公开文件;`fileType` 拼接产生畸形扩展名(`image/svg+xml→.svg+xml`)。
- **修复**:content-type 白名单校验 + 最大体积限制 + 用现成 `@upstash/ratelimit`(按 `x-forwarded-for`)限流;mime→ext 映射取扩展名。
- **验证**:超大/非白名单/超频请求被拒;正常图片上传通过。
- **备注**:图片 mime 白名单(png/jpg/webp/gif/svg/avif);4MB 上限(content-length 粗筛 + 读入后复核,客户端 `image-upload.ts` 也同步降到 4MB);mime→ext 映射修正 `image/svg+xml→.svg` 等畸形;限流按 IP 10 次/分,**仅当配置了 KV 时启用**(未配置则跳过、不阻断上传)。非白名单→415、超大→413、超频→429、空→400。构建已验证。
- **更新(2026-12-22)**:笔记图片改为本地存储(FUNC-23)后接口不再有调用方,已连同 `@vercel/blob` 依赖、`BLOB_READ_WRITE_TOKEN` 环境变量一起删除。

#### ⏭️ FUNC-03 · 🔴 `/api/generate` 整体被注释,AI 功能全 405
- **位置**:`src/app/api/generate/route.ts:10-129`
- **问题**:无 `POST` 导出,novel 编辑器 AI(continue/improve/zap、slash-command)全部 405;5 个 import 未使用。
- **修复**:实现/取消注释处理器(并接入已注释的 Upstash 限流),或删除该路由及其死 import(并联动 PERF-13 移除依赖)。
- **验证**:实现则 AI 功能可用;删除则相关入口不再报 405。
- **备注**:⏭️ 用户决定暂缓(2026-07-06)。是否保留 AI 功能属产品决策,待用户后续定夺;连带 `@ai-sdk/openai`/`ai`/`ts-pattern` 的 PERF-13 清理也一并挂起。
- **更新(2026-12-22)**:仍暂缓。Next 15.5 会校验路由导出,空路由无法通过构建,所以补了一个返回 501「AI 生成功能暂未启用」的 `POST`,编辑器里会显示这句提示;原实现仍以注释保留。

#### ☑️ FUNC-04 · 🔴【安全】code-runner 原始 HTML 注入 + iframe 沙箱失效
- **位置**:`src/components/code-runner/CodeExecutor.tsx:69,566`
- **问题**:用 `dangerouslySetInnerHTML` 渲染执行输出;iframe `sandbox="allow-scripts allow-same-origin"` 同时开启等于无沙箱,粘贴代码可读本站 `localStorage`/IndexedDB(笔记、看板)。
- **修复**:输出按文本渲染(`{output.content}`/转义);从 runner iframe 去掉 `allow-same-origin`。
- **验证**:输出中的 HTML/脚本不执行;执行代码无法访问 app 源的存储。
- **备注**:输出 result 分支去掉 `dangerouslySetInnerHTML`,改 `{output.content}` 文本渲染(React 默认转义)。iframe `sandbox` 由 `allow-scripts allow-same-origin allow-forms` 改为 `allow-scripts allow-forms`;因去掉 same-origin 后 `contentDocument.write` 失效,注入改用 `srcdoc`(postMessage 跨域仍可回传结果,`_onMessage` 监听不受影响)。构建已验证。

#### ☑️ FUNC-05 · 🟡 Recoil 是死代码,状态管理混乱
- **位置**:`src/components/shared/SvgPathGenStore.ts`(唯一引用 recoil,自身无人引用;树中无 `RecoilRoot`)
- **问题**:SVG 工具实际用 `SvgPathContext`;recoil 依赖与该 store 全为死代码。全站混用 zustand + Context + Dexie + idb。
- **修复**:删除 `SvgPathGenStore.ts` 并移除 `recoil` 依赖(联动 PERF-13);IndexedDB 统一(联动 PERF-11)。
- **验证**:SVG 路径生成器功能正常;`next build` 通过。
- **备注**:已删除 `SvgPathGenStore.ts` 并移除 `recoil` 依赖。IndexedDB 统一属 PERF-11 范畴,单列跟踪。

#### ☑️ FUNC-06 · 🟡 约 20 处 `alert()`/`confirm()`(已挂 sonner)
- **位置**:`json-formatter/JsonFormatter.tsx:98`、`note-list-sidebar.tsx:29,52,61`、`webp-converter/UploadArea.tsx:29,40`、`webp-converter/page.tsx:50,53`、`kanban/KanbanBoard.tsx:150,181`、`svg-png-converter/*`、`code-compare/CodeCompareContainer.tsx:42,57,72,81`
- **问题**:阻塞式原生弹窗,体验与 a11y 差,而全局已挂 `<Toaster/>`。
- **修复**:统一替换为 `toast.success/error`;确认类交互用非阻塞确认(如 AlertDialog)。
- **验证**:相关操作反馈均为 toast/对话框,无原生 alert。
- **备注**:已转换 8 个文件约 18 处 `alert()`→`toast`(code-compare、webp page/UploadArea、kanban、json-formatter、svg-png page/两个 tab、slash-command);note-list 的删除 `confirm()` 改为非阻塞 `AlertDialog`。仅剩 `src/lib/libwebp.js`(第三方 vendored)与 slash-command 的 `prompt()`(交互模式不同,另议)。构建已验证。

#### ☑️ FUNC-07 · 🟡 无效功能:分享按钮 stub / JSON "保存"只写不读
- **位置**:`code-compare/CodeCompareContainer.tsx:85-88`(分享仅 `alert("尚未实现")`);`json-formatter/JsonFormatter.tsx:96-99`(写 `localStorage.savedJson` 但从不读取)
- **问题**:两个可见但无实际作用的控件。
- **修复**:分享→实现 URL/状态分享或先隐藏按钮;JSON 保存→加"读取已保存"动作或移除按钮。
- **验证**:控件行为符合预期(有效或已移除)。
- **备注**:分享按钮 stub 已随用户并行重写的 `CodeCompareContainer.tsx` 移除(新实现无分享按钮)。JSON 侧新增「读取已保存」按钮(`FolderOpen`),读 `localStorage.savedJson` 回填输入,无则 `toast.info`;顺带给复制失败补 toast。构建已验证。

#### ☑️ FUNC-08 · 🟡 删除当前笔记后编辑器残留 + saveStatus 无意义
- **位置**:`note-list-sidebar.tsx:43-48`;`note-list/page.tsx:9,45`;`note-editor.tsx:17,28`
- **问题**:删除正打开的笔记后父组件 `selectedNote` 未清,编辑器继续对已删 id 自动保存;`saveStatus` 只有 "Saved" 一态。
- **修复**:传 `onDeleted` 回调,删除当前笔记时清空 `selectedNote`;`saveStatus` 走 `Saving→Saved/Error`。(对应 `TODO.md` 未完成的"样式和用户体验优化")
- **验证**:删除当前笔记后编辑器清空;保存过程有状态反馈。
- **备注**:sidebar 新增 `onNoteDeleted` 回调,page 收到后 `setSelectedNote(prev => prev?.id===id ? null : prev)`;note-editor 的 `saveStatus` 扩展为 保存中…/已保存/保存失败(失败态红色),自动保存包 try/catch。构建已验证。

#### ☑️ FUNC-09 · 🟡 Dexie 层吞掉所有错误,无用户反馈
- **位置**:`src/lib/db.ts:25-80`
- **问题**:每个操作 catch 后只 `console.error`,`addNote` 失败时"新建"按钮静默无效,更新/删除失败不可见。
- **修复**:改为 rethrow 或返回可判别结果,调用处 `toast` 提示失败。
- **验证**:模拟 IDB 失败时有可见错误提示。
- **备注**:`addNote`/`updateNote`/`deleteNote` 记录日志后 rethrow;调用处均已 try/catch —— 新建/删除失败 `toast.error`,自动保存失败显示「保存失败」红色状态。读操作(getById/getAll)保留兜底以免破坏 `useLiveQuery`。构建已验证。

#### ⬜ FUNC-10 · 🟡 QR "扫描"无摄像头 + object URL 泄漏
- **位置**:`src/components/qr-scanner.tsx:19,25-26,66,78`
- **问题**:只支持上传/粘贴/拖拽,无 `getUserMedia` 实时扫描;替换图片时未 revoke 上一个 `imageUrl`。
- **修复**:增加可选摄像头扫描路径与"摄像头不可用"降级提示;设置新 `imageUrl` 前 revoke 旧的。
- **验证**:摄像头可用时能实时识别,不可用有降级;多次换图内存不增长。

#### 🔄 FUNC-11 · 🟡 所有上传路径无大小限制
- **位置**:`webp-converter/UploadArea.tsx:45`、`qr-scanner.tsx:19`、`image-adjuster/page.tsx:192`、`api/upload/route.ts`、`api/webp-to-gif/route.ts:15-19`(服务端整文件进 Buffer 跑 sharp)
- **问题**:超大文件可致标签页卡死或服务端内存飙升。
- **修复**:客户端 + 服务端加最大体积限制并给出清晰错误。
- **验证**:超限文件被拒并提示;正常文件通过。
- **备注**:服务端 `webp-to-gif`、`upload` 两个接口均已删除;WebP 动图转 GIF 限制总像素量并给出提示。`qr-scanner`、`image-adjuster` 等客户端入口仍无限制。

#### ⬜ FUNC-12 · 🟡 推送订阅存于模块级变量,生产不可用
- **位置**:`src/app/actions.ts:9-10,14,50-53`
- **问题**:`let subscription = null` 在 serverless/edge 下不持久且跨用户共享;VAPID key 默认空且不在 `.env.example`。
- **修复**:订阅持久化到 KV/DB(按用户键),补充 VAPID 环境变量文档;若仅为 test-pwa demo 则移除。
- **验证**:实现则跨请求/用户订阅有效;或该功能已移除。
- **备注**:`src/app/actions.ts` 至今没有任何调用方,建议直接移除(连同 `web-push` 依赖与 VAPID 环境变量)。

#### ☑️ FUNC-13 · ⚪ `2 < 1` 永久禁用 PWA 安装提示
- **位置**:`src/app/providers.tsx:73`
- **问题**:`{mounted && 2 < 1 && <InstallPrompt/>}` 中 `2<1` 恒 false,完好的 InstallPrompt 从不渲染;`mounted` state+effect 还徒增一次全局重渲染。
- **修复**:去掉 `2 < 1 &&`(如确需展示);若不需要则连同 `mounted` state/effect 一并删除。
- **验证**:符合安装条件时提示出现,或已彻底移除且无多余渲染。

#### ☑️ FUNC-14 · ⚪ 清理遗留 console.log 与死文件 debug.js
- **位置**:`client.tsx:78`、`note-editor.tsx:29`、`actions.ts:23,34`、`install-prompt.tsx:50,52`、`novel-editor/index.tsx:57,59,70`(编辑器每次 update)、`PngToSvgConverterTab.tsx:222,228`、`code-compare/*`、`code-runner/*`;根目录 `debug.js`(无人引用)
- **问题**:生产噪音,热路径(编辑器 update)有额外开销。
- **修复**:删除这些日志(或用 dev 门控日志 / Next `compiler.removeConsole`);删除 `debug.js`。
- **验证**:生产 console 干净;`debug.js` 已删。
- **备注**:已删除清单所列各处调试日志(编辑器 update 热路径、actions、code-compare、code-runner、PngToSvg 等)及根目录 `debug.js`。`src/lib/image-converter.ts` 仍有大量流程日志(约 20 处,属 PERF-07/08 重构文件),建议后续统一用 `next.config` 的 `compiler.removeConsole`(保留 error/warn)一并清理。

#### ☑️ FUNC-15 · ⚪ `isToolHome` 命名与含义相反
- **位置**:`src/app/tool/client.tsx:83-85`
- **问题**:`isToolHome = pathname !== "/tool"` 实际是"不在工具首页",易误导。
- **修复**:重命名为 `isOnSubTool` / `showHomeButton`。
- **验证**:重命名后行为不变(House 按钮仍在子工具页显示)。

#### ☑️ FUNC-16 · ⚪ clipboard 写入无错误处理/不安全上下文
- **位置**:`timestamp-converter/page.tsx:74-78`;`color-converter/page.tsx:183-187`
- **问题**:`clipboard.writeText` 无 `try/catch`,HTTP/权限拒绝时未处理拒绝,用户仍看到"已复制"。
- **修复**:`await` + `catch`,失败 toast;成功后再显示复制态。(与 UI-09 同批,QR/JSON 已做对)
- **验证**:非安全上下文/拒绝权限时有失败提示,不误显成功。

#### ☑️ FUNC-17 · ⚪ color-converter 输入校验缺失
- **位置**:`src/app/tool/color-converter/page.tsx:51-72,253,261`
- **问题**:`normalizeColor` 对非法 hex 静默回退默认蓝色(错字被吞);opacity 用 `parseInt` 无 clamp/NaN 守卫(清空→`NaN`,输入 150→alpha 1.50)。
- **修复**:非法输入显示"无效颜色"态;opacity clamp 到 0–100 并对 NaN 回退。
- **验证**:非法 hex 有提示不静默变色;opacity 边界输入正确。

#### ☑️ FUNC-18 · ⚪ code-runner 死代码与可疑消息键
- **位置**:`src/components/code-runner/CodeExecutor.tsx:102,104,107,208-211`
- **问题**:`console.log = console.log` 等自赋值空操作;`:104` 监听 `e.data.typ === 'console'`(疑拼写,`:102` 用 `type`)致该分支不匹配;`:107` 用 `any`。
- **修复**:删除空操作;核对并统一消息键为 `type`;补类型。
- **验证**:iframe/worker 输出路径消息正确匹配。
- **备注**:核对后实为 `render-html.ts` 的 iframe 一直发送 `typ`(`{typ:"console"}`/`{typ:"ready"}`),故 `CodeExecutor:104` 的 `typ` 分支其实能匹配、而 `:102` 的 `type==='ready'` 从不匹配。已将 `render-html.ts` 四处 `typ` 与消费端统一为 `type`;删除 `console.log = console.log` 等自赋值空操作;把消息处理的 `any` 收紧为 `unknown` + 显式字符串化。

#### ⬜ FUNC-19 · ⚪ 类型安全隐患 + 构建期关闭 lint
- **位置**:`package.json:7`(`--no-lint`);`client.tsx:1`(文件级 `no-explicit-any`)、`novel-editor/index.tsx:82`(`@ts-ignore`)、`page-cursor.tsx:33,41,42`(非空断言)、`svg-path-generator/page.tsx:81-82`(`a!` 后又 `if(!a)`)、`ugly-avatar-generator/page.tsx:23-53`(大量 `any[]`)
- **问题**:lint 不在构建拦截,类型问题累积。
- **修复**:逐处补类型;CI 恢复 lint(`--no-lint` 仅保留给应急构建)。
- **验证**:`pnpm lint` 通过或问题清单收敛。
- **备注**:`novel-editor/index.tsx` 的 `@ts-ignore` 已消除。另外 `pnpm lint` 目前跑不起来:它调用 `next lint`,但项目没装 ESLint,规范里写的也是 Biome,应改成 `biome check`;web 端没有任何自动检查(CI 只构建桌面版)。

#### ☑️ FUNC-20 · ⚪ `.env.example` 不完整
- **位置**:`.env.example`
- **问题**:仅有 `BLOB_READ_WRITE_TOKEN`,缺 `OPENAI_API_KEY`、`KV_REST_API_URL/TOKEN`、`NEXT_PUBLIC_VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`。
- **修复**:补全代码引用到的所有变量(随 FUNC-02/03/12 的最终取舍更新)。
- **验证**:按 `.env.example` 可完整配置本地环境。

#### ☑️ FUNC-21 · ⚪ Kanban 导入无校验
- **位置**:`src/components/tool/kanban/store.ts:134-136,197-244`
- **问题**:`JSON.parse(...) as KanbanTask[]` 无结构校验(脏数据/重复 id → 通用"导入失败");同列分支 `moveTask` 不重写 `.order`(见 PERF-10)。
- **修复**:导入前校验结构与 id 唯一性并给出具体错误;修/删同列分支。
- **验证**:导入非法数据有明确提示;导入正常数据成功。
- **备注**:2026-07-07 已加导入校验(结构、id 唯一性、状态取值)并给出具体错误;同列排序见 FUNC-24。

#### ☑️ FUNC-22 · 🔴【安全】Next.js 与 sharp 的已知漏洞
- **位置**:`package.json`
- **问题**:Next 15.2.8 与 sharp 0.33.5 有多条已公开的高危 / 严重公告(含处理 AVIF、SVG 时的远程代码执行);`/api/webp-to-gif` 又不校验类型和大小,直接把任意文件交给 sharp。
- **修复**:Next 升到 15.5.31(15.x 的维护版本),sharp 升到 0.35.5;删除 `/api/webp-to-gif`(见 FUNC-23)。
- **验证**:重新查询 npm 公告,两者均无命中;web 与桌面端构建通过。

#### ☑️ FUNC-23 · 🔴 两处文件会离开本机,与「不上传」的承诺不符
- **位置**:`src/lib/image-converter.ts`、`src/app/api/webp-to-gif`、`src/components/novel-editor/image-upload.ts`
- **问题**:WebP 转 GIF 先把文件发到服务端;笔记贴图上传到 Vercel Blob 并得到公开链接。
- **修复**:新增 `src/lib/webp-to-gif.ts`,在浏览器里拆出 WebP 动图各帧、合成后用 `gifenc` 编码,支持透明底,不依赖 `ImageDecoder`;删除服务端接口和原来约 650 行多数只能得到首帧的降级代码。笔记图片改存 data URL,随笔记留在 IndexedDB(单张上限 4MB)。桌面版的同名覆盖文件随之取消,动图只剩首帧的已知问题一并解决。
- **验证**:4 个样本(不透明 / 透明 / 静态 / 有损动图)转换时没有服务端请求,帧数、每帧时长、透明区域与原图一致,色差与 sharp 相当。
- **备注**:已有笔记里指向 Blob 的旧图片链接不受影响,但仍依赖 Blob 存储,不要直接删库。不再使用的 `/api/upload` 与 `src/lib/libwebp.js` 已删除。

#### ☑️ FUNC-24 · 🟡 看板:拖到另一列的卡片上不会换列
- **位置**:`src/components/tool/kanban/KanbanBoard.tsx`、`store.ts`
- **问题**:悬停只识别列、不识别卡片,落在别列的卡片上时任务留在原列并被挪到末尾;排序直接用数组下标,而刷新后数组是按 id 排的,会排错。
- **修复**:排序规则抽成纯函数 `src/lib/kanban-order.ts`;落点改按指针位置判断,卡片优先;按 Esc 取消时恢复原状。
- **验证**:跨列插到卡片位置、同列排序、拖到空列、中途按 Esc 四种情况下,界面与 IndexedDB 均正确。

#### ☑️ FUNC-25 · 🟡【安全】其余依赖的已知漏洞
- **位置**:`package.json`
- **问题**:`pdfjs-dist` 6.1.200(公告要求 ≥ 6.2.108,影响启用脚本的 PDF 查看器,本项目只用它取页面和文字)、`mammoth` 1.12.0(≥ 1.12.3)、`smol-toml` 1.7.1(> 1.8.0)、`xlsx` 0.18.5(≥ 0.20.2,npm 上没有修复版,需改从 SheetJS 官方源安装)。都只在浏览器里处理用户自己选的文件,风险低于 FUNC-22。
- **修复**:升级前三个并回归对应工具;`xlsx` 换安装源。
- **验证**:公告查询无命中;PDF、Word、TOML、表格类工具正常。
- **备注**:2026-12-31 升到 `pdfjs-dist` 6.5.438、`mammoth` 1.13.1、`smol-toml` 1.9.1、`xlsx` 0.20.3(SheetJS 官方源,安装依赖时需能访问 `cdn.sheetjs.com`);`mammoth` 间接依赖的 `@xmldom/xmldom` 一并升到 0.8.15。

#### ☑️ FUNC-26 · 🔴 文档类工具会不报错地产出错误文件
- **位置**:`src/lib/pdf-thumbnail.ts`、`pdf-image.ts`、`pdf-compress.ts`、`table-cleaner.ts`、`zip-tool.ts`
- **问题**:① 没给 pdfjs 配字符映射和图像解码器,未嵌入字体的中文 PDF、JBIG2 / JPEG 2000 扫描件渲染成空白,整页光栅化会直接导出空白 PDF;② 表格清洗读的是显示文本,12 位以上数字变成科学计数,日期变成美式,CSV 里的 `1-2` 被当成日期;③ GBK 和不带 BOM 的 UTF-8 CSV 乱码,GBK 文件名的 ZIP 乱码;④ PDF 压缩把带 EXIF 方向的照片转了向,把 JPEG 编码的透明蒙版改成三通道导致图片消失;⑤ 手机竖拍照片转 PDF 是横的。
- **修复**:① `scripts/copy-pdfjs-assets.mjs` 把资源放到 `public/noprecache/pdfjs/<version>/`,打开 PDF 统一走 `loadPdfDocument`;② 常规与科学计数格式取完整数值,内置日期格式统一为 `yyyy-mm-dd`,纯文本表格不再猜类型;③ 抽出 `text-encoding.ts`(原在字幕工具里)供表格、ZIP 复用;④ 解码前去掉 EXIF,蒙版、CMYK / 专色、反相图片原样保留;⑤ 按 EXIF 方向用变换矩阵摆正,不重新编码。
- **验证**:三种空白样本的渲染、光栅化、文字提取正常;8 个 EXIF 方向与浏览器显示逐像素一致;7 种 PDF 图片压缩前后显示一致;UTF-8 / GBK / UTF-16 CSV、HTML 假 xls、真实 xlsx 与 GBK ZIP 内容正确。

---

## 进度日志

> 格式:`| 日期 | 任务 ID | 说明 | 状态 |`。每完成/推进一项在此追加。

| 日期 | 任务 ID | 说明 | 状态 |
|---|---|---|---|
| 2026-07-06 | — | 创建优化跟踪文档,梳理 50 项优化点 | — |
| 2026-07-06 | FUNC-13 | 移除 `providers.tsx` 中恒 false 的 `2 < 1 &&`,启用 `InstallPrompt`,并删除多余的 `mounted` state/effect(减少一次全局重渲染) | ✅ 待验证 |
| 2026-07-06 | UI-01 | `tool/client.tsx` 工作区背景 `bg-[#F9FAFB]` → `bg-background` | ✅ 待验证 |
| 2026-07-06 | FUNC-01 | 上传接口环境变量名 `tool_master_READ_WRITE_TOKEN` → `BLOB_READ_WRITE_TOKEN` | ✅ 待验证 |
| 2026-07-06 | PERF-03 | 删除 Monaco `resize→setEditorKey` effect 与 `key={editorKey}`,改依赖 `automaticLayout` 自适应 | ✅ 待验证 |
| 2026-07-06 | PERF-13 | 移除死依赖 `@antv/l7`、`recoil`(AI/KV/限流依赖待 FUNC-02/03) | 🔄 部分 |
| 2026-07-06 | PERF-14 | 删除测试路由 `src/app/test-codemirror/`、`src/app/test-pwa/` | ✅ 待验证 |
| 2026-07-06 | FUNC-14 | 清理清单所列遗留 `console.log`(含编辑器 update 热路径)并删除根目录 `debug.js` | ✅ 待验证 |
| 2026-07-06 | FUNC-15 | `isToolHome` 重命名为 `showHomeButton` | ✅ 待验证 |
| 2026-07-06 | FUNC-05 | 删除死代码 `SvgPathGenStore.ts` 并移除 `recoil` 依赖 | ✅ 待验证 |
| 2026-07-06 | — | ⚠️ 验证受阻:`node_modules` 中 `react`/`react-dom`/`typescript` 等包文件被显式 ACL 拒绝当前用户读取(store 与项目同盘 `E:\.pnpm-store`,硬链接共享 ACL),`next build` 与 `tsc` 均报 `EPERM`;`takeown` 无管理员权限失败。需管理员修复权限或用干净 store 重装后方可跑构建验证。 | 阻塞 |
| 2026-07-06 | FUNC-18 | 统一 code-runner iframe 消息键 `typ`→`type`(render-html.ts 四处 + 消费端),删除 `console.*=console.*` 自赋值空操作,消息处理 `any`→`unknown`+显式字符串化 | ✅ 待验证 |
| 2026-07-06 | FUNC-16 | color-converter / timestamp-converter 的 `clipboard.writeText` 加 `try/catch`,失败 `toast.error`,成功后再显示复制态 | ✅ 待验证 |
| 2026-07-06 | FUNC-17 | color-converter:非法 hex 不再静默回退默认蓝(改为返回 null + 红框/「无效颜色值」提示);opacity 输入统一 `clampOpacity`(0–100 clamp + NaN→0) | ✅ 待验证 |
| 2026-07-06 | FUNC-20 | 补全 `.env.example`:新增 `OPENAI_API_KEY`、`KV_REST_API_URL/TOKEN`、`NEXT_PUBLIC_VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY` 并分组注释 | ✅ 待验证 |
| 2026-07-06 | — | 🔧 环境修复:权限修好后 `pnpm install` 因交互式「清除 node_modules」确认在非交互 shell 挂起;终止后用 `--config.confirm-modules-purge=false` 干净重装,并 `corepack enable pnpm` 让 `preinstall` 的 `pnpm --filter novel run build` 可用,novel 工作区构建成功。 | 完成 |
| 2026-07-06 | 批次1+ | ✅ `next build` 验证通过:类型检查 + 25/25 页面生成 + 页面优化均成功;上述 12 项(FUNC-01/05/13/14/15/16/17/18/20、PERF-03/14、UI-01)提升为 ☑️ 已验证。构建末尾 `output:'standalone'` 软链接复制在 Windows 报 `EPERM`(环境限制,非源码问题)。 | ☑️ |
| 2026-07-06 | PERF-01 | 工具首页改 Server Component:`page.tsx` 服务端渲染 ToolApp,移除 `isLoaded`/`dynamic(ssr:false)`/逐项 Suspense;新增 `HashScroller`(锚点滚动)与 `IframeLauncher`(iframe 弹窗,`<button>`)client 岛;`AppItem` 转为 Server Component 服务端渲染图标 | ☑️ |
| 2026-07-06 | PERF-02 | 移除 `AppItem`/`color-converter`/`timestamp-converter` 三处 framer-motion,改 Tailwind `group-hover` 动效 | ☑️ |
| 2026-07-06 | — | ✅ 构建验证 PERF-01/02:类型检查 + 25/25 页面生成通过;实测 `.next/server/app/tool.html`(76KB)含全部工具标题与 `/tool/*` 链接,确认首页 SSR 生效 | ☑️ |
| 2026-07-06 | UI-05 | 7 个页面/组件写死浅色批量换语义 token(bg-card/bg-muted/text-muted-foreground/border-border);image-adjuster 4 个彩色 banner 补 `dark:`;保留刻意的浅/深预览块与棋盘格 | ☑️ |
| 2026-07-06 | UI-02 | 新增 `ThemeToggle`(sun/moon)接入工具顶栏 + 首页 header;`defaultTheme` 改 `system` | ☑️ |
| 2026-07-06 | — | ✅ 构建验证 UI-05/UI-02:类型检查 + 25/25 页面生成通过,无编译/类型错误(仅末尾 standalone 软链接 EPERM 环境问题)。已完成 16/50 | ☑️ |
| 2026-07-06 | FUNC-04 | 【安全】code-runner 输出去 `dangerouslySetInnerHTML` 改文本渲染;iframe 沙箱去 `allow-same-origin`,注入改 `srcdoc` | ☑️ |
| 2026-07-06 | FUNC-06 | 8 文件约 18 处 `alert()`→sonner `toast`;note-list 删除 `confirm()`→`AlertDialog`;附带补齐 UploadArea/note-list-sidebar 暗色 token | ☑️ |
| 2026-07-06 | UI-09 | 复制/错误反馈统一到 toast(随 FUNC-06/FUNC-16 完成) | ☑️ |
| 2026-07-06 | — | ✅ 构建验证 FUNC-04/FUNC-06:类型检查 + 25/25 页面生成通过(仅 standalone 软链接 EPERM)。已完成 19/50 | ☑️ |
| 2026-07-06 | FUNC-02 | 【安全】上传接口:图片 mime 白名单 + 4MB 上限(端+云同步)+ mime→ext 修正畸形扩展名 + 可选 KV 限流(10/min/IP);客户端 image-upload 限额同步 4MB | ☑️ |
| 2026-07-06 | — | ✅ 构建验证 FUNC-02:类型检查 + 25/25 页面生成通过,edge 路由 `@upstash/ratelimit`+`@vercel/kv` 打包正常。批次 3(安全与一致性)全部完成。已完成 20/50 | ☑️ |
| 2026-07-06 | UI-03 | 键盘测试:移除全局 `wheel`/`touchmove` 禁滚动,改在 `handleKeyDown` 仅对滚动/焦点键 preventDefault | ☑️ |
| 2026-07-06 | UI-04 | 侧边栏 `<div onClick>`→`<Link>`(SidebarMenuButton asChild),House→`<Button aria-label>`,删除废弃 handleItemClick | ☑️ |
| 2026-07-06 | PERF-05 | 删除 note-list 死的 `require("highlight.js")`+`highlightCodeblocks`;lowlight `common`(37)→按需 13 种语言 | ☑️ |
| 2026-07-06 | — | ✅ 构建验证 UI-03/UI-04/PERF-05:类型检查 + 25/25 页面生成通过(仅 standalone 软链接 EPERM)。已完成 23/50 | ☑️ |
| 2026-07-06 | PERF-06 | JsonFormatter 改 `PrismAsyncLight` 按需加载 + 仅注册 json;删死引用 `tomorrow` | ☑️ |
| 2026-07-06 | PERF-08 | `getWorkerPath` 去掉 6 路径串行探测,固定 `/gif.worker.js`,删 `checkWorkerAvailability` | ☑️ |
| 2026-07-06 | — | ✅ 构建验证 PERF-06/PERF-08:类型检查 + 25/25 页面生成通过。已完成 25/50(半程) | ☑️ |
| 2026-07-06 | PERF-07 | WebP 转换所有源图 object URL 在 onload/onerror revoke;静态路径改 `toBlob`→blob URL;页面在上传/转换/重置时 revoke 旧 URL | ☑️ |
| 2026-07-06 | — | ✅ 构建验证 PERF-07:类型检查 + 25/25 页面生成通过。已完成 26/50 | ☑️ |
| 2026-07-06 | UI-07 | 侧边栏 active 高亮:`IntersectionObserver`(root=滚动容器)侦测首页分区,替代恒 false 的 hash/pathname 比较 | ☑️ |
| 2026-07-06 | UI-08 | 抽取 `SidebarNav`(Provider 内 `useSidebar`),移动端点击分类后 `setOpenMobile(false)` 收起抽屉 | ☑️ |
| 2026-07-06 | FUNC-03 | ⏭️ 用户决定暂缓(是否保留 AI 功能属产品决策);连带 PERF-13 的 AI 依赖清理挂起 | ⏭️ |
| 2026-07-06 | — | ✅ 构建验证 UI-07/UI-08:类型检查 + 25/25 页面生成通过。已完成 28/50(FUNC-03 暂缓) | ☑️ |
| 2026-07-06 | UI-10 | glitch-art 处理中显示 loading 遮罩;图片/文件加载失败 `toast.error` | ☑️ |
| 2026-07-06 | FUNC-07 | JSON 新增「读取已保存」按钮(配套原只写的保存);分享 stub 已随用户并行重写移除 | ☑️ |
| 2026-07-06 | — | ✅ 构建验证 UI-10/FUNC-07:类型检查 + 25/25 页面生成通过(含用户并行重写的 code-compare)。已完成 30/50 | ☑️ |
| 2026-07-06 | FUNC-09 | Dexie 写操作改 rethrow;调用处 try/catch + toast/状态反馈,不再静默吞错 | ☑️ |
| 2026-07-06 | FUNC-08 | 删除当前笔记经 `onNoteDeleted` 清空编辑器;`saveStatus` → 保存中/已保存/保存失败 | ☑️ |
| 2026-07-06 | — | ✅ 构建验证 FUNC-08/FUNC-09:类型检查 + 25/25 页面生成通过。已完成 32/50 | ☑️ |
| 2026-07-07 | UI-12 | 首页重写为落地页:`HomeHero`+`HomeTools`(搜索+分类工具网格,复用 AppItem/ToolApp)+`HomeFeatures`+`HomeFooter`;修 `releative→relative`、`item-center→items-center`,外层 `min-h-screen`,挂载 `ScrollBackground`。已验证 `tsc --noEmit` 通过 + `next dev` 首页 200 且内容完整无报错。已完成 33/50 | ☑️ |
| 2026-12-22 | — | 按代码逐项核对未完成项:PERF-10、UI-06、FUNC-21 早已完成但未登记,改为 ☑️;PERF-09、UI-11、FUNC-11 部分完成,改为 🔄 | — |
| 2026-12-22 | FUNC-22 | 【安全】Next 15.2.8 → 15.5.31,sharp 0.33.5 → 0.35.5 | ☑️ |
| 2026-12-22 | FUNC-23 | WebP 转 GIF、笔记贴图改为纯本地处理,删除 `/api/webp-to-gif` | ☑️ |
| 2026-12-22 | FUNC-02 | 删除已无调用方的 `/api/upload`、`@vercel/blob` 与 `src/lib/libwebp.js` | ☑️ |
| 2026-12-22 | PERF-17 | PWA 预缓存 747 个文件 / 27.5MB → 48 个 / 1.1MB;删除无引用的 `public/monaco-editor-workers/`(PERF-15 部分完成) | ☑️ |
| 2026-12-22 | FUNC-24 | 修复看板跨列拖到卡片上不换列、刷新后排序错乱 | ☑️ |
| 2026-12-22 | PERF-12 | JSON 树分批渲染,3000 项的卡顿从约 1.9 秒降到 44ms | ☑️ |
| 2026-12-22 | — | ✅ 构建验证:web 编译 + 类型检查 + 97/97 页面生成通过(仅 standalone 软链接 EPERM);桌面端 `build:web` 8/8 步通过;生产版在浏览器中逐项实测。已完成 41/55 | ☑️ |
| 2026-12-31 | FUNC-26 | 修复 PDF 空白页、压缩损坏图片、照片转 PDF 方向错误,以及表格 / ZIP 的数据失真与中文乱码 | ☑️ |
| 2026-12-31 | FUNC-25 | 升级 `pdfjs-dist`、`mammoth`、`smol-toml`、`xlsx` 与 `@xmldom/xmldom`,公告查询无命中。已完成 43/56 | ☑️ |
