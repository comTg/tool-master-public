import { PDFDocument, type PDFFont, type PDFPage, StandardFonts, degrees, rgb } from "pdf-lib";
import { placeOnPage, readPageGeometry, visualPageSize, type MarkPosition } from "./pdf-geometry";

/** 九宫格位置。定义在 pdf-geometry 里，这里只做再导出，保持既有调用方不变。 */
export type PdfMarkPosition = MarkPosition;

export interface PdfWatermarkOptions {
  /** 是否添加自定义文字水印。 */
  showWatermark: boolean;
  /** 内置 Helvetica 字体仅保证支持基础拉丁字符；中文需在源 PDF 中预先制作为图片水印。 */
  watermarkText: string;
  watermarkPosition: PdfMarkPosition;
  watermarkFontSize: number;
  watermarkOpacity: number;
  watermarkRotation: number;
  watermarkColor: string;
  /** 是否在每页添加 "1 / 12" 形式的页码。 */
  showPageNumbers: boolean;
  pageNumberPosition: PdfMarkPosition;
  pageNumberFontSize: number;
  pageNumberColor: string;
}

export interface PdfWatermarkResult {
  bytes: Uint8Array;
  pageCount: number;
}

function hexToRgb(value: string) {
  const normalized = value.trim().replace(/^#/, "");
  const expanded =
    normalized.length === 3
      ? normalized
          .split("")
          .map((part) => part.repeat(2))
          .join("")
      : normalized;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    throw new Error("颜色格式无效，请使用 #RRGGBB");
  }
  const number = Number.parseInt(expanded, 16);
  return rgb(((number >> 16) & 255) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255);
}

function assertBaseLatin(text: string) {
  if (Array.from(text).some((character) => (character.codePointAt(0) ?? 0) > 255)) {
    throw new Error("文字水印暂仅支持基础拉丁字符；可使用英文、数字和常见符号");
  }
}

/**
 * 根据九宫格位置计算文字锚点，留出 36pt 安全边距。
 *
 * 坐标换算走公共的 pdf-geometry：页面可能带 /Rotate，「右上角」指的是**看起来**的右上角，
 * 而 pdf-lib 写入时用的是未旋转的用户空间。此前这里直接用 page.getSize() 算，
 * 在旋转过的页面上水印会跑到相邻边、并且躺倒——未旋转的页面不受影响，所以一直没被发现。
 *
 * 近似说明：把文字当成一个 textWidth × textHeight 的框，用框的左下角当 drawText 的基线起点，
 * 与改造前的行为一致（差异在 descent 量级，不影响观感）。
 */
function getTextPosition(page: PDFPage, font: PDFFont, text: string, fontSize: number, position: PdfMarkPosition) {
  const { box, rotation } = readPageGeometry(page);
  const visual = visualPageSize(box, rotation);
  const textWidth = font.widthOfTextAtSize(text, fontSize);
  const textHeight = font.heightAtSize(fontSize);
  const margin = 36;

  // 先在「看起来的」坐标系里按九宫格摆好（原点左上、y 向下）
  const vx = position.endsWith("left")
    ? margin
    : position.endsWith("right")
      ? visual.width - textWidth - margin
      : (visual.width - textWidth) / 2;
  const vy = position.startsWith("top")
    ? margin
    : position.startsWith("bottom")
      ? visual.height - textHeight - margin
      : (visual.height - textHeight) / 2;

  const rect = placeOnPage(box, rotation, {
    nx: Math.max(0, vx) / visual.width,
    ny: Math.max(0, vy) / visual.height,
    nw: textWidth / visual.width,
    nh: textHeight / visual.height,
  });
  return { x: rect.x, y: rect.y, pageRotation: rect.rotate };
}

function drawTextMark(
  page: PDFPage,
  font: PDFFont,
  text: string,
  fontSize: number,
  position: PdfMarkPosition,
  color: string,
  opacity: number,
  rotation = 0,
) {
  const { x, y, pageRotation } = getTextPosition(page, font, text, fontSize, position);
  page.drawText(text, {
    x,
    y,
    size: fontSize,
    font,
    color: hexToRgb(color),
    opacity: Math.min(1, Math.max(0, opacity)),
    // 页面旋转补偿 + 用户自定义倾斜。两者都绕锚点转，未旋转页面的行为与改造前完全一致。
    rotate: degrees(pageRotation + rotation),
  });
}

/**
 * 将水印和页码写进 PDF 的每一页。处理仅在浏览器内存中完成，源文件不会被修改。
 *
 * pdf-lib 的标准字体不含中文等 CJK 字形，因此这里主动报出可理解的限制，避免生成
 * 缺字或损坏的 PDF。页码使用纯数字，不受这一限制。
 */
export async function addPdfWatermark(bytes: ArrayBuffer, options: PdfWatermarkOptions): Promise<PdfWatermarkResult> {
  if (!options.showWatermark && !options.showPageNumbers) {
    throw new Error("请至少启用文字水印或页码");
  }
  if (options.showWatermark && !options.watermarkText.trim()) {
    throw new Error("请填写水印文字");
  }
  if (options.showWatermark) assertBaseLatin(options.watermarkText);

  const document = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (document.isEncrypted) {
    throw new Error("该 PDF 已加密，无法添加水印或页码。请先去除密码后重试。");
  }

  const font = await document.embedFont(StandardFonts.Helvetica);
  const pages = document.getPages();
  for (const [index, page] of pages.entries()) {
    if (options.showWatermark) {
      drawTextMark(
        page,
        font,
        options.watermarkText,
        options.watermarkFontSize,
        options.watermarkPosition,
        options.watermarkColor,
        options.watermarkOpacity,
        options.watermarkRotation,
      );
    }
    if (options.showPageNumbers) {
      drawTextMark(
        page,
        font,
        `${index + 1} / ${pages.length}`,
        options.pageNumberFontSize,
        options.pageNumberPosition,
        options.pageNumberColor,
        1,
      );
    }
  }

  return { bytes: await document.save(), pageCount: pages.length };
}
