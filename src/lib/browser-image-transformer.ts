export type FileSizeUnit = "KB" | "MB";
export type OutputFormat = "auto" | "image/jpeg" | "image/png" | "image/webp";
type OutputMimeType = Exclude<OutputFormat, "auto">;

export interface BrowserImageTransformOptions {
  resize: {
    enabled: boolean;
    width?: number;
    height?: number;
    keepAspectRatio: boolean;
  };
  limitFileSize: {
    enabled: boolean;
    value?: number;
    unit: FileSizeUnit;
  };
  roundedCorners: {
    enabled: boolean;
    radius?: number;
  };
  output: {
    format: OutputFormat;
  };
}

export interface BrowserImageTransformResult {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
  targetBytes?: number;
  targetMet: boolean;
  autoDownscaled: boolean;
}

export interface BrowserImagePreviewResult {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
}

type LoadedImage = {
  image: HTMLImageElement;
  width: number;
  height: number;
};

type BlobCandidate = {
  blob: Blob;
  mimeType: OutputMimeType;
  quality: number;
  targetMet: boolean;
  clarityScore: number;
};

const DIRECT_OUTPUT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const LOSSY_OUTPUT_TYPES = new Set(["image/jpeg", "image/webp"]);
const HIGH_QUALITY = 0.98;
const MIN_ACCEPTABLE_QUALITY = 0.78;
const STRICT_MIN_QUALITY = 0.5;
const TARGET_TOLERANCE_RATIO = 0.95;

function isOutputFormat(value: string): value is OutputMimeType {
  return value === "image/jpeg" || value === "image/png" || value === "image/webp";
}

function parseTargetBytes(value?: number, unit: FileSizeUnit = "KB") {
  if (!value || value <= 0) {
    return undefined;
  }

  return unit === "MB" ? value * 1024 * 1024 : value * 1024;
}

function getTargetBytes(options: BrowserImageTransformOptions) {
  if (!options.limitFileSize.enabled) {
    return undefined;
  }

  return parseTargetBytes(options.limitFileSize.value, options.limitFileSize.unit);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function getOutputMimeType(
  file: File,
  options: BrowserImageTransformOptions,
): OutputMimeType {
  if (options.output.format !== "auto") {
    return options.output.format;
  }

  const inputType = file.type || "image/png";

  if (options.limitFileSize.enabled) {
    if (options.roundedCorners.enabled) {
      return "image/webp";
    }

    if (inputType === "image/jpeg" || inputType === "image/webp") {
      return inputType;
    }

    return "image/webp";
  }

  if (options.roundedCorners.enabled) {
    return inputType === "image/webp" ? "image/webp" : "image/png";
  }

  if (isOutputFormat(inputType) && DIRECT_OUTPUT_TYPES.has(inputType)) {
    return inputType;
  }

  return "image/png";
}

function getCandidateMimeTypes(
  file: File,
  options: BrowserImageTransformOptions,
): OutputMimeType[] {
  if (options.output.format !== "auto") {
    return [options.output.format];
  }

  const inputType = file.type || "image/png";

  if (!options.limitFileSize.enabled) {
    return [getOutputMimeType(file, options)];
  }

  if (options.roundedCorners.enabled) {
    if (inputType === "image/png") {
      return ["image/png", "image/webp"];
    }

    if (inputType === "image/webp") {
      return ["image/webp", "image/png"];
    }

    return ["image/png", "image/webp"];
  }

  if (inputType === "image/jpeg") {
    return ["image/jpeg", "image/webp"];
  }

  if (inputType === "image/webp") {
    return ["image/webp", "image/png", "image/jpeg"];
  }

  if (inputType === "image/png") {
    return ["image/png", "image/webp", "image/jpeg"];
  }

  return ["image/png", "image/webp", "image/jpeg"];
}

function createCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("当前浏览器不支持 Canvas 处理");
  }

  return { canvas, context };
}

function buildRoundedRectPath(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  radius: number,
) {
  const safeRadius = clamp(radius, 0, Math.min(width, height) / 2);

  context.beginPath();
  context.moveTo(safeRadius, 0);
  context.lineTo(width - safeRadius, 0);
  context.quadraticCurveTo(width, 0, width, safeRadius);
  context.lineTo(width, height - safeRadius);
  context.quadraticCurveTo(width, height, width - safeRadius, height);
  context.lineTo(safeRadius, height);
  context.quadraticCurveTo(0, height, 0, height - safeRadius);
  context.lineTo(0, safeRadius);
  context.quadraticCurveTo(0, 0, safeRadius, 0);
  context.closePath();
}

function drawImageToCanvas(
  image: CanvasImageSource,
  width: number,
  height: number,
  options: BrowserImageTransformOptions,
) {
  const { canvas, context } = createCanvas(width, height);

  context.clearRect(0, 0, width, height);

  if (options.roundedCorners.enabled) {
    buildRoundedRectPath(
      context,
      width,
      height,
      clamp(options.roundedCorners.radius || 0, 0, Math.min(width, height) / 2),
    );
    context.clip();
  }

  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("图片导出失败，请重试"));
          return;
        }

        resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}

function getMimeBaseClarityScore(mimeType: string, inputMimeType: string) {
  let score = 1;

  if (mimeType === inputMimeType) {
    score += 1.4;
  }

  if (mimeType === "image/png") {
    score += 1.2;
  } else if (mimeType === "image/webp") {
    score += 0.85;
  } else if (mimeType === "image/jpeg") {
    score += 0.75;
  }

  return score;
}

function shouldKeepOriginalFile(file: File, options: BrowserImageTransformOptions) {
  if (options.resize.enabled || options.roundedCorners.enabled || options.limitFileSize.enabled) {
    return false;
  }

  if (!isOutputFormat(file.type)) {
    return false;
  }

  return options.output.format === "auto" || options.output.format === file.type;
}

async function loadImage(file: File): Promise<LoadedImage> {
  const objectUrl = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("图片加载失败，当前浏览器可能不支持该格式"));
      element.src = objectUrl;
    });

    return {
      image,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function getTargetDimensions(
  originalWidth: number,
  originalHeight: number,
  options: BrowserImageTransformOptions,
) {
  if (!options.resize.enabled) {
    return {
      width: originalWidth,
      height: originalHeight,
      isFixedByUser: false,
    };
  }

  const requestedWidth = options.resize.width;
  const requestedHeight = options.resize.height;

  if (!requestedWidth && !requestedHeight) {
    throw new Error("开启分辨率调整后，至少需要填写宽度或高度");
  }

  if (options.resize.keepAspectRatio) {
    if (requestedWidth && requestedHeight) {
      const scale = Math.min(requestedWidth / originalWidth, requestedHeight / originalHeight);
      return {
        width: Math.max(1, Math.round(originalWidth * scale)),
        height: Math.max(1, Math.round(originalHeight * scale)),
        isFixedByUser: true,
      };
    }

    if (requestedWidth) {
      return {
        width: requestedWidth,
        height: Math.max(1, Math.round((originalHeight / originalWidth) * requestedWidth)),
        isFixedByUser: true,
      };
    }

    return {
      width: Math.max(1, Math.round((originalWidth / originalHeight) * (requestedHeight || originalHeight))),
      height: requestedHeight || originalHeight,
      isFixedByUser: true,
    };
  }

  return {
    width: requestedWidth || originalWidth,
    height: requestedHeight || originalHeight,
    isFixedByUser: true,
  };
}

async function findBestBlobWithinTarget(
  canvas: HTMLCanvasElement,
  mimeType: OutputMimeType,
  targetBytes: number,
  inputMimeType: string,
  minQuality = MIN_ACCEPTABLE_QUALITY,
): Promise<BlobCandidate> {
  const baseClarityScore = getMimeBaseClarityScore(mimeType, inputMimeType);

  if (!LOSSY_OUTPUT_TYPES.has(mimeType)) {
    const blob = await canvasToBlob(canvas, mimeType);
    return {
      blob,
      mimeType,
      quality: 1,
      targetMet: blob.size <= targetBytes,
      clarityScore: baseClarityScore + 1,
    };
  }

  const highQualityBlob = await canvasToBlob(canvas, mimeType, HIGH_QUALITY);
  if (highQualityBlob.size <= targetBytes) {
    return {
      blob: highQualityBlob,
      mimeType,
      quality: HIGH_QUALITY,
      targetMet: true,
      clarityScore: baseClarityScore + HIGH_QUALITY,
    };
  }

  const minimumQualityBlob = await canvasToBlob(canvas, mimeType, minQuality);
  if (minimumQualityBlob.size > targetBytes) {
    return {
      blob: minimumQualityBlob,
      mimeType,
      quality: minQuality,
      targetMet: false,
      clarityScore: baseClarityScore + minQuality,
    };
  }

  let bestBlob = minimumQualityBlob;
  let bestQuality = minQuality;
  let low = minQuality;
  let high = HIGH_QUALITY;

  for (let index = 0; index < 10; index += 1) {
    const quality = (low + high) / 2;
    const candidate = await canvasToBlob(canvas, mimeType, quality);

    if (candidate.size <= targetBytes) {
      bestBlob = candidate;
      bestQuality = quality;
      low = quality;
    } else {
      high = quality;
    }
  }

  return {
    blob: bestBlob,
    mimeType,
    quality: bestQuality,
    targetMet: bestBlob.size <= targetBytes,
    clarityScore: baseClarityScore + bestQuality,
  };
}

function chooseBestMetCandidate(candidates: BlobCandidate[], targetBytes: number) {
  const nearTargetCandidates = candidates.filter(
    (candidate) => candidate.blob.size >= targetBytes * TARGET_TOLERANCE_RATIO,
  );
  const pool = nearTargetCandidates.length > 0 ? nearTargetCandidates : candidates;

  return [...pool].sort((left, right) => {
    const sizeGapDifference = Math.abs(right.blob.size - left.blob.size);
    const closenessWindow = targetBytes * 0.05;

    if (sizeGapDifference > closenessWindow) {
      return right.blob.size - left.blob.size;
    }

    if (right.clarityScore !== left.clarityScore) {
      return right.clarityScore - left.clarityScore;
    }

    return right.blob.size - left.blob.size;
  })[0];
}

function chooseBestOversizedCandidate(candidates: BlobCandidate[]) {
  return [...candidates].sort((left, right) => left.blob.size - right.blob.size)[0];
}

async function evaluateCandidates(
  canvas: HTMLCanvasElement,
  candidateMimeTypes: OutputMimeType[],
  targetBytes: number,
  inputMimeType: string,
  minQuality = MIN_ACCEPTABLE_QUALITY,
) {
  return Promise.all(
    candidateMimeTypes.map((mimeType) =>
      findBestBlobWithinTarget(canvas, mimeType, targetBytes, inputMimeType, minQuality),
    ),
  );
}

export async function renderImagePreview(
  file: File,
  options: BrowserImageTransformOptions,
): Promise<BrowserImagePreviewResult> {
  const loadedImage = await loadImage(file);

  if (shouldKeepOriginalFile(file, options)) {
    return {
      blob: file,
      width: loadedImage.width,
      height: loadedImage.height,
      mimeType: file.type,
    };
  }

  const outputMimeType = getOutputMimeType(file, options);
  const targetDimensions = getTargetDimensions(loadedImage.width, loadedImage.height, options);
  const canvas = drawImageToCanvas(
    loadedImage.image,
    targetDimensions.width,
    targetDimensions.height,
    options,
  );
  const blob = await canvasToBlob(
    canvas,
    outputMimeType,
    LOSSY_OUTPUT_TYPES.has(outputMimeType) ? HIGH_QUALITY : undefined,
  );

  return {
    blob,
    width: targetDimensions.width,
    height: targetDimensions.height,
    mimeType: outputMimeType,
  };
}

export async function transformImage(
  file: File,
  options: BrowserImageTransformOptions,
): Promise<BrowserImageTransformResult> {
  const loadedImage = await loadImage(file);
  const targetBytes = getTargetBytes(options);
  const baseDimensions = getTargetDimensions(loadedImage.width, loadedImage.height, options);
  const candidateMimeTypes = getCandidateMimeTypes(file, options);

  let currentWidth = baseDimensions.width;
  let currentHeight = baseDimensions.height;
  let autoDownscaled = false;
  let finalMimeType = getOutputMimeType(file, options);

  const renderCanvas = (width: number, height: number) =>
    drawImageToCanvas(loadedImage.image, width, height, options);

  if (shouldKeepOriginalFile(file, options)) {
    return {
      blob: file,
      width: loadedImage.width,
      height: loadedImage.height,
      mimeType: file.type,
      targetMet: true,
      autoDownscaled,
    };
  }

  if (
    targetBytes &&
    options.output.format === "auto" &&
    !options.resize.enabled &&
    !options.roundedCorners.enabled &&
    DIRECT_OUTPUT_TYPES.has(file.type) &&
    file.size <= targetBytes
  ) {
    return {
      blob: file,
      width: loadedImage.width,
      height: loadedImage.height,
      mimeType: file.type,
      targetBytes,
      targetMet: true,
      autoDownscaled,
    };
  }

  if (!targetBytes) {
    const canvas = renderCanvas(currentWidth, currentHeight);
    const blob = await canvasToBlob(
      canvas,
      finalMimeType,
      LOSSY_OUTPUT_TYPES.has(finalMimeType) ? 0.92 : undefined,
    );

    return {
      blob,
      width: currentWidth,
      height: currentHeight,
      mimeType: finalMimeType,
      targetMet: true,
      autoDownscaled,
    };
  }

  let finalBlob: Blob | null = null;
  let finalTargetMet = false;
  const inputMimeType = file.type || "image/png";

  for (let index = 0; index < 8; index += 1) {
    const canvas = renderCanvas(currentWidth, currentHeight);
    const candidates = await evaluateCandidates(
      canvas,
      candidateMimeTypes,
      targetBytes,
      inputMimeType,
      MIN_ACCEPTABLE_QUALITY,
    );
    const metCandidates = candidates.filter((candidate) => candidate.targetMet);

    if (metCandidates.length > 0) {
      const bestCandidate = chooseBestMetCandidate(metCandidates, targetBytes);
      finalBlob = bestCandidate.blob;
      finalMimeType = bestCandidate.mimeType;
      finalTargetMet = true;
      break;
    }

    const oversizedCandidate = chooseBestOversizedCandidate(candidates);
    finalBlob = oversizedCandidate.blob;
    finalMimeType = oversizedCandidate.mimeType;
    finalTargetMet = false;

    if (baseDimensions.isFixedByUser) {
      break;
    }

    const scale = clamp(Math.sqrt(targetBytes / oversizedCandidate.blob.size) * 0.99, 0.72, 0.94);
    const nextWidth = Math.max(1, Math.floor(currentWidth * scale));
    const nextHeight = Math.max(1, Math.floor(currentHeight * scale));

    if (nextWidth === currentWidth && nextHeight === currentHeight) {
      break;
    }

    currentWidth = nextWidth;
    currentHeight = nextHeight;
    autoDownscaled = true;
  }

  if (!finalTargetMet) {
    for (let index = 0; index < 6; index += 1) {
      const canvas = renderCanvas(currentWidth, currentHeight);
      const strictCandidates = await evaluateCandidates(
        canvas,
        candidateMimeTypes,
        targetBytes,
        inputMimeType,
        STRICT_MIN_QUALITY,
      );
      const strictMetCandidates = strictCandidates.filter((candidate) => candidate.targetMet);

      if (strictMetCandidates.length > 0) {
        const bestCandidate = chooseBestMetCandidate(strictMetCandidates, targetBytes);
        finalBlob = bestCandidate.blob;
        finalMimeType = bestCandidate.mimeType;
        finalTargetMet = true;
        break;
      }

      const oversizedCandidate = chooseBestOversizedCandidate(strictCandidates);
      finalBlob = oversizedCandidate.blob;
      finalMimeType = oversizedCandidate.mimeType;
      finalTargetMet = false;

      if (baseDimensions.isFixedByUser) {
        break;
      }

      const scale = clamp(Math.sqrt(targetBytes / oversizedCandidate.blob.size) * 0.97, 0.58, 0.88);
      const nextWidth = Math.max(1, Math.floor(currentWidth * scale));
      const nextHeight = Math.max(1, Math.floor(currentHeight * scale));

      if (nextWidth === currentWidth && nextHeight === currentHeight) {
        break;
      }

      currentWidth = nextWidth;
      currentHeight = nextHeight;
      autoDownscaled = true;
    }
  }

  if (!finalBlob) {
    throw new Error("图片处理失败，请重试");
  }

  return {
    blob: finalBlob,
    width: currentWidth,
    height: currentHeight,
    mimeType: finalMimeType,
    targetBytes,
    targetMet: finalTargetMet,
    autoDownscaled,
  };
}
