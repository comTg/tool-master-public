// 文本编码识别：国内软件导出的 CSV、字幕、ZIP 文件名大量是 GBK，一律按 UTF-8 解会整篇乱码。

export type TextEncoding = "utf-8" | "gbk" | "utf-16le" | "utf-16be";

export interface DecodedText {
  text: string;
  encoding: TextEncoding;
  /** 是否由文件头的 BOM 确定 */
  fromBom: boolean;
}

export function decodeWith(bytes: Uint8Array, encoding: TextEncoding): string {
  try {
    return new TextDecoder(encoding).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    // 个别浏览器可能不支持 gbk 之类的旧编码，退回 UTF-8 有损解码总比空白好。
    return new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
  }
}

/** 先看 BOM，再按严格 UTF-8 试解，不合法则回退 GBK。 */
export function decodeText(bytes: Uint8Array): DecodedText {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: decodeWith(bytes.subarray(2), "utf-16le"), encoding: "utf-16le", fromBom: true };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: decodeWith(bytes.subarray(2), "utf-16be"), encoding: "utf-16be", fromBom: true };
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: decodeWith(bytes.subarray(3), "utf-8"), encoding: "utf-8", fromBom: true };
  }
  try {
    const strict = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: strict, encoding: "utf-8", fromBom: false };
  } catch {
    return { text: decodeWith(bytes, "gbk"), encoding: "gbk", fromBom: false };
  }
}
