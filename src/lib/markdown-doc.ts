// 生成独立可分发的 HTML 文档，内嵌 GitHub 风格 Markdown 样式。
// 用于 Markdown 转 HTML 下载与 PDF（打印）导出。

export const MARKDOWN_DOC_STYLES = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 48px;
    color: #24292f;
    background: #ffffff;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans",
      Helvetica, Arial, "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: 16px;
    line-height: 1.7;
    -webkit-font-smoothing: antialiased;
  }
  .markdown-body { max-width: 820px; margin: 0 auto; }
  .markdown-body h1, .markdown-body h2, .markdown-body h3,
  .markdown-body h4, .markdown-body h5, .markdown-body h6 {
    margin: 1.6em 0 0.6em; font-weight: 600; line-height: 1.3;
  }
  .markdown-body h1 { font-size: 2em; padding-bottom: 0.3em; border-bottom: 1px solid #d0d7de; }
  .markdown-body h2 { font-size: 1.5em; padding-bottom: 0.3em; border-bottom: 1px solid #d0d7de; }
  .markdown-body h3 { font-size: 1.25em; }
  .markdown-body h4 { font-size: 1em; }
  .markdown-body p { margin: 0 0 1em; }
  .markdown-body a { color: #0969da; text-decoration: none; }
  .markdown-body a:hover { text-decoration: underline; }
  .markdown-body ul, .markdown-body ol { margin: 0 0 1em; padding-left: 2em; }
  .markdown-body li { margin: 0.25em 0; }
  .markdown-body blockquote {
    margin: 0 0 1em; padding: 0 1em; color: #57606a;
    border-left: 0.25em solid #d0d7de;
  }
  .markdown-body code {
    padding: 0.2em 0.4em; margin: 0; font-size: 85%;
    background: rgba(175,184,193,0.2); border-radius: 6px;
    font-family: ui-monospace, SFMono-Regular, "SF Mono", Consolas, "Liberation Mono", monospace;
  }
  .markdown-body pre {
    padding: 16px; overflow: auto; font-size: 85%; line-height: 1.45;
    background: #f6f8fa; border-radius: 6px; margin: 0 0 1em;
  }
  .markdown-body pre code { padding: 0; background: transparent; font-size: 100%; }
  .markdown-body table {
    border-collapse: collapse; margin: 0 0 1em; display: block; width: max-content;
    max-width: 100%; overflow: auto;
  }
  .markdown-body table th, .markdown-body table td {
    padding: 6px 13px; border: 1px solid #d0d7de;
  }
  .markdown-body table tr:nth-child(2n) { background: #f6f8fa; }
  .markdown-body img { max-width: 100%; }
  .markdown-body hr { height: 1px; border: 0; background: #d0d7de; margin: 1.5em 0; }
  .markdown-body input[type="checkbox"] { margin-right: 0.4em; }
  @media print {
    body { padding: 0; }
    .markdown-body { max-width: none; }
    .markdown-body pre, .markdown-body blockquote, .markdown-body table { page-break-inside: avoid; }
    .markdown-body h1, .markdown-body h2, .markdown-body h3 { page-break-after: avoid; }
  }
`

/** 将渲染后的正文 HTML 包裹为完整、可独立打开的 HTML 文档。 */
export function buildHtmlDocument(bodyHtml: string, title = "Markdown 文档"): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>${MARKDOWN_DOC_STYLES}</style>
</head>
<body>
<article class="markdown-body">
${bodyHtml}
</article>
</body>
</html>`
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}
