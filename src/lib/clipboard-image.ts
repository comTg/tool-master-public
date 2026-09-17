// 剪贴板图片工具的纯逻辑：从剪贴板/拖拽数据里取出图片、读取尺寸、转换格式、生成文件名。
// 与 React 无关，只依赖浏览器标准 API（Clipboard / DataTransfer / Canvas），便于其他工具复用。

/** 可直接预览与导出的图片 MIME。SVG 不参与画布转码（会有跨源/字体问题），仅原样保留。 */
export const SUPPORTED_IMAGE_MIME = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/avif",
  "image/svg+xml",
] as const;

/** 导出格式：original 表示保持剪贴板里的原始格式（通常是 PNG）。 */
export type ClipboardExportFormat = "original" | "image/png" | "image/jpeg" | "image/webp";

export interface ExtractedImages {
  /** 解析出的图片数据 */
  blobs: Blob[];
  /** 剪贴板里只有图片链接（未下载）时给出，便于 UI 提示用户改用「复制图片」 */
  remoteUrls: string[];
}

export function isSupportedImageMime(mime: string): boolean {
  return (SUPPORTED_IMAGE_MIME as readonly string[]).includes(mime.toLowerCase().split(";")[0]);
}

export function extensionForMime(mime: string): string {
  switch (mime.toLowerCase().split(";")[0]) {
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "image/bmp":
      return "bmp";
    case "image/avif":
      return "avif";
    case "image/svg+xml":
      return "svg";
    default:
      return "png";
  }
}

/** 生成 `clipboard-20260730-143005.png` 形式的文件名；同一批多张时追加序号。 */
export function buildFileName(mime: string, date: Date = new Date(), index = 0): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const suffix = index > 0 ? `-${index + 1}` : "";
  return `clipboard-${stamp}${suffix}.${extensionForMime(mime)}`;
}

/** 把文件名的扩展名替换成目标格式对应的扩展名（转换格式后用）。 */
export function replaceExtension(fileName: string, mime: string): string {
  return `${fileName.replace(/\.[^.]+$/, "")}.${extensionForMime(mime)}`;
}

/** data:image/...;base64,xxx → Blob。非法输入返回 null。 */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:(image\/[a-z0-9.+-]+)(;charset=[^;,]+)?(;base64)?,(.*)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const [, mime, , base64Flag, payload] = match;
  try {
    if (base64Flag) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(payload)], { type: mime });
  } catch {
    return null;
  }
}

/** 从一段 HTML 里抽出 <img src>，区分 data: 与远程链接。 */
function collectHtmlImageSources(html: string): { dataUrls: string[]; remoteUrls: string[] } {
  const dataUrls: string[] = [];
  const remoteUrls: string[] = [];
  for (const match of html.matchAll(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const src = match[1];
    if (/^data:image\//i.test(src)) dataUrls.push(src);
    else if (/^https?:\/\//i.test(src)) remoteUrls.push(src);
  }
  return { dataUrls, remoteUrls };
}

/**
 * 从粘贴/拖拽事件的 DataTransfer 里解析图片。优先级：
 * 文件项（截图、复制图片、拖拽本地文件）→ 文本里的 data: URL → HTML 里的 <img src>。
 * 只有远程链接时不发起下载（隐私优先），交由调用方提示用户。
 */
export function extractImagesFromDataTransfer(transfer: DataTransfer): ExtractedImages {
  const blobs: Blob[] = [];
  const seen = new Set<string>();
  const pushBlob = (blob: Blob | null) => {
    if (!blob || !blob.size || !isSupportedImageMime(blob.type)) return;
    const key = `${blob.type}:${blob.size}`;
    if (seen.has(key)) return;
    seen.add(key);
    blobs.push(blob);
  };

  for (const file of Array.from(transfer.files || [])) pushBlob(file);
  if (!blobs.length) {
    for (const item of Array.from(transfer.items || [])) {
      if (item.kind === "file" && isSupportedImageMime(item.type)) pushBlob(item.getAsFile());
    }
  }

  const remoteUrls: string[] = [];
  if (!blobs.length) {
    const text = transfer.getData("text/plain");
    if (text && /^data:image\//i.test(text.trim())) pushBlob(dataUrlToBlob(text));
    else if (text && /^https?:\/\/\S+$/i.test(text.trim())) remoteUrls.push(text.trim());
  }
  if (!blobs.length) {
    const { dataUrls, remoteUrls: htmlRemote } = collectHtmlImageSources(transfer.getData("text/html") || "");
    for (const url of dataUrls) pushBlob(dataUrlToBlob(url));
    if (!blobs.length) remoteUrls.push(...htmlRemote);
  }

  return { blobs, remoteUrls };
}

/** 主动读取系统剪贴板（需要用户手势与权限）。浏览器不支持时抛出可展示的中文错误。 */
export async function readImagesFromClipboard(): Promise<ExtractedImages> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.read) {
    throw new Error("当前浏览器不支持主动读取剪贴板，请直接按 Ctrl+V / ⌘+V 粘贴");
  }
  let items: ClipboardItem[];
  try {
    items = await navigator.clipboard.read();
  } catch (error) {
    const name = (error as DOMException)?.name;
    if (name === "NotAllowedError") throw new Error("读取剪贴板被拒绝，请允许剪贴板权限或直接按 Ctrl+V 粘贴");
    throw new Error("读取剪贴板失败，请直接按 Ctrl+V / ⌘+V 粘贴");
  }

  const blobs: Blob[] = [];
  const remoteUrls: string[] = [];
  for (const item of items) {
    const imageType = item.types.find((type) => isSupportedImageMime(type));
    if (imageType) {
      blobs.push(await item.getType(imageType));
      continue;
    }
    if (item.types.includes("text/plain")) {
      const text = (await (await item.getType("text/plain")).text()).trim();
      if (/^data:image\//i.test(text)) {
        const blob = dataUrlToBlob(text);
        if (blob) blobs.push(blob);
      } else if (/^https?:\/\/\S+$/i.test(text)) {
        remoteUrls.push(text);
      }
    }
  }
  return { blobs, remoteUrls };
}

/** 读取图片像素尺寸，createImageBitmap 失败时回退 <img>（SVG 等）。 */
export async function measureImage(blob: Blob): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      return await new Promise<{ width: number; height: number }>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => reject(new Error("图片解码失败，可能不是有效的图片数据"));
        image.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * 转换图片格式。目标格式与原格式一致（或 original）时原样返回，避免无谓重编码。
 * JPEG 不支持透明，这里用白底铺平，避免透明区域变黑。
 */
export async function convertImage(blob: Blob, format: ClipboardExportFormat, quality = 0.92): Promise<Blob> {
  if (format === "original" || format === blob.type) return blob;

  const url = URL.createObjectURL(blob);
  try {
    const source = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("图片解码失败，无法转换格式"));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = source.naturalWidth;
    canvas.height = source.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前浏览器不支持 Canvas，无法转换格式");
    if (format === "image/jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(source, 0, 0);
    const output = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, quality));
    if (!output) throw new Error("图片编码失败，请换一种输出格式");
    return output;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 复制图片回剪贴板。只有 PNG 在各浏览器里通用，其他格式先转成 PNG。
 * 允许传 Promise<Blob>：Safari 要求 clipboard.write 同步发生在用户手势里，
 * 调用方若还要现算图片，直接把 Promise 交进来即可，不必先 await 出 Blob。
 */
export async function copyImageToClipboard(source: Blob | Promise<Blob>): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("当前浏览器不支持写入剪贴板");
  }
  const toPng = (blob: Blob) => (blob.type === "image/png" ? blob : convertImage(blob, "image/png"));
  const payload = source instanceof Blob ? await toPng(source) : source.then(toPng);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": payload })]);
}

/**
 * 生成 Chromium 系「拖出成文件」用的 DownloadURL 负载：`mime:文件名:可下载地址`。
 * 让图片能直接拖进不支持粘贴的桌面软件或文件管理器。
 */
export function buildDownloadUrlPayload(mime: string, fileName: string, url: string): string {
  return `${mime}:${fileName}:${url}`;
}
