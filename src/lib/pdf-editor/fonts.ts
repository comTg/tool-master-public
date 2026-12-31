// 补字字体从哪来：网页读不到系统字体文件，用随站点发布的开放许可字体。
// 桌面版构建时整份换成 desktop/overlay/ 下的同名文件，改读 Windows 自带的字体。
import { pdfEditorFontUrl } from "./assets";
import { FAMILIES, type Family } from "./engine/donor";
import { FALLBACK_FONTS, type FallbackFonts } from "./engine/pdfium";

export interface FontSource {
  families: Family[];
  fallback: FallbackFonts;
  url(name: string): string;
}

export async function loadFontSource(): Promise<FontSource> {
  return { families: FAMILIES, fallback: FALLBACK_FONTS, url: pdfEditorFontUrl };
}
