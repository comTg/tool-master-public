import { ConversionFormat } from "@/components/tool/webp-converter/ConversionButtons";
import GIF from 'gif.js';
import { webpToAnimatedGif } from 'libwebpjs';

export class ImageConverter {
  /**
   * 将webp图像转换为指定格式
   * @param webpFile WebP文件
   * @param format 目标格式
   * @returns 转换后的图像URL
   */
  static async convertWebpTo(webpFile: File, format: ConversionFormat): Promise<string> {
    if (format === "gif") {
      // 处理动态WebP到GIF的转换
      return ImageConverter.convertAnimatedWebpToGif(webpFile);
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
        
        // 转换为目标格式并返回数据URL
        try {
          const dataUrl = canvas.toDataURL(mimeType, 1.0);
          resolve(dataUrl);
        } catch (error) {
          reject(error);
        }
      };
      
      img.onerror = () => {
        reject(new Error("图像加载失败"));
      };
      
      // 加载WebP图像
      img.src = URL.createObjectURL(webpFile);
    });
  }
  
  /**
   * 将动态WebP转换为GIF
   * @param webpFile WebP文件
   * @returns GIF数据URL
   */
  static async convertAnimatedWebpToGif(webpFile: File): Promise<string> {
    // 尝试使用libwebpjs直接转换
    try {
      // 使用FileReader读取文件内容
      const webpArrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (reader.result instanceof ArrayBuffer) {
            resolve(reader.result);
          } else {
            reject(new Error("读取WebP文件失败"));
          }
        };
        reader.onerror = () => reject(new Error("文件读取错误"));
        reader.readAsArrayBuffer(webpFile);
      });
      
      // 使用libwebpjs将WebP直接转换为GIF
      const gifBlob = await webpToAnimatedGif(
        new Uint8Array(webpArrayBuffer), {
          quality: 10,
          workers: 2,
          workerScript: '/gif.worker.js'
        }
      );
      
      // 将Blob转换为DataURL
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            resolve(reader.result);
          } else {
            reject(new Error("转换GIF为DataURL失败"));
          }
        };
        reader.onerror = () => reject(new Error("读取GIF数据错误"));
        reader.readAsDataURL(gifBlob);
      });
      
      return dataUrl;
    } catch (libWebpError) {
      console.warn("libwebpjs转换失败，回退到替代方法", libWebpError);
      
      // 回退到之前的方法
      // 1. 首先检查是否为动态WebP
      const isAnimated = await ImageConverter.isAnimatedWebp(webpFile);
      
      if (!isAnimated) {
        // 如果不是动态WebP，使用普通的转换方法
        return new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              reject(new Error("无法创建canvas上下文"));
              return;
            }
            
            ctx.drawImage(img, 0, 0);
            
            try {
              const dataUrl = canvas.toDataURL("image/gif");
              resolve(dataUrl);
            } catch (error) {
              reject(error);
            }
          };
          
          img.onerror = () => {
            reject(new Error("图像加载失败"));
          };
          
          img.src = URL.createObjectURL(webpFile);
        });
      }
      
      // 2. 对于动态WebP，使用video+gif.js方法
      return new Promise((resolve, reject) => {
        try {
          // 创建一个video元素来播放WebP
          const video = document.createElement("video");
          video.autoplay = true;
          video.loop = true;
          video.muted = true;
          video.playsInline = true;
          
          // 加载WebP文件
          const videoURL = URL.createObjectURL(webpFile);
          video.src = videoURL;
          
          // 创建canvas
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d");
          
          if (!ctx) {
            URL.revokeObjectURL(videoURL);
            reject(new Error("无法创建canvas上下文"));
            return;
          }
          
          // 视频加载完成后
          video.onloadedmetadata = () => {
            // 设置canvas尺寸与视频相同
            canvas.width = video.videoWidth || 640;  // 提供默认值以防视频尺寸为0
            canvas.height = video.videoHeight || 480;
            
            // 暂停视频以确保我们能控制播放
            video.pause();
            
            // 创建gif.js实例
            const gif = new GIF({
              workers: 2,           // 工作线程数
              quality: 10,          // 质量，1-30，默认10，越低质量越好
              width: canvas.width,  // GIF宽度
              height: canvas.height, // GIF高度
              workerScript: '/gif.worker.js', // worker脚本路径
              transparent: 'rgba(0,0,0,0)'    // 透明色
            });
            
            // 添加GIF完成事件监听器
            gif.on('finished', function(blob: Blob) {
              // 清理资源
              URL.revokeObjectURL(videoURL);
              video.pause();
              video.remove(); // 移除视频元素
              
              // 将blob转换为data URL
              const reader = new FileReader();
              reader.onload = function() {
                if (reader.result) {
                  resolve(reader.result as string);
                } else {
                  reject(new Error("无法读取生成的GIF数据"));
                }
              };
              reader.onerror = function() {
                reject(new Error("读取生成的GIF数据失败"));
              };
              reader.readAsDataURL(blob);
            });
          
            // 捕获帧
            let frameCount = 10; // 默认帧数
            
            // 如果能获取视频持续时间，则基于持续时间设置更合适的帧数
            if (video.duration && !isNaN(video.duration) && video.duration > 0) {
              const duration = Math.min(video.duration, 5); // 最多处理5秒
              // 每秒捕获8帧左右，但至少10帧，最多40帧
              frameCount = Math.max(10, Math.min(40, Math.round(duration * 8)));
            }
            
            const frameDelay = 100; // 固定帧延迟(毫秒)
            let currentFrame = 0;
            
            // 创建用于捕获帧的函数
            const captureFrame = () => {
              // 视频可能未完全加载，检查readyState
              if (video.readyState < 2) { // HAVE_CURRENT_DATA = 2
                video.play().catch(e => {
                  console.error("视频播放失败:", e);
                  reject(new Error("视频播放失败"));
                });
                setTimeout(captureFrame, 100); // 稍后再试
                return;
              }
              
              // 绘制当前帧
              try {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                
                // 添加帧到GIF
                gif.addFrame(canvas, {
                  copy: true,
                  delay: frameDelay, 
                  dispose: 0
                });
                
                currentFrame++;
                
                if (currentFrame < frameCount) {
                  // 继续捕获下一帧
                  video.currentTime += (video.duration || 5) / frameCount;
                  setTimeout(captureFrame, 50); // 给浏览器时间渲染
                } else {
                  // 完成所有帧的捕获
                  gif.render();
                }
              } catch (e) {
                console.error("帧捕获错误:", e);
                reject(new Error("帧捕获过程中发生错误"));
              }
            };
            
            // 开始捕获第一帧
            video.currentTime = 0;
            video.play().then(() => {
              video.pause();
              captureFrame();
            }).catch(e => {
              console.error("视频播放失败:", e);
              reject(new Error("无法播放视频来捕获帧"));
            });
          };
          
          // 处理视频错误
          video.onerror = () => {
            URL.revokeObjectURL(videoURL);
            reject(new Error("视频加载失败，无法处理动态WebP"));
          };
          
          // 确保视频元素被添加到DOM中以便一些浏览器能正确处理它
          video.style.display = "none";
          document.body.appendChild(video);
        } catch (error) {
          if (error instanceof Error) {
            reject(error);
          } else {
            reject(new Error("转换过程中发生未知错误"));
          }
        }
      });
    }
  }
  
  /**
   * 检查WebP是否为动画
   * @param webpFile WebP文件
   * @returns 是否为动画WebP
   */
  static async isAnimatedWebp(webpFile: File): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const reader = new FileReader();
      reader.onload = function(e) {
        const buffer = new Uint8Array(e.target?.result as ArrayBuffer);
        
        // WebP文件头标识
        const webpHeader = [0x52, 0x49, 0x46, 0x46]; // "RIFF"
        let isWebP = true;
        
        // 检查文件头
        for (let i = 0; i < 4; i++) {
          if (buffer[i] !== webpHeader[i]) {
            isWebP = false;
            break;
          }
        }
        
        if (!isWebP) {
          resolve(false);
          return;
        }
        
        // 查找 "ANIM" 块，表示这是一个动画WebP
        for (let i = 0; i < buffer.length - 4; i++) {
          if (buffer[i] === 0x41 && // 'A'
              buffer[i+1] === 0x4E && // 'N'
              buffer[i+2] === 0x49 && // 'I'
              buffer[i+3] === 0x4D) { // 'M'
            resolve(true);
            return;
          }
        }
        
        resolve(false);
      };
      
      reader.readAsArrayBuffer(webpFile);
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