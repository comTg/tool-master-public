# PDF 编辑器 · 维护说明

`/tool/pdf-editor`。改字、批注、页面整理、表单、签章、涂黑、加密，全部在浏览器里完成。

## 分层

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 界面 | `src/components/tool/pdf-editor/` | `editor.ts` 是控制器：改文档走 `editor.act(op, args)`，只读和导出走 `editor.ask(op, args)`。界面不解析 PDF |
| 接口 | `src/lib/pdf-editor/protocol.ts`、`client.ts` | 所有 op 的参数与返回类型，以及类型化的 RPC。加功能先改这里 |
| Worker | `src/lib/pdf-editor/worker.ts` | 加载 wasm 和字体，按到达顺序串行执行 op（编辑操作有先后依赖） |
| 引擎 | `src/lib/pdf-editor/engine/` | 读写 PDF 对象与内容流（`@cantoo/pdf-lib` 只用低层对象），撤销重做、导出都在这里。不依赖 DOM，node 里能直接跑 |
| 渲染 | `engine/pdfium.ts` | PDFium 只把字节画成位图，不改文档，状态随时可以丢掉重开 |

坐标一律是视图坐标：单位 pt，左上角原点，y 向下，已计入页面旋转和裁剪框。

`engine/store.ts` 是文档仓库：所有写入走事务，撤销就是把旧对象放回去；给 PDFium 的是「打开时重排一次的基准字节 + 改过对象的增量尾巴」；导出则整个重写，只写可达对象。

## 改字是怎么写回去的

1. `interp.ts` 解释页面内容流，记下每个字形的位置和它来自哪条操作符；`segment.ts` 把字形归成行和段落。
2. 编辑时（`session.ts`）只改段落里的字符单元。`text.ts` 重新排版：没动过的行照搬原位置；能用原字体字形的就用原字体，缺字或换字体时用「供体字体」（`donor.ts`，HarfBuzz 整形，`hb-subset` 子集化后嵌入）。
3. 写回（`edit.ts`）是对内容流做字节级替换：摘掉原字形（同一行后续文字的位置不动），在原层叠位置插入新文本对象。没被点名的操作符一个字节都不变。
4. 预览和提交走同一个生成函数，看到的就是写进去的。新段落带 `PeBlock` 标记，重新打开时按它还原折行和段宽。

本引擎加的水印、背景、页眉页脚、贝茨号带 `PeDeco` 标记，不参与正文切分，只能在各自的对话框里改。

## 涂黑为什么是真删

`redact.ts` 不是盖一个黑块：

- 命中的字形从内容流里删掉；图片整张移除，或解出像素、涂黑后重新嵌入（解不出像素就整张删）。
- 完全落在框内的路径删掉；框下的批注和表单域一并移除。
- 清掉内容流之外的残留：`ActualText` / `Alt`、结构树上的替代文字、页面缩略图和私有数据、共享资源字典里不再使用的旧对象。
- 导出只写可达对象，被替换掉的旧内容流不会留在文件里。

只被框住一部分的矢量图形不会裁开，只是盖住，界面按数量提示。书签、文档信息、表单值不在涂黑范围内，元数据用「清理元数据」处理。

## 资源与版本号

| 资源 | 脚本 | 产物（`public/noprecache/` 下） |
| --- | --- | --- |
| 补字字体、许可文本 | `pnpm pdf-editor:assets` | `pdf-editor/<版本>/` |
| HarfBuzz 整形与子集化 | `pnpm harfbuzz:assets` | `harfbuzz/<harfbuzzjs 版本>/` |

`/noprecache/` 按一年强缓存，内容变了就要换目录名：

- **换字体、改裁剪字符集**：`scripts/fetch-pdf-editor-assets.mjs` 的 `ASSETS_VERSION` 和 `src/lib/pdf-editor/assets.ts` 的 `PDF_EDITOR_ASSETS_VERSION` 一起加一。
- **升级 `@embedpdf/pdfium`**：不用管版本号。`pdfium.wasm` 由打包器产出，文件名带内容哈希。
- **升级 `harfbuzzjs`**：`scripts/copy-harfbuzz-assets.mjs` 的 `EXPECTED_VERSION` 和 `src/lib/font-subset.ts` 的 `HARFBUZZ_VERSION` 一起改。
- 升级任何依赖或换字体，同步 [第三方许可声明](../THIRD_PARTY_NOTICES.md)。

字体缓存在 `node_modules/.cache/pdf-editor-fonts/`。下载源是 google/fonts 的 `main` 分支（没有固定提交），国内可用 `PDF_EDITOR_FONT_BASE_URL` 换镜像。缺字体时构建只警告。

### 桌面版用系统字体

安装包不带这些字体。桌面构建用 `desktop/overlay/` 下的同名文件换掉 `src/lib/pdf-editor/fonts.ts`，改读 Windows 自带的：中文优先思源黑体 / 宋体（Windows 11 近期版本自带），没有就用微软雅黑 / 宋体；西文用 Arial、Times New Roman、Courier New。它们的嵌入许可（OS/2 `fsType`）都是「可编辑嵌入」，允许把用到的字形写进文档。

加新的供体字体时，`Family.twins` 要写清哪些原字体与它同款：加粗、变斜会据此直接换字体，写宽了会把别的字体换掉。

## 测试

```bash
pnpm pdf-editor:assets && pnpm harfbuzz:assets
pnpm test:pdf-editor                                   # 引擎；本机有 pymupdf / openssl 时多做第三方核对
PDF_EDITOR_URL=http://localhost:3000/tool/pdf-editor \
  pnpm test:pdf-editor:ui                              # 界面；需要站点已在运行、本机装有 Chrome
```

两条命令都靠 `--experimental-strip-types`，要 Node 22.6 以上。界面用例按类名、`aria-label`、按钮文字和 `title` 找控件，改这些名字要同步用例。

## 已知限制

- 竖排和镜像文字不能改字（能查找、选取、涂黑）。
- 没做过 OCR 的扫描件搜不到字。
- 签章只支持 RSA，没有时间戳和吊销检查；校验只说明内容是否完整，不验证证书链；自签证书在其他阅读器里显示「身份未验证」。
- 签名后再改内容会让旧签名失效。
- 网页版的补字字体只含 GBK 汉字与常用符号，之外的生僻字和 emoji 补不了；桌面版取决于系统字体。
- 加密文件编辑后导出、签名都不带加密，界面会提示；作者禁止修改且没给权限密码时只读。
- 整份文件在内存里处理，没有针对超大文件做分块。

## 踩过的坑

- `next.config.js` 里自定义的 `webpack` 函数实际从未执行：`next-plugin-less` 在找不到可复制的 sass 规则时提前返回，不再调用它。所以 Worker 和 wasm 都不依赖那段配置：Worker 用 `new Worker(new URL("./worker.ts", import.meta.url))`，`pdfium.wasm` 用 Next 默认的 `new URL(…, import.meta.url)` 资源规则，HarfBuzz 从 `public/` 加载。以后别指望往那里加规则能生效；反过来，哪天它开始生效了，里面把所有 `.wasm` 当模块的那条规则会让 PDFium 加载失败，要加上 `dependency: { not: ["url"] }`。
- HarfBuzz 整形库不能交给 webpack 打包（胶水层里有只给 Node 用的 `import("module")`），由 Worker 带 `webpackIgnore` 动态导入。
- 每个字体文件独占一个 `hb-subset` 实例：它的内存上限约 65MB，混用会把大字体挤爆，而且内存不足时可能静默丢掉字形表仍报成功。
- `@cantoo/pdf-lib` 解密字面字符串后不重新转义，`store.ts` 顶部打了补丁，升级时确认还需不需要。
