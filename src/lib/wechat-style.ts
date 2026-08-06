// Markdown → 微信公众号排版的纯逻辑。
//
// **核心约束**：公众号编辑器在粘贴时会剥离 `<style>` 标签、class 与 id，只保留元素上的
// `style="..."` 内联样式。所以这里做的事情就是：把渲染好的 HTML 走一遍 DOM，
// 按主题给每个标签写上内联样式，并把公众号不支持的元素（复选框、代码高亮的 class）
// 替换成等效的内联写法。
//
// 代码高亮同理：highlight.js 输出的是 `<span class="hljs-keyword">`，class 会被剥离，
// 因此必须把 token 颜色也内联到 span 上。
// 全程在浏览器本地完成，文稿不上传。

export type WechatThemeId = "default" | "minimal" | "darkCode";

/** 主题的取色，tagStyles 由此派生，避免三套主题各写一份重复的样式表。 */
interface ThemeVars {
  /** 主题色：标题装饰、链接、引用左边框 */
  accent: string;
  /** 正文颜色 */
  text: string;
  /** 次要文字（引用、表头说明） */
  muted: string;
  border: string;
  quoteBg: string;
  /** 代码块背景与前景 */
  codeBg: string;
  codeFg: string;
  /** 行内代码 */
  inlineCodeBg: string;
  inlineCodeFg: string;
  /** 代码块 token 配色 */
  tokens: "light" | "dark";
  /** 一级标题装饰风格 */
  headingStyle: "bar" | "plain";
}

export interface WechatTheme {
  id: WechatThemeId;
  label: string;
  description: string;
  vars: ThemeVars;
}

export const WECHAT_THEMES: Record<WechatThemeId, WechatTheme> = {
  default: {
    id: "default",
    label: "默认（微信绿）",
    description: "标题带色块、浅色代码块，适合大多数技术与资讯类文章",
    vars: {
      accent: "#07c160",
      text: "#3f3f3f",
      muted: "#8c8c8c",
      border: "#e8e8e8",
      quoteBg: "#f7f7f7",
      codeBg: "#f6f8fa",
      codeFg: "#24292e",
      inlineCodeBg: "rgba(27,31,35,0.06)",
      inlineCodeFg: "#c7254e",
      tokens: "light",
      headingStyle: "bar",
    },
  },
  minimal: {
    id: "minimal",
    label: "极简（黑白灰）",
    description: "无色块无强调色，全篇黑白灰，适合严肃与长文阅读",
    vars: {
      accent: "#333333",
      text: "#404040",
      muted: "#999999",
      border: "#e5e5e5",
      quoteBg: "#fafafa",
      codeBg: "#f7f7f7",
      codeFg: "#333333",
      inlineCodeBg: "rgba(0,0,0,0.05)",
      inlineCodeFg: "#333333",
      tokens: "light",
      headingStyle: "plain",
    },
  },
  darkCode: {
    id: "darkCode",
    label: "深色代码块",
    description: "正文浅色、代码块深色高对比，适合代码占比高的文章",
    vars: {
      accent: "#3f7ef7",
      text: "#3f3f3f",
      muted: "#8c8c8c",
      border: "#e8e8e8",
      quoteBg: "#f5f7fb",
      codeBg: "#282c34",
      codeFg: "#abb2bf",
      inlineCodeBg: "rgba(63,126,247,0.1)",
      inlineCodeFg: "#3f7ef7",
      tokens: "dark",
      headingStyle: "bar",
    },
  },
};

export const WECHAT_THEME_LIST = Object.values(WECHAT_THEMES);

export interface WechatInlineOptions {
  theme: WechatThemeId;
  /** 正文字号（px）。公众号常用 15~16px */
  fontSize: number;
  /** 是否在链接后面补上 URL 文本（公众号会剥掉非白名单外链的可点击性） */
  appendLinkUrl: boolean;
  /** 代码块是否显示语言标签 */
  showCodeLanguage: boolean;
}

export const DEFAULT_WECHAT_OPTIONS: WechatInlineOptions = {
  theme: "default",
  fontSize: 15,
  appendLinkUrl: true,
  showCodeLanguage: true,
};

// ---------------------------------------------------------------- 样式表

/** 按主题与字号生成「标签名 → 内联样式」表。 */
function buildTagStyles(vars: ThemeVars, fontSize: number): Record<string, string> {
  const bodyFont = `font-size:${fontSize}px;line-height:1.75;color:${vars.text};letter-spacing:0.03em;word-break:break-word`;
  const headingBase = `margin:1.6em 0 0.8em;font-weight:bold;line-height:1.4;color:${vars.headingStyle === "bar" ? vars.accent : "#222222"}`;

  return {
    // 根容器：公众号编辑器里最外层用 section 更稳（p 会被拆开）
    root: `${bodyFont};font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue","Microsoft YaHei",sans-serif`,
    h1: `${headingBase};font-size:${Math.round(fontSize * 1.5)}px;text-align:center`,
    h2:
      vars.headingStyle === "bar"
        ? `${headingBase};font-size:${Math.round(fontSize * 1.3)}px;padding-left:10px;border-left:4px solid ${vars.accent}`
        : `${headingBase};font-size:${Math.round(fontSize * 1.3)}px;padding-bottom:6px;border-bottom:1px solid ${vars.border}`,
    h3: `${headingBase};font-size:${Math.round(fontSize * 1.15)}px`,
    h4: `${headingBase};font-size:${fontSize}px`,
    h5: `${headingBase};font-size:${fontSize}px`,
    h6: `${headingBase};font-size:${fontSize}px;color:${vars.muted}`,
    p: `margin:0 0 1.2em;${bodyFont}`,
    a: `color:${vars.accent};text-decoration:none;border-bottom:1px solid ${vars.accent}`,
    strong: "font-weight:bold;color:inherit",
    em: "font-style:italic",
    del: "text-decoration:line-through;color:inherit",
    ul: `margin:0 0 1.2em;padding-left:1.6em;list-style-type:disc;${bodyFont}`,
    ol: `margin:0 0 1.2em;padding-left:1.6em;list-style-type:decimal;${bodyFont}`,
    li: "margin:0.4em 0",
    blockquote: `margin:0 0 1.2em;padding:12px 16px;background:${vars.quoteBg};border-left:4px solid ${vars.accent};color:${vars.muted};${bodyFont}`,
    hr: `height:1px;border:0;background:${vars.border};margin:2em 0`,
    // 代码块外层：公众号里横向滚动只有加在 section 上才生效
    codeWrap: `margin:0 0 1.2em;background:${vars.codeBg};border-radius:6px;overflow-x:auto;padding:14px 16px`,
    // background/padding 显式归零：宿主页面（本站 globals.css 就有一条 `pre { background: black }`）
    // 的全局样式会覆盖没写进 style 属性的属性，导致浅色主题预览出深色代码块。
    pre: `margin:0;padding:0;background:transparent;border-radius:0;font-size:${Math.max(12, fontSize - 2)}px;line-height:1.6;color:${vars.codeFg};white-space:pre;font-family:"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace`,
    // pre 里的 code 不要背景与内边距，否则会在代码块里再套一层底色
    codeInPre: "background:transparent;color:inherit;padding:0;font-size:inherit;font-family:inherit",
    inlineCode: `padding:2px 5px;margin:0 2px;background:${vars.inlineCodeBg};color:${vars.inlineCodeFg};border-radius:3px;font-size:${Math.max(12, fontSize - 1)}px;font-family:"SFMono-Regular",Consolas,Menlo,monospace`,
    codeLang: `display:block;margin:-4px 0 8px;font-size:12px;color:${vars.tokens === "dark" ? "#7f848e" : vars.muted};font-family:Consolas,Menlo,monospace`,
    table: `width:100%;margin:0 0 1.2em;border-collapse:collapse;font-size:${Math.max(12, fontSize - 1)}px`,
    th: `padding:8px 10px;border:1px solid ${vars.border};background:${vars.quoteBg};font-weight:bold;text-align:left`,
    td: `padding:8px 10px;border:1px solid ${vars.border}`,
    img: "display:block;max-width:100%;height:auto;margin:0 auto 1.2em;border-radius:4px",
    figcaption: `text-align:center;font-size:12px;color:${vars.muted};margin:-0.8em 0 1.2em`,
  };
}

// ---------------------------------------------------------------- 代码高亮配色

const LIGHT_TOKENS: Record<string, string> = {
  "hljs-comment": "color:#6a737d",
  "hljs-quote": "color:#6a737d",
  "hljs-keyword": "color:#d73a49",
  "hljs-selector-tag": "color:#22863a",
  "hljs-literal": "color:#005cc5",
  "hljs-number": "color:#005cc5",
  "hljs-string": "color:#032f62",
  "hljs-regexp": "color:#032f62",
  "hljs-title": "color:#6f42c1",
  "hljs-function": "color:#6f42c1",
  "hljs-built_in": "color:#005cc5",
  "hljs-type": "color:#005cc5",
  "hljs-class": "color:#6f42c1",
  "hljs-attr": "color:#005cc5",
  "hljs-attribute": "color:#6f42c1",
  "hljs-variable": "color:#e36209",
  "hljs-template-variable": "color:#e36209",
  "hljs-symbol": "color:#e36209",
  "hljs-tag": "color:#22863a",
  "hljs-name": "color:#22863a",
  "hljs-property": "color:#005cc5",
  "hljs-operator": "color:#d73a49",
  "hljs-meta": "color:#6a737d",
  "hljs-bullet": "color:#735c0f",
  "hljs-addition": "color:#22863a",
  "hljs-deletion": "color:#b31d28",
  "hljs-params": "color:#24292e",
  "hljs-punctuation": "color:#24292e",
  "hljs-selector-class": "color:#6f42c1",
  "hljs-selector-id": "color:#6f42c1",
};

const DARK_TOKENS: Record<string, string> = {
  "hljs-comment": "color:#5c6370;font-style:italic",
  "hljs-quote": "color:#5c6370;font-style:italic",
  "hljs-keyword": "color:#c678dd",
  "hljs-selector-tag": "color:#e06c75",
  "hljs-literal": "color:#56b6c2",
  "hljs-number": "color:#d19a66",
  "hljs-string": "color:#98c379",
  "hljs-regexp": "color:#98c379",
  "hljs-title": "color:#61afef",
  "hljs-function": "color:#61afef",
  "hljs-built_in": "color:#e6c07b",
  "hljs-type": "color:#e6c07b",
  "hljs-class": "color:#e6c07b",
  "hljs-attr": "color:#d19a66",
  "hljs-attribute": "color:#d19a66",
  "hljs-variable": "color:#e06c75",
  "hljs-template-variable": "color:#e06c75",
  "hljs-symbol": "color:#56b6c2",
  "hljs-tag": "color:#e06c75",
  "hljs-name": "color:#e06c75",
  "hljs-property": "color:#e06c75",
  "hljs-operator": "color:#56b6c2",
  "hljs-meta": "color:#61afef",
  "hljs-bullet": "color:#d19a66",
  "hljs-addition": "color:#98c379",
  "hljs-deletion": "color:#e06c75",
  "hljs-params": "color:inherit",
  "hljs-punctuation": "color:inherit",
  "hljs-selector-class": "color:#d19a66",
  "hljs-selector-id": "color:#61afef",
};

/** hljs 的 span 可能带多个 class（如 `hljs-title function_`），取第一个能命中的。 */
function tokenStyle(classList: DOMTokenList, palette: Record<string, string>): string {
  for (const name of classList) {
    if (name === "hljs-strong") return "font-weight:bold";
    if (name === "hljs-emphasis") return "font-style:italic";
    const style = palette[name];
    if (style) return style;
  }
  return "";
}

type HljsModule = {
  highlight: (code: string, options: { language: string; ignoreIllegals?: boolean }) => { value: string };
  highlightAuto: (code: string) => { value: string; language?: string };
  getLanguage: (name: string) => unknown;
};

let hljsPromise: Promise<HljsModule> | null = null;

/** 懒加载 highlight.js 的 common 语言包（约 30 种常用语言，比全量小很多）。 */
async function loadHljs(): Promise<HljsModule> {
  hljsPromise ??= import("highlight.js/lib/common").then((module) => {
    const candidate = (module as unknown as { default?: unknown }).default ?? module;
    return candidate as HljsModule;
  });
  return hljsPromise;
}

// ---------------------------------------------------------------- 主流程

export interface WechatInlineResult {
  /** 可直接粘进公众号编辑器的 HTML（全内联样式） */
  html: string;
  /** 纯文本版本，写剪贴板时作为 text/plain 兜底 */
  text: string;
  /** 文中的图片数量：公众号无法通过粘贴带入图片，需要单独上传 */
  imageCount: number;
  /** 代码块数量 */
  codeBlockCount: number;
}

/**
 * 把 Markdown 渲染出的 HTML 转成「全内联样式」的公众号 HTML。
 *
 * @param bodyHtml react-markdown 渲染出的正文 HTML（不含 <html>/<body>）
 */
export async function inlineWechatStyles(bodyHtml: string, options: WechatInlineOptions): Promise<WechatInlineResult> {
  const theme = WECHAT_THEMES[options.theme] ?? WECHAT_THEMES.default;
  const styles = buildTagStyles(theme.vars, options.fontSize);
  const palette = theme.vars.tokens === "dark" ? DARK_TOKENS : LIGHT_TOKENS;

  const doc = new DOMParser().parseFromString(`<div id="__root">${bodyHtml}</div>`, "text/html");
  const root = doc.getElementById("__root");
  if (!root) return { html: "", text: "", imageCount: 0, codeBlockCount: 0 };

  // 1. 代码块高亮：先做，后面统一内联 class 对应的颜色
  const hljs = await loadHljs();
  const codeBlocks = [...root.querySelectorAll("pre > code")];
  for (const code of codeBlocks) {
    const language = [...code.classList]
      .map((name) => name.replace(/^language-/, ""))
      .find((name) => name && hljs.getLanguage(name));
    const source = code.textContent ?? "";
    try {
      const result = language ? hljs.highlight(source, { language, ignoreIllegals: true }) : hljs.highlightAuto(source);
      code.innerHTML = result.value;
    } catch {
      // 高亮失败就保留纯文本，不影响整体转换
    }
    if (options.showCodeLanguage && language) {
      const tag = doc.createElement("span");
      tag.setAttribute("style", styles.codeLang);
      // 打个标记，下一步把 pre 套进 section 时要靠它认出这个标签（否则可能误移走别的兄弟节点）
      tag.setAttribute("data-code-lang", "1");
      tag.textContent = language;
      code.parentElement?.parentElement?.insertBefore(tag, code.parentElement);
    }
  }

  // 2. 逐元素内联样式
  let imageCount = 0;
  for (const element of [...root.querySelectorAll("*")]) {
    const tag = element.tagName.toLowerCase();

    // hljs token：先取颜色再删 class
    if (tag === "span" && element.classList.length > 0) {
      const style = tokenStyle(element.classList, palette);
      if (style) element.setAttribute("style", style);
      element.removeAttribute("class");
      continue;
    }

    switch (tag) {
      case "pre": {
        element.setAttribute("style", styles.pre);
        // 外面套一层 section 承载背景与横向滚动
        const wrap = doc.createElement("section");
        wrap.setAttribute("style", styles.codeWrap);
        element.parentElement?.insertBefore(wrap, element);
        // 语言标签在上一步已插到 pre 之前，一并移进 wrap
        const previous = wrap.previousElementSibling;
        if (previous?.hasAttribute("data-code-lang")) {
          previous.removeAttribute("data-code-lang");
          wrap.appendChild(previous);
        }
        wrap.appendChild(element);
        break;
      }
      case "code": {
        // 代码块里的 code 只做「透明化」，配色交给 pre；行内 code 才需要自己的背景色
        const insidePre = element.parentElement?.tagName.toLowerCase() === "pre";
        element.setAttribute("style", insidePre ? styles.codeInPre : styles.inlineCode);
        break;
      }
      case "a": {
        element.setAttribute("style", styles.a);
        const href = element.getAttribute("href") ?? "";
        // 公众号会剥掉非白名单外链的可点击性，把 URL 补成文本读者才拿得到
        if (options.appendLinkUrl && href && !href.startsWith("#") && element.textContent !== href) {
          const note = doc.createElement("span");
          note.setAttribute("style", `color:${theme.vars.muted};font-size:12px`);
          note.textContent = `（${href}）`;
          element.insertAdjacentElement("afterend", note);
        }
        break;
      }
      case "input": {
        // 公众号会丢掉 input，任务列表换成字符
        const checked = element.getAttribute("checked") !== null || (element as HTMLInputElement).checked;
        const mark = doc.createTextNode(checked ? "☑ " : "☐ ");
        element.parentElement?.replaceChild(mark, element);
        break;
      }
      case "img": {
        imageCount += 1;
        element.setAttribute("style", styles.img);
        break;
      }
      default: {
        const style = styles[tag];
        if (style) element.setAttribute("style", style);
      }
    }

    element.removeAttribute("class");
    element.removeAttribute("id");
  }

  const html = `<section style="${styles.root}">${root.innerHTML}</section>`;
  return {
    html,
    text: root.textContent?.replace(/\n{3,}/g, "\n\n").trim() ?? "",
    imageCount,
    codeBlockCount: codeBlocks.length,
  };
}

/** 包成可独立打开的 HTML 文件，便于用浏览器查看或再复制。 */
export function buildWechatHtmlFile(html: string, title: string): string {
  const safeTitle = title.replace(/[<>&]/g, "");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
</head>
<body style="margin:0;padding:20px;background:#f5f5f5">
<div style="max-width:677px;margin:0 auto;padding:20px;background:#ffffff">
${html}
</div>
</body>
</html>`;
}

export const WECHAT_SAMPLE = `# 用浏览器把 Markdown 排成公众号样式

写公众号最烦的一步不是写作，而是**排版**：编辑器会把 \`<style>\` 标签和 class 全部剥掉，
只认元素上的内联样式。这个工具就是把样式一条条写进 style 属性里。

## 支持的语法

- 标题、列表、**加粗**、*斜体*、~~删除线~~
- [链接](https://example.com) 与 \`行内代码\`
- 任务列表：
  - [x] 样式内联
  - [ ] 图片自动上传（做不到，见下方说明）

> 引用块会用主题色的左边框标出来。

\`\`\`ts
function greet(name: string): string {
  // 代码块会被高亮，并把颜色内联到每个 span 上
  return \`Hello, \${name}!\`;
}
\`\`\`

| 能力 | 是否支持 |
| --- | --- |
| 样式内联 | 支持 |
| 代码高亮 | 支持 |
| 图片内联 | 不支持 |
`;
