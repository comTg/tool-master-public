import GIF from "gif.js";

export interface GifAssembleOptions {
  delay: number;
  fit: "contain" | "stretch" | "cropToMin";
  backgroundColor: string;
}

export interface GifAssembleResult {
  blob: Blob;
  width: number;
  height: number;
}

const GIF_WORKER_PATH = "/gif.worker.js";
const GIF_QUALITY = 10;

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);

  return new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => {
      URL.revokeObjectURL(url);
      resolve(element);
    };
    element.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("帧图片加载失败"));
    };
    element.src = url;
  });
}

function drawFrame(
  image: HTMLImageElement,
  canvasWidth: number,
  canvasHeight: number,
  fit: GifAssembleOptions["fit"],
  backgroundColor: string,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("当前浏览器不支持 Canvas 处理");
  }

  context.fillStyle = backgroundColor;
  context.fillRect(0, 0, canvasWidth, canvasHeight);

  if (fit === "stretch") {
    context.drawImage(image, 0, 0, canvasWidth, canvasHeight);
    return canvas;
  }

  if (fit === "cropToMin") {
    const sourceX = (image.naturalWidth - canvasWidth) / 2;
    const sourceY = (image.naturalHeight - canvasHeight) / 2;

    context.drawImage(
      image,
      sourceX,
      sourceY,
      canvasWidth,
      canvasHeight,
      0,
      0,
      canvasWidth,
      canvasHeight,
    );
    return canvas;
  }

  const scale = Math.min(canvasWidth / image.naturalWidth, canvasHeight / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  const offsetX = (canvasWidth - drawWidth) / 2;
  const offsetY = (canvasHeight - drawHeight) / 2;

  context.drawImage(image, offsetX, offsetY, drawWidth, drawHeight);
  return canvas;
}

export async function assembleGif(
  frameBlobs: Blob[],
  options: GifAssembleOptions,
): Promise<GifAssembleResult> {
  if (frameBlobs.length === 0) {
    throw new Error("至少需要一帧图片才能生成 GIF");
  }

  const images = await Promise.all(frameBlobs.map(loadImageFromBlob));
  const pickSize = options.fit === "cropToMin" ? Math.min : Math.max;
  const canvasWidth = pickSize(...images.map((image) => image.naturalWidth));
  const canvasHeight = pickSize(...images.map((image) => image.naturalHeight));

  const gif = new GIF({
    workers: 2,
    quality: GIF_QUALITY,
    workerScript: GIF_WORKER_PATH,
    width: canvasWidth,
    height: canvasHeight,
    repeat: 0,
  });

  images.forEach((image) => {
    const frameCanvas = drawFrame(image, canvasWidth, canvasHeight, options.fit, options.backgroundColor);
    gif.addFrame(frameCanvas, { delay: options.delay, copy: true });
  });

  return new Promise((resolve, reject) => {
    gif.on("finished", (blob: Blob) => {
      resolve({ blob, width: canvasWidth, height: canvasHeight });
    });

    gif.on("abort", () => {
      reject(new Error("GIF 生成被中止"));
    });

    gif.render();
  });
}
