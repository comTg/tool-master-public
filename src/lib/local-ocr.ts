export type OcrLanguage = "chi_sim+eng" | "eng" | "jpn+eng";

export interface OcrProgress {
  status: string;
  progress: number;
}

export interface OcrResult {
  text: string;
  confidence: number;
}

/**
 * 在浏览器 Worker 中识别图片文字。图片对象只会传给本机 Worker，不会上传到应用服务端；
 * 首次选用某语言时，Tesseract 会下载对应的公开语言数据并缓存到浏览器。
 */
export async function recognizeImageText(
  file: File,
  language: OcrLanguage,
  onProgress?: (progress: OcrProgress) => void,
): Promise<OcrResult> {
  // OCR 引擎体积较大，用户真正开始识别时再按需加载，避免工具页首屏携带 WASM/Worker 代码。
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker(language, undefined, {
    logger: (message) => onProgress?.({ status: message.status, progress: message.progress }),
  });
  try {
    await worker.setParameters({ preserve_interword_spaces: "1" });
    const { data } = await worker.recognize(file);
    return { text: data.text.trim(), confidence: data.confidence };
  } finally {
    await worker.terminate();
  }
}
