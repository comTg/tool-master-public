# Tool-Master 优化跟踪文档

> 本文档汇总项目在 **UI / 性能 / 功能** 三个维度的优化项,作为后续开发的依据。
> 工作流程:**选取任务 → 实现 → 验证 → 回本文档更新「状态」并在末尾「进度日志」追加一条记录**。
> 创建于 2026-07-06。详细清单中的「状态」字段为进度的唯一权威来源。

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
| 性能 PERF | 5 | 7 | 4 | 16 | 0 |
| UI 交互 | 4 | 8 | 1 | 13 | 0 |
| 功能 FUNC | 4 | 8 | 9 | 21 | 0 |
| **总计** | **13** | **23** | **14** | **50** | **0** |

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

#### ⬜ PERF-01 · 🔴 工具首页放弃 SSR
- **位置**:`src/app/tool/page.tsx:9-80`
- **问题**:整页 `"use client"`,内容藏在 `isLoaded` 的 `useEffect` 之后,服务端只输出骨架屏 → 首屏(FCP/LCP)慢、SEO 抓不到工具链接;`AppItem` 还被 `dynamic(ssr:false)` + 逐项 `Suspense` 包裹,纯属浪费。
- **修复**:改为 Server Component 直接渲染 `ToolApp`;移除 `isLoaded`、`dynamic(ssr:false)`、逐项 `Suspense`;把 hash 滚动逻辑拆到一个很小的 client 子组件。
- **验证**:`查看网页源代码` 首页应含各工具标题/链接;Lighthouse 观察 FCP/LCP 改善。

#### ⬜ PERF-02 · 🔴 AppItem 为 hover 动效引入 framer-motion
- **位置**:`src/components/tool/AppItem.tsx:3,33-42`(另 `color-converter/page.tsx:32-38`、`timestamp-converter/page.tsx:11`)
- **问题**:framer-motion(~40KB+)被拖到访问量最高的首页,只为 icon 缩放旋转;多个路由 bundle 重复引入。
- **修复**:用 Tailwind `transition-transform hover:scale-110 hover:rotate-6` 替代,移除这几处 framer-motion 引用。
- **验证**:`next build` 后对比路由 chunk 体积;目视 hover 效果一致。

#### ⬜ PERF-03 · 🔴 Monaco 编辑器每次 window resize 被销毁重建
- **位置**:`src/components/code-runner/CodeEditor.tsx:53-63,169,188`
- **问题**:`handleResize → setEditorKey(Date.now())` + `key={editorKey}` 强制整体卸载重建;而 `automaticLayout:true` 已能自适应。resize 高频触发 → 严重卡顿。
- **修复**:删除 resize→editorKey 的 effect 与 `key={editorKey}`,依赖 `automaticLayout`;如需手动重排调用 `editorRef.current.layout()`(debounce)。
- **验证**:拖拽窗口大小时编辑器不闪烁、无重新初始化;输入流畅。

#### ⬜ PERF-04 · 🔴 图片压缩在主线程跑大量全分辨率编码
- **位置**:`src/lib/browser-image-transformer.ts:387-398,435-447,555-637`
- **问题**:最坏 ≈ 8×3×12 ≈ 近 300 次同步 `canvas.toBlob`,大图冻结页面数秒;`renderImagePreview` 在每次选项变化(含圆角滑块)时重新编码。
- **修复**:将 `transformImage`/`renderImagePreview` 迁至 Web Worker + `OffscreenCanvas.convertToBlob`,回传进度;复用 `ImageBitmap`、限制二分次数、跳过已落败的 mime。
- **验证**:处理大图时主线程不卡顿(可交互、有进度);产物大小/质量与之前一致。

#### ⬜ PERF-05 · 🔴 note-list 打包整个 highlight.js 却只被注释代码引用
- **位置**:`src/components/novel-editor/index.tsx:39,79-87,93`
- **问题**:顶层 `require("highlight.js")` 让全语言包进入 bundle,唯一调用点已被注释;编辑器实际用 lowlight。
- **修复**:删除 `require("highlight.js")` 与未使用的 `highlightCodeblocks`;`extensions.ts:124` 的 `createLowlight(common)` 改为按需注册实际支持的语言。
- **验证**:`next build` 对比 note-list chunk 体积;编辑器代码块高亮仍正常。

#### ⬜ PERF-06 · 🟡 JsonFormatter 默认视图用不到却全量引入 SyntaxHighlighter
- **位置**:`src/components/tool/json-formatter/JsonFormatter.tsx:4-6,261-288`
- **问题**:`react-syntax-highlighter` Prism 全量 refractor 语言包在顶层引入(默认是 tree 视图);`tomorrow` 主题引入但从不使用。
- **修复**:删除 `tomorrow` 死引用;用 `next/dynamic` 或 `prism-async-light` + `registerLanguage("json")` 按需加载。
- **验证**:切到 syntax 视图前不加载高亮库;高亮显示正常。

#### ⬜ PERF-07 · 🟡 WebP 转换泄漏 object URL 且用 base64 存 state
- **位置**:`src/lib/image-converter.ts:130,227,565,603`(base64 于 `:118,216,592`);`src/app/tool/webp-converter/page.tsx:13`
- **问题**:`createObjectURL` 从不 revoke;结果以 base64(+33% 体积)存入 React state,大图内存占用高。
- **修复**:在 `onload/onerror/finally` 中 revoke;返回 `URL.createObjectURL(blob)` 代替 `toDataURL/readAsDataURL`,新转换时 revoke 上一个 URL。
- **验证**:多次转换后内存无持续增长(DevTools Memory);预览/下载正常。

#### ⬜ PERF-08 · 🟡 getWorkerPath 每次转换串行探测 6 个路径
- **位置**:`src/lib/image-converter.ts:44-68`
- **问题**:动图转换前串行请求 6 个候选路径(多为 404),增加延迟与控制台噪音;worker 固定在 `/gif.worker.js`。
- **修复**:硬编码 `/gif.worker.js`,或探测一次后缓存到模块级变量。
- **验证**:Network 面板转换前无多余 404;GIF 生成正常。

#### ⬜ PERF-09 · 🟡 PNG→SVG 的 WASM 同步编译且被预加载
- **位置**:`src/components/tool/svg-png-converter/PngToSvgConverterTab.tsx:48-65`;`src/app/tool/svg-png-converter/page.tsx:226-230`
- **问题**:`new WebAssembly.Module(buffer)` 同步编译 228KB WASM 阻塞主线程,且默认 tab 下就已加载。
- **修复**:改用 `await WebAssembly.compileStreaming(fetch(...))`;延迟到 PNG→SVG tab 激活后再初始化。
- **验证**:停留在默认 tab 时不请求/编译 WASM;切换后转换正常。

#### ⬜ PERF-10 · 🟡 Kanban 拖拽过程中每帧全表写 IndexedDB(兼修正确性)
- **位置**:`src/components/tool/kanban/KanbanBoard.tsx:108-128`;`src/components/tool/kanban/store.ts:114-186`
- **问题**:`onDragOver` 反复触发 `moveTask`,每次开事务 `put` 所有任务并全量 `set` 重渲染 → 拖拽卡顿;`moveTask` 同列分支不重写 `.order`(潜在 bug,当前被 `reorderTasks` 掩盖)。
- **修复**:拖拽中仅在内存记录目标列/顺序,`dragEnd` 时一次性持久化(debounce);修正或移除同列分支。
- **验证**:拖拽流畅;刷新后顺序/列正确。

#### ⬜ PERF-11 · 🟡 并存两套 IndexedDB 封装库
- **位置**:`dexie`(notes:`src/lib/db.ts`)+ `idb`(kanban:`src/components/tool/kanban/store.ts:4`)
- **问题**:两套重叠抽象增加依赖与维护成本。
- **修复**:统一到 dexie,将 kanban store 迁移过去;移除 `idb` 依赖。
- **验证**:notes 与 kanban 读写均正常;`package.json` 无 `idb`。

#### ⬜ PERF-12 · 🟡 CollapsibleJson 无 memo/虚拟化,重复计算
- **位置**:`src/components/tool/json-formatter/CollapsibleJson.tsx:63,80-81,104-116`
- **问题**:每节点多次重算 `Object.entries/keys`;无 `React.memo` 无窗口化,大 JSON 展开卡顿。
- **修复**:`React.memo` 组件;`useMemo` 缓存 entries;大数组/对象虚拟化(展开时懒渲染子节点)。
- **验证**:大 JSON(如 >5k 节点)展开/折叠流畅。

#### ⬜ PERF-13 · ⚪ 清理死依赖
- **位置**:`package.json`
- **问题**:`@antv/l7`(多 MB,map 页仅占位)、`recoil`(仅一个无人引用的 store 用到,见 FUNC-05)、`@ai-sdk/openai`/`ai`/`@vercel/kv`/`@upstash/ratelimit`/`ts-pattern`(只在全注释的 generate 路由,见 FUNC-03)均为死依赖。
- **修复**:确认无引用后从 `package.json` 移除;`@antv/l7`、`recoil` 可先删。AI/KV/限流依赖与 FUNC-02/FUNC-03 一并决定(实现则保留)。
- **验证**:`next build` 通过;`pnpm why <pkg>` 无生产引用。

#### ⬜ PERF-14 · ⚪ 测试路由进入生产
- **位置**:`src/app/test-codemirror/*`、`src/app/test-pwa/page.tsx`
- **问题**:各自打包一份编辑器/测试代码并可被抓取。
- **修复**:删除,或移出 `app/`,或按 `NODE_ENV` 门控。
- **验证**:构建产物不含这些路由。

#### ⬜ PERF-15 · ⚪ Monaco worker 三处来源冲突
- **位置**:`next.config.js:59-66`(MonacoWebpackPlugin)、`public/monaco-editor-workers/`(7.2MB)、`@monaco-editor/loader`(CDN)
- **问题**:同一批 worker 有三处来源,冗余且易过期。
- **修复**:选定一种策略;若用插件则删除 `public/monaco-editor-workers/` 并锁定本地 loader。
- **验证**:code-runner 正常,Network 无重复/失败 worker 请求。

#### ⬜ PERF-16 · ⚪ heic-to.js(2.18MB)应懒加载
- **位置**:`public/image-compress/assets/vendor/heic-to.js`
- **问题**:图片压缩 iframe 工具中的大文件。
- **修复**:仅在用户选中 HEIC 文件时再动态加载。
- **验证**:非 HEIC 流程不加载该脚本。

---

## 二、UI / 交互优化(UI)

> 核心背景:暗色模式在 token 层(`globals.css` 完整 `.dark` oklch)已接好,但 ① 全站无主题切换入口(`setTheme` 从未调用),② 外壳与约 15 个页面写死浅色 → 暗色模式既进不去、进去也半黑半白。

#### ⬜ UI-01 · 🔴 工具工作区背景写死浅色
- **位置**:`src/app/tool/client.tsx:181`
- **问题**:`bg-[#F9FAFB]` 无 `dark:`,而侧边栏/Card 会变暗 → 深色轨 + 深色卡片浮在白底上。
- **修复**:改为 `bg-background`(或 `bg-muted/40`)。
- **验证**:暗色模式下内容区与侧边栏一致。

#### ⬜ UI-02 · 🔴 无主题切换器,暗色模式不可达
- **位置**:`src/app/providers.tsx:64-70`
- **问题**:`defaultTheme="light"` 且无处调用 `setTheme`,所有暗色 CSS 是死的。
- **修复**:在工具顶栏(`client.tsx:182`)与首页(`HomeHeader.tsx`)加 next-themes 切换按钮(sun/moon);考虑 `defaultTheme="system"`。**注意需先做 UI-01/UI-05 否则切换后显示破碎。**
- **验证**:切换按钮可在明/暗间切换且刷新保持;各页显示协调。

#### ⬜ UI-03 · 🔴 键盘测试工具全局禁用滚动
- **位置**:`src/app/tool/keyboard-tester/page.tsx:87-88`
- **问题**:挂载期间对 `wheel`/`touchmove` 全局 `preventDefault`,移动端整页无法滚动,桌面滚轮失效。
- **修复**:移除全局监听;若只为防按键跳动,则在 `handleKeyDown` 内仅对 `Space/Arrow/Tab` 等 `preventDefault`。
- **验证**:该工具页可正常滚动(含移动端),按键测试功能不受影响。

#### ⬜ UI-04 · 🔴 主导航为 `<div onClick>`,键盘/读屏不可用
- **位置**:`src/app/tool/client.tsx:132-142,148-155,184`;`src/components/tool/AppItem.tsx:53`
- **问题**:无 `role`/`tabIndex`/`aria-label`,无法聚焦或键盘激活,读屏不识别。
- **修复**:侧边栏项用 `SidebarMenuButton asChild` 包 `<Link>`;`House` 用 `<Button variant="ghost" size="icon" aria-label="返回工具首页">`;AppItem iframe 分支改 `<button>`。
- **验证**:Tab 可聚焦、Enter 可激活;读屏正确朗读。

#### ⬜ UI-05 · 🟡 约 15 个页面写死浅色破坏暗色模式
- **位置**:`page.tsx`、`AppItem.tsx:31,46`、`color-converter/page.tsx:22,205,275`、`timestamp-converter/page.tsx:21,23,274,279`、`glitch-art/page.tsx:237,243,266,298-302`、`image-adjuster/page.tsx`(多处 `bg-white`/`bg-gray-50`/状态 banner)、`webp-converter/page.tsx:68,81,82,85`、`note-list/page.tsx:31,47`
- **问题**:`bg-white`/`bg-gray-*`/`text-gray-*`/彩色 banner 无 `dark:`,在会变暗的容器上错误反色。
- **修复**:批量替换为语义 token:`bg-white→bg-card`、`bg-gray-50/100→bg-muted`、`text-gray-500→text-muted-foreground`、`border-gray-*→border-border`;彩色 banner 补 `dark:` 变体。参考已规范的 `text-compare`/`qr-code` 页。
- **验证**:逐页在明/暗模式目视检查对比度与配色。

#### ⬜ UI-06 · 🟡 20 个工具无全局搜索
- **位置**:`src/app/tool/client.tsx:37-63`(现成 `SidebarInput` 未用,见 `ui/sidebar.tsx:321`)
- **问题**:侧边栏只有 5 个分类锚点,找具体工具需回首页滚动扫视。
- **修复**:加 `SidebarInput` 或 Command 面板,按 title/description 过滤 `ToolApp` 并直达 `href`;可在分类下列出工具。
- **验证**:输入关键字能过滤并跳转到对应工具。

#### ⬜ UI-07 · 🟡 侧边栏 active 态永远不匹配
- **位置**:`src/app/tool/client.tsx:91-96`
- **问题**:用带 `#hash` 的 url 比 `pathname`(无 hash),`isItemActive` 恒 false,当前分类从不高亮。
- **修复**:由 `pathname→分类 id` 映射,或用 `IntersectionObserver` 观察各 section 决定 active,比较时去掉 hash。
- **验证**:切换分类/滚动时对应项高亮。

#### ⬜ UI-08 · 🟡 移动端选完分类后侧边栏不关闭
- **位置**:`src/app/tool/client.tsx:77-80`
- **问题**:`handleItemClick` 只 `router.push`,未 `setOpenMobile(false)`,抽屉挡住内容。
- **修复**:`useSidebar()` 取 `setOpenMobile`,点击/导航后关闭。
- **验证**:移动端点分类后抽屉自动收起并滚动到位。

#### ⬜ UI-09 · 🟡 复制/错误反馈机制不统一
- **位置**:见 `FUNC-06`(alert→toast)与 `FUNC-16`(clipboard 错误处理)
- **问题**:webp 用原生 `alert()`;color/timestamp 的 `clipboard.writeText` 无 `.catch()`,失败仍显示"已复制";四套反馈模式并存。
- **修复**:统一到 sonner `toast`,clipboard 加 `try/catch`,成功回调后再提示。**本项与 FUNC-06/FUNC-16 为同一批工作,统一在功能维度实现。**
- **验证**:各复制/失败场景均为一致的 toast 反馈。

#### ⬜ UI-10 · 🟡 glitch-art 有 isProcessing 却从不渲染
- **位置**:`src/app/tool/glitch-art/page.tsx:30,59,86`(state 未在 JSX 使用)
- **问题**:大图应用滤镜时无 loading,界面像卡死;`handleImageUpload:39` 也缺图片加载失败处理。
- **修复**:处理中在预览 Card 上显示 loading/禁用态;为图片加载加 `onerror` 反馈。
- **验证**:处理大图时可见 loading;加载坏图有错误提示。

#### ⬜ UI-11 · 🟡 固定像素宽高在小屏溢出
- **位置**:`qr-code/page.tsx:20`(`w-[400px]`)、`webp-converter/page.tsx:77`(`h-[500px]`)、`note-list/page.tsx:31,43`(`w-1/4`+`h-screen`)
- **问题**:窄屏溢出/区域被挤压/双重滚动。
- **修复**:固定尺寸加 `md:`/`lg:` 门控,移动端改 `w-full max-w-*`、`min-h`/自动高度并堆叠(可用 `use-mobile`)。
- **验证**:360px 宽视口下无横向溢出、布局合理。

#### ⬜ UI-12 · 🟡 首页几乎空白 + `releative` 拼写错误
- **位置**:`src/app/page.tsx:5`;`src/components/home/HomeHeader.tsx`
- **问题**:只渲染 fixed 的 header(脱离文档流),wrapper 塌陷为 ~0 高;`releative` 拼错致 `position:relative` 未生效。
- **修复**:补真实落地内容(hero + 复用 `AppItem` 的工具预览网格),wrapper 加 `min-h-screen`,修正 `releative→relative`。
- **验证**:首页有完整内容且不塌陷。

#### ⬜ UI-13 · ⚪ 其余低优先级 UI 杂项
- **内容**:① icon-only 按钮补 `aria-label`(全站仅 3 个,如 `timestamp-converter/page.tsx:29-44`);② 统一页面容器 max-width(现 `mx-auto p-6` 无 max-w 等不一致);③ `AppItem` 手写卡片改用共享 `ui/card`;④ `data/tools.ts` 描述均以"支持…"开头,措辞单调;⑤ `globals.css` token 定义两遍(HSL+oklch),`--success` 引用未定义(`:556,608-611`);⑥ `Document.tsx:17` 在 App Router 用了 Pages 的 `next/head`(应移到 `layout.tsx` 的 `metadata.icons`);⑦ 图片压缩 iframe 项(`data/tools.ts:96-103`)缺 `bgColor`。
- **修复**:按上述逐条处理。
- **验证**:目视一致性 + `next build` 无警告。

---

## 三、功能 / 代码质量优化(FUNC)

> 说明:`package.json` 的 `build: "next build --no-lint"` 关闭了构建期 lint,导致下列死代码/`any` 不被拦截(见 FUNC-19)。

#### ⬜ FUNC-01 · 🔴 上传接口环境变量名写错 → 永远 401
- **位置**:`src/app/api/upload/route.ts:7`
- **问题**:检查 `tool_master_READ_WRITE_TOKEN`,实际应为 `BLOB_READ_WRITE_TOKEN`;导致 novel 编辑器图片上传恒 401。
- **修复**:改为 `if (!process.env.BLOB_READ_WRITE_TOKEN)`。
- **验证**:配置 token 后上传成功返回 URL。

#### ⬜ FUNC-02 · 🔴【安全】上传接口无鉴权/无限制的公开 blob 中继
- **位置**:`src/app/api/upload/route.ts:13-25`
- **问题**:`put(..., {access:"public"})` 无 auth / 无限流 / 无大小上限 / 无类型白名单,任何人可往你账号写公开文件;`fileType` 拼接产生畸形扩展名(`image/svg+xml→.svg+xml`)。
- **修复**:content-type 白名单校验 + 最大体积限制 + 用现成 `@upstash/ratelimit`(按 `x-forwarded-for`)限流;mime→ext 映射取扩展名。
- **验证**:超大/非白名单/超频请求被拒;正常图片上传通过。

#### ⬜ FUNC-03 · 🔴 `/api/generate` 整体被注释,AI 功能全 405
- **位置**:`src/app/api/generate/route.ts:10-129`
- **问题**:无 `POST` 导出,novel 编辑器 AI(continue/improve/zap、slash-command)全部 405;5 个 import 未使用。
- **修复**:实现/取消注释处理器(并接入已注释的 Upstash 限流),或删除该路由及其死 import(并联动 PERF-13 移除依赖)。
- **验证**:实现则 AI 功能可用;删除则相关入口不再报 405。

#### ⬜ FUNC-04 · 🔴【安全】code-runner 原始 HTML 注入 + iframe 沙箱失效
- **位置**:`src/components/code-runner/CodeExecutor.tsx:69,566`
- **问题**:用 `dangerouslySetInnerHTML` 渲染执行输出;iframe `sandbox="allow-scripts allow-same-origin"` 同时开启等于无沙箱,粘贴代码可读本站 `localStorage`/IndexedDB(笔记、看板)。
- **修复**:输出按文本渲染(`{output.content}`/转义);从 runner iframe 去掉 `allow-same-origin`。
- **验证**:输出中的 HTML/脚本不执行;执行代码无法访问 app 源的存储。

#### ⬜ FUNC-05 · 🟡 Recoil 是死代码,状态管理混乱
- **位置**:`src/components/shared/SvgPathGenStore.ts`(唯一引用 recoil,自身无人引用;树中无 `RecoilRoot`)
- **问题**:SVG 工具实际用 `SvgPathContext`;recoil 依赖与该 store 全为死代码。全站混用 zustand + Context + Dexie + idb。
- **修复**:删除 `SvgPathGenStore.ts` 并移除 `recoil` 依赖(联动 PERF-13);IndexedDB 统一(联动 PERF-11)。
- **验证**:SVG 路径生成器功能正常;`next build` 通过。

#### ⬜ FUNC-06 · 🟡 约 20 处 `alert()`/`confirm()`(已挂 sonner)
- **位置**:`json-formatter/JsonFormatter.tsx:98`、`note-list-sidebar.tsx:29,52,61`、`webp-converter/UploadArea.tsx:29,40`、`webp-converter/page.tsx:50,53`、`kanban/KanbanBoard.tsx:150,181`、`svg-png-converter/*`、`code-compare/CodeCompareContainer.tsx:42,57,72,81`
- **问题**:阻塞式原生弹窗,体验与 a11y 差,而全局已挂 `<Toaster/>`。
- **修复**:统一替换为 `toast.success/error`;确认类交互用非阻塞确认(如 AlertDialog)。
- **验证**:相关操作反馈均为 toast/对话框,无原生 alert。

#### ⬜ FUNC-07 · 🟡 无效功能:分享按钮 stub / JSON "保存"只写不读
- **位置**:`code-compare/CodeCompareContainer.tsx:85-88`(分享仅 `alert("尚未实现")`);`json-formatter/JsonFormatter.tsx:96-99`(写 `localStorage.savedJson` 但从不读取)
- **问题**:两个可见但无实际作用的控件。
- **修复**:分享→实现 URL/状态分享或先隐藏按钮;JSON 保存→加"读取已保存"动作或移除按钮。
- **验证**:控件行为符合预期(有效或已移除)。

#### ⬜ FUNC-08 · 🟡 删除当前笔记后编辑器残留 + saveStatus 无意义
- **位置**:`note-list-sidebar.tsx:43-48`;`note-list/page.tsx:9,45`;`note-editor.tsx:17,28`
- **问题**:删除正打开的笔记后父组件 `selectedNote` 未清,编辑器继续对已删 id 自动保存;`saveStatus` 只有 "Saved" 一态。
- **修复**:传 `onDeleted` 回调,删除当前笔记时清空 `selectedNote`;`saveStatus` 走 `Saving→Saved/Error`。(对应 `TODO.md` 未完成的"样式和用户体验优化")
- **验证**:删除当前笔记后编辑器清空;保存过程有状态反馈。

#### ⬜ FUNC-09 · 🟡 Dexie 层吞掉所有错误,无用户反馈
- **位置**:`src/lib/db.ts:25-80`
- **问题**:每个操作 catch 后只 `console.error`,`addNote` 失败时"新建"按钮静默无效,更新/删除失败不可见。
- **修复**:改为 rethrow 或返回可判别结果,调用处 `toast` 提示失败。
- **验证**:模拟 IDB 失败时有可见错误提示。

#### ⬜ FUNC-10 · 🟡 QR "扫描"无摄像头 + object URL 泄漏
- **位置**:`src/components/qr-scanner.tsx:19,25-26,66,78`
- **问题**:只支持上传/粘贴/拖拽,无 `getUserMedia` 实时扫描;替换图片时未 revoke 上一个 `imageUrl`。
- **修复**:增加可选摄像头扫描路径与"摄像头不可用"降级提示;设置新 `imageUrl` 前 revoke 旧的。
- **验证**:摄像头可用时能实时识别,不可用有降级;多次换图内存不增长。

#### ⬜ FUNC-11 · 🟡 所有上传路径无大小限制
- **位置**:`webp-converter/UploadArea.tsx:45`、`qr-scanner.tsx:19`、`image-adjuster/page.tsx:192`、`api/upload/route.ts`、`api/webp-to-gif/route.ts:15-19`(服务端整文件进 Buffer 跑 sharp)
- **问题**:超大文件可致标签页卡死或服务端内存飙升。
- **修复**:客户端 + 服务端加最大体积限制并给出清晰错误。
- **验证**:超限文件被拒并提示;正常文件通过。

#### ⬜ FUNC-12 · 🟡 推送订阅存于模块级变量,生产不可用
- **位置**:`src/app/actions.ts:9-10,14,50-53`
- **问题**:`let subscription = null` 在 serverless/edge 下不持久且跨用户共享;VAPID key 默认空且不在 `.env.example`。
- **修复**:订阅持久化到 KV/DB(按用户键),补充 VAPID 环境变量文档;若仅为 test-pwa demo 则移除。
- **验证**:实现则跨请求/用户订阅有效;或该功能已移除。

#### ⬜ FUNC-13 · ⚪ `2 < 1` 永久禁用 PWA 安装提示
- **位置**:`src/app/providers.tsx:73`
- **问题**:`{mounted && 2 < 1 && <InstallPrompt/>}` 中 `2<1` 恒 false,完好的 InstallPrompt 从不渲染;`mounted` state+effect 还徒增一次全局重渲染。
- **修复**:去掉 `2 < 1 &&`(如确需展示);若不需要则连同 `mounted` state/effect 一并删除。
- **验证**:符合安装条件时提示出现,或已彻底移除且无多余渲染。

#### ⬜ FUNC-14 · ⚪ 清理遗留 console.log 与死文件 debug.js
- **位置**:`client.tsx:78`、`note-editor.tsx:29`、`actions.ts:23,34`、`install-prompt.tsx:50,52`、`novel-editor/index.tsx:57,59,70`(编辑器每次 update)、`PngToSvgConverterTab.tsx:222,228`、`code-compare/*`、`code-runner/*`;根目录 `debug.js`(无人引用)
- **问题**:生产噪音,热路径(编辑器 update)有额外开销。
- **修复**:删除这些日志(或用 dev 门控日志 / Next `compiler.removeConsole`);删除 `debug.js`。
- **验证**:生产 console 干净;`debug.js` 已删。

#### ⬜ FUNC-15 · ⚪ `isToolHome` 命名与含义相反
- **位置**:`src/app/tool/client.tsx:83-85`
- **问题**:`isToolHome = pathname !== "/tool"` 实际是"不在工具首页",易误导。
- **修复**:重命名为 `isOnSubTool` / `showHomeButton`。
- **验证**:重命名后行为不变(House 按钮仍在子工具页显示)。

#### ⬜ FUNC-16 · ⚪ clipboard 写入无错误处理/不安全上下文
- **位置**:`timestamp-converter/page.tsx:74-78`;`color-converter/page.tsx:183-187`
- **问题**:`clipboard.writeText` 无 `try/catch`,HTTP/权限拒绝时未处理拒绝,用户仍看到"已复制"。
- **修复**:`await` + `catch`,失败 toast;成功后再显示复制态。(与 UI-09 同批,QR/JSON 已做对)
- **验证**:非安全上下文/拒绝权限时有失败提示,不误显成功。

#### ⬜ FUNC-17 · ⚪ color-converter 输入校验缺失
- **位置**:`src/app/tool/color-converter/page.tsx:51-72,253,261`
- **问题**:`normalizeColor` 对非法 hex 静默回退默认蓝色(错字被吞);opacity 用 `parseInt` 无 clamp/NaN 守卫(清空→`NaN`,输入 150→alpha 1.50)。
- **修复**:非法输入显示"无效颜色"态;opacity clamp 到 0–100 并对 NaN 回退。
- **验证**:非法 hex 有提示不静默变色;opacity 边界输入正确。

#### ⬜ FUNC-18 · ⚪ code-runner 死代码与可疑消息键
- **位置**:`src/components/code-runner/CodeExecutor.tsx:102,104,107,208-211`
- **问题**:`console.log = console.log` 等自赋值空操作;`:104` 监听 `e.data.typ === 'console'`(疑拼写,`:102` 用 `type`)致该分支不匹配;`:107` 用 `any`。
- **修复**:删除空操作;核对并统一消息键为 `type`;补类型。
- **验证**:iframe/worker 输出路径消息正确匹配。

#### ⬜ FUNC-19 · ⚪ 类型安全隐患 + 构建期关闭 lint
- **位置**:`package.json:7`(`--no-lint`);`client.tsx:1`(文件级 `no-explicit-any`)、`novel-editor/index.tsx:82`(`@ts-ignore`)、`page-cursor.tsx:33,41,42`(非空断言)、`svg-path-generator/page.tsx:81-82`(`a!` 后又 `if(!a)`)、`ugly-avatar-generator/page.tsx:23-53`(大量 `any[]`)
- **问题**:lint 不在构建拦截,类型问题累积。
- **修复**:逐处补类型;CI 恢复 lint(`--no-lint` 仅保留给应急构建)。
- **验证**:`pnpm lint` 通过或问题清单收敛。

#### ⬜ FUNC-20 · ⚪ `.env.example` 不完整
- **位置**:`.env.example`
- **问题**:仅有 `BLOB_READ_WRITE_TOKEN`,缺 `OPENAI_API_KEY`、`KV_REST_API_URL/TOKEN`、`NEXT_PUBLIC_VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`。
- **修复**:补全代码引用到的所有变量(随 FUNC-02/03/12 的最终取舍更新)。
- **验证**:按 `.env.example` 可完整配置本地环境。

#### ⬜ FUNC-21 · ⚪ Kanban 导入无校验
- **位置**:`src/components/tool/kanban/store.ts:134-136,197-244`
- **问题**:`JSON.parse(...) as KanbanTask[]` 无结构校验(脏数据/重复 id → 通用"导入失败");同列分支 `moveTask` 不重写 `.order`(见 PERF-10)。
- **修复**:导入前校验结构与 id 唯一性并给出具体错误;修/删同列分支。
- **验证**:导入非法数据有明确提示;导入正常数据成功。

---

## 进度日志

> 格式:`| 日期 | 任务 ID | 说明 | 状态 |`。每完成/推进一项在此追加。

| 日期 | 任务 ID | 说明 | 状态 |
|---|---|---|---|
| 2026-07-06 | — | 创建优化跟踪文档,梳理 50 项优化点 | — |
