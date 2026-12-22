"use client";

import { ConversionFormat } from "@/components/tool/webp-converter/ConversionButtons";
import { convertWebpToGif } from "./webp-to-gif";

export class ImageConverter {
  /**
   * 将webp图像转换为指定格式
   * @param webpFile WebP文件
   * @param format 目标格式
   * @returns 转换后的图像URL
   */
  static async convertWebpTo(webpFile: File, format: ConversionFormat): Promise<string> {
    if (format === "gif") {
      return URL.createObjectURL(await convertWebpToGif(webpFile));
    }
    
    // 静态图像转换
    return new Promise((resolve, reject) => {
      // 创建图像对象
      const img = new Image();
      img.onload = () => {
        // 创建canvas
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        
        // 将图像绘制到canvas
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("无法创建canvas上下文"));
          return;
        }
        
        ctx.drawImage(img, 0, 0);
        // 图像已解码到 canvas,及时释放源图 object URL(PERF-07)
        URL.revokeObjectURL(img.src);

        // 根据格式转换
        let mimeType = "";
        switch (format) {
          case "png":
            mimeType = "image/png";
            break;
          case "jpg":
            mimeType = "image/jpeg";
            break;
          default:
            reject(new Error("不支持的格式"));
            return;
        }

        // 转换为目标格式:优先输出 blob object URL(避免 base64 +33% 体积进入 state)
        try {
          canvas.toBlob(
            (blob) => {
              if (blob) {
                resolve(URL.createObjectURL(blob));
              } else {
                // 极少数环境 toBlob 失败时回退到 dataURL
                resolve(canvas.toDataURL(mimeType, 1.0));
              }
            },
            mimeType,
            1.0,
          );
        } catch (error) {
          reject(error);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(img.src);
        reject(new Error("图像加载失败"));
      };

      // 加载WebP图像
      img.src = URL.createObjectURL(webpFile);
    });
  }

  /**
   * 从数据URL复制图像到剪贴板
   * @param dataUrl 图像数据URL
   */
  static async copyImageToClipboard(dataUrl: string): Promise<void> {
    try {
      // 将数据URL转换为Blob
      const fetchResponse = await fetch(dataUrl);
      const blob = await fetchResponse.blob();
      
      // 复制到剪贴板
      const clipboardItem = new ClipboardItem({ [blob.type]: blob });
      await navigator.clipboard.write([clipboardItem]);
    } catch (error) {
      console.error("复制到剪贴板失败:", error);
      throw error;
    }
  }
  
  /**
   * 下载图像
   * @param dataUrl 图像数据URL
   * @param filename 文件名
   */
  static downloadImage(dataUrl: string, filename: string): void {
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
} 