"use client";

import { ConversionFormat } from "@/components/tool/webp-converter/ConversionButtons";
import GIF from 'gif.js';
import { WebPRiffParser } from './libwebp';

// 为WebPRiffParser返回值定义接口
interface WebPInfo {
  frames?: Array<{
    width?: number;
    height?: number;
    [key: string]: unknown;
  }>;
  header?: {
    width?: number;
    height?: number;
    [key: string]: unknown;
  };
  width?: number[];
  height?: number[];
  [key: string]: unknown;
}

// 验证gif.worker.js是否加载成功的辅助函数
function checkWorkerAvailability(workerScriptPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', workerScriptPath, true);
    xhr.onload = () => {
      if (xhr.status === 200) {
        resolve(workerScriptPath);
      } else {
        reject(new Error(`Worker script not found at ${workerScriptPath}`));
      }
    };
    xhr.onerror = () => {
      reject(new Error(`Failed to load worker script from ${workerScriptPath}`));
    };
    xhr.send();
  });
}

// 获取可用的worker路径
async function getWorkerPath(): Promise<string> {
  // 尝试不同的可能路径
  const possiblePaths = [
    '/gif.worker.js',              // 根路径
    './gif.worker.js',             // 相对当前页面
    '/assets/gif.worker.js',       // assets目录
    '/static/gif.worker.js',       // static目录
    '/js/gif.worker.js',           // js目录
    '/scripts/gif.worker.js'       // scripts目录
  ];
  
  // 尝试每个路径
  for (const path of possiblePaths) {
    try {
      return await checkWorkerAvailability(path);
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      console.warn(`Worker not found at ${path}: ${errorMessage}`);
    }
  }
  
  // 如果所有路径都失败，返回默认路径
  console.error('No worker script found, using default path');
  return '/gif.worker.js';
}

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

  static async fetchToSharpConverter(webpFile: File): Promise<string> {
    const formData = new FormData();
    formData.append("file", webpFile);

    const response = await fetch("/api/webp-to-gif", {
      method: "POST",
      body: formData,
    });

    if (response.ok) {
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      return url;
    } else {
      const data = await response.json();
      throw new Error(data.message || "转换失败，无法从Sharp转换器获取结果");
    }

  }
  
  /**
   * 将动态WebP转换为GIF
   * @param webpFile WebP文件
   * @returns GIF数据URL
   */
  static async convertAnimatedWebpToGif(webpFile: File): Promise<string> {

    try {
      // 尝试使用sharp转换
      const url = await ImageConverter.fetchToSharpConverter(webpFile);
      return url;
    } catch (error) {
      console.warn(error);
    }

    // 尝试找到worker脚本
    let workerPath;
    try {
      workerPath = await getWorkerPath();
      console.log(`Using worker script from: ${workerPath}`);
    } catch (error) {
      console.error("无法找到worker脚本:", error);
      workerPath = '/public/gif.worker.js'; // 使用公共目录路径
    }
  
    // 尝试使用视频方法转换
    try {
      // 使用FileReader读取文件内容以备后用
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

      // 检查是否为动态WebP
      const isAnimated = await ImageConverter.isAnimatedWebp(webpFile);
      if (!isAnimated) {
        console.log("非动态WebP，使用静态图像转换方法");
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
      } else {
        console.log("检测到动态WebP，使用动画转换方法");
      }
      
      // 为动态WebP创建宽高变量
      let webpWidth = 640; // 默认宽度
      let webpHeight = 480; // 默认高度
      
      // 尝试使用WebPRiffParser解析宽高信息
      try {
        const webpData = new Uint8Array(webpArrayBuffer);
        // 使用自定义接口类型
        const parser = WebPRiffParser(webpData, 0) as WebPInfo;
        
        // 安全地读取可能存在的宽高信息
        if (parser) {
          if (parser.width && Array.isArray(parser.width) && parser.width.length > 0) {
            webpWidth = parser.width[0];
            console.log(`从WebP中解析出宽度: ${webpWidth}`);
          }
          if (parser.height && Array.isArray(parser.height) && parser.height.length > 0) {
            webpHeight = parser.height[0];
            console.log(`从WebP中解析出高度: ${webpHeight}`);
          }
          
          // 尝试读取VP8宽高信息
          if (parser.frames && parser.frames.length > 0) {
            const frame = parser.frames[0];
            if (frame && frame.width) {
              webpWidth = frame.width;
              console.log(`从WebP帧中解析出宽度: ${webpWidth}`);
            }
            if (frame && frame.height) {
              webpHeight = frame.height;
              console.log(`从WebP帧中解析出高度: ${webpHeight}`);
            }
          }
        }
      } catch (parseError) {
        console.warn("WebP解析失败，使用默认尺寸", parseError);
      }
      
      // 创建GIF编码器
      console.log(`创建GIF编码器，使用Worker脚本: ${workerPath}`);
      const gif = new GIF({
        workers: 2,
        quality: 10,
        workerScript: workerPath,
        width: webpWidth,
        height: webpHeight,
        transparent: 'rgba(0,0,0,0)',
        debug: true // 启用调试模式以便在控制台看到更多信息
      });
      
      // 检查gif.js库是否正确初始化
      if (!gif || typeof gif.addFrame !== 'function') {
        throw new Error("GIF.js库初始化失败");
      }
      
      // 创建canvas用于绘制帧
      const canvas = document.createElement('canvas');
      canvas.width = webpWidth;
      canvas.height = webpHeight;
      const ctx = canvas.getContext('2d');
      
      if (!ctx) {
        throw new Error("无法创建canvas上下文");
      }
      
      // 手动提取帧数据
      // 使用视频方法作为WebP解码方案
      const video = document.createElement("video");
      video.autoplay = true;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      
      // 添加事件监听器用于检测加载失败
      let videoLoadFailed = false;
      
      video.addEventListener('error', (e) => {
        console.error("视频加载出错:", e);
        videoLoadFailed = true;
      });
      
      // 加载WebP文件
      const videoURL = URL.createObjectURL(webpFile);
      video.src = videoURL;
      
      // 检查视频是否在短时间内加载失败
      await new Promise(resolve => setTimeout(resolve, 500)); // 增加等待时间以确保视频能加载
      if (videoLoadFailed || video.error) {
        // 如果视频加载失败，则抛出错误，进入catch块进行替代处理
        throw new Error("视频无法加载WebP，切换到替代方案");
      }
      
      // 返回生成的GIF数据URL
      return new Promise((resolve, reject) => {
        // 增加超时检测
        const timeoutId = setTimeout(() => {
          reject(new Error("GIF生成超时，可能是Worker脚本加载失败"));
        }, 15000); // 15秒超时
        
        video.onloadedmetadata = () => {
          // 设置canvas尺寸与视频相同
          canvas.width = video.videoWidth || webpWidth;
          canvas.height = video.videoHeight || webpHeight;
          console.log(`视频尺寸: ${canvas.width}x${canvas.height}`);
          
          // 暂停视频以确保我们能控制播放
          video.pause();
          
          // 捕获帧
          let frameCount = 10; // 默认帧数
          
          // 如果能获取视频持续时间，则基于持续时间设置更合适的帧数
          if (video.duration && !isNaN(video.duration) && video.duration > 0) {
            const duration = Math.min(video.duration, 5); // 最多处理5秒
            // 每秒捕获8帧左右，但至少10帧，最多40帧
            frameCount = Math.max(10, Math.min(40, Math.round(duration * 8)));
            console.log(`基于持续时间(${duration}秒)，设置帧数为: ${frameCount}`);
          }
          
          const frameDelay = 100; // 固定帧延迟(毫秒)
          let currentFrame = 0;
          
          // 创建用于捕获帧的函数
          const captureFrame = () => {
            // 视频可能未完全加载，检查readyState
            if (video.readyState < 2) { // HAVE_CURRENT_DATA = 2
              video.play().catch(e => {
                console.error("视频播放失败:", e);
                clearTimeout(timeoutId);
                reject(new Error("视频播放失败"));
              });
              setTimeout(captureFrame, 100); // 稍后再试
              return;
            }
            
            // 绘制当前帧
            try {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              console.log(`捕获第${currentFrame + 1}帧`);
              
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
                console.log("所有帧捕获完成，开始渲染GIF");
                gif.render();
              }
            } catch (e) {
              console.error("帧捕获错误:", e);
              clearTimeout(timeoutId);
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
            clearTimeout(timeoutId);
            reject(new Error("无法播放视频来捕获帧"));
          });
        };
        
        // 处理视频错误
        video.onerror = () => {
          URL.revokeObjectURL(videoURL);
          clearTimeout(timeoutId);
          reject(new Error("视频加载失败，无法处理动态WebP"));
        };
        
        // GIF生成完成事件
        gif.on('finished', (blob: Blob) => {
          // 清理资源
          clearTimeout(timeoutId);
          URL.revokeObjectURL(videoURL);
          video.pause();
          video.remove(); // 移除视频元素
          console.log("GIF生成完成，大小: " + (blob.size / 1024).toFixed(2) + "KB");
          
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

        // 添加错误处理
        gif.on('abort', () => {
          URL.revokeObjectURL(videoURL);
          clearTimeout(timeoutId);
          video.pause();
          video.remove();
          reject(new Error("GIF生成过程被中止"));
        });
        
        gif.on('progress', (progress: number) => {
          console.log(`GIF生成进度: ${Math.round(progress * 100)}%`);
        });
        
        // 确保视频元素被添加到DOM中以便一些浏览器能正确处理它
        video.style.display = "none";
        document.body.appendChild(video);
      });
    } catch (error) {
      console.warn("WebP转GIF转换失败，使用图像帧提取方法", error);
      
      try {
        // 从WebP中直接提取帧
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
        
        const webpData = new Uint8Array(webpArrayBuffer);
        
        // 尝试使用WebPRiffParser解析WebP
        const parser = WebPRiffParser(webpData, 0) as WebPInfo;
        if (!parser) {
          throw new Error("无法解析WebP格式");
        }
        
        // 提取WebP信息 - 使用类型断言
        let webpWidth = 640;
        let webpHeight = 480;
        
        if (parser.width && Array.isArray(parser.width) && parser.width.length > 0) {
          webpWidth = parser.width[0];
        }
        if (parser.height && Array.isArray(parser.height) && parser.height.length > 0) {
          webpHeight = parser.height[0];
        }
          
        // 尝试读取VP8宽高信息
        if (parser.frames && parser.frames.length > 0) {
          const frame = parser.frames[0];
          if (frame && frame.width) {
            webpWidth = frame.width;
          }
          if (frame && frame.height) {
            webpHeight = frame.height;
          }
        }
        
        // 创建GIF编码器
        const gif = new GIF({
          workers: 2,
          quality: 10,
          workerScript: workerPath,
          width: webpWidth,
          height: webpHeight,
          transparent: 'rgba(0,0,0,0)',
          debug: true
        });
        
        // 创建新图像对象并将其绘制到canvas上
        const img = new Image();
        const canvas = document.createElement("canvas");
        canvas.width = webpWidth;
        canvas.height = webpHeight;
        const ctx = canvas.getContext("2d");
        
        if (!ctx) {
          throw new Error("无法创建canvas上下文");
        }
        
        return new Promise((resolve, reject) => {
          img.onload = () => {
            // 绘制到canvas
            ctx.clearRect(0, 0, webpWidth, webpHeight);
            ctx.drawImage(img, 0, 0, webpWidth, webpHeight);
            
            // 添加到GIF
            gif.addFrame(canvas, {
              copy: true,
              delay: 100,
              dispose: 0
            });
            
            // 完成GIF渲染
            gif.on('finished', (blob: Blob) => {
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
            
            gif.render();
          };
          
          img.onerror = () => {
            reject(new Error("加载WebP帧失败"));
          };
          
          img.src = URL.createObjectURL(webpFile);
        });
      } catch (parserError) {
        console.error("WebP解析失败，回退到基本方法", parserError);
        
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
                workers: 2,
                quality: 10,
                width: canvas.width,
                height: canvas.height,
                workerScript: workerPath,
                transparent: 'rgba(0,0,0,0)',
                debug: true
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