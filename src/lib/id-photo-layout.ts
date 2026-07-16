export interface IdPhotoLayoutOptions {
  photoWidthMm: number;
  photoHeightMm: number;
  paperWidthMm: number;
  paperHeightMm: number;
  dpi: number;
  marginMm: number;
  gapMm: number;
  copies: number;
  backgroundColor: string;
  outputFormat: "image/jpeg" | "image/png";
}

export interface IdPhotoCapacity {
  columns: number;
  rows: number;
  maximum: number;
}

export interface IdPhotoSheet {
  blob: Blob;
  width: number;
  height: number;
  capacity: IdPhotoCapacity;
}

function millimetersToPixels(mm: number, dpi: number): number {
  return Math.max(1, Math.round((mm / 25.4) * dpi));
}

function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("图片加载失败，当前浏览器可能不支持该格式"));
    };
    image.src = url;
  });
}

function toBlob(canvas: HTMLCanvasElement, mimeType: IdPhotoLayoutOptions["outputFormat"]): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("证件照导出失败，请重试"))),
      mimeType,
      mimeType === "image/jpeg" ? 0.95 : undefined,
    );
  });
}

/** 计算指定纸张与照片尺寸能容纳的最大数量；不足一张时 maximum 为 0。 */
export function getIdPhotoCapacity(options: IdPhotoLayoutOptions): IdPhotoCapacity {
  const photoWidth = millimetersToPixels(options.photoWidthMm, options.dpi);
  const photoHeight = millimetersToPixels(options.photoHeightMm, options.dpi);
  const paperWidth = millimetersToPixels(options.paperWidthMm, options.dpi);
  const paperHeight = millimetersToPixels(options.paperHeightMm, options.dpi);
  const margin = millimetersToPixels(options.marginMm, options.dpi);
  const gap = millimetersToPixels(options.gapMm, options.dpi);
  const columns = Math.max(0, Math.floor((paperWidth - margin * 2 + gap) / (photoWidth + gap)));
  const rows = Math.max(0, Math.floor((paperHeight - margin * 2 + gap) / (photoHeight + gap)));
  return { columns, rows, maximum: columns * rows };
}

/**
 * 将一张照片按“覆盖裁切”方式排版到纸张：不拉伸人像，超出比例的边缘会居中裁掉。
 * 输出像素受 dpi 限制（界面限制为 300），避免大画布耗尽手机内存。
 */
export async function createIdPhotoSheet(file: File, options: IdPhotoLayoutOptions): Promise<IdPhotoSheet> {
  if (options.dpi < 72 || options.dpi > 300) throw new Error("DPI 需在 72 到 300 之间");
  const capacity = getIdPhotoCapacity(options);
  if (capacity.maximum === 0) throw new Error("纸张尺寸不足以容纳一张照片，请调整尺寸或边距");
  if (!Number.isInteger(options.copies) || options.copies < 1) throw new Error("排版张数需为正整数");
  if (options.copies > capacity.maximum) throw new Error(`当前纸张最多可排 ${capacity.maximum} 张`);

  const image = await loadImage(file);
  const paperWidth = millimetersToPixels(options.paperWidthMm, options.dpi);
  const paperHeight = millimetersToPixels(options.paperHeightMm, options.dpi);
  const photoWidth = millimetersToPixels(options.photoWidthMm, options.dpi);
  const photoHeight = millimetersToPixels(options.photoHeightMm, options.dpi);
  const margin = millimetersToPixels(options.marginMm, options.dpi);
  const gap = millimetersToPixels(options.gapMm, options.dpi);
  const canvas = document.createElement("canvas");
  canvas.width = paperWidth;
  canvas.height = paperHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器不支持 Canvas 图片处理");
  context.fillStyle = options.backgroundColor;
  context.fillRect(0, 0, paperWidth, paperHeight);

  const scale = Math.max(photoWidth / image.naturalWidth, photoHeight / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  for (let index = 0; index < options.copies; index += 1) {
    const column = index % capacity.columns;
    const row = Math.floor(index / capacity.columns);
    const x = margin + column * (photoWidth + gap);
    const y = margin + row * (photoHeight + gap);
    context.save();
    context.beginPath();
    context.rect(x, y, photoWidth, photoHeight);
    context.clip();
    context.drawImage(
      image,
      x + (photoWidth - drawWidth) / 2,
      y + (photoHeight - drawHeight) / 2,
      drawWidth,
      drawHeight,
    );
    context.restore();
  }
  return { blob: await toBlob(canvas, options.outputFormat), width: paperWidth, height: paperHeight, capacity };
}
