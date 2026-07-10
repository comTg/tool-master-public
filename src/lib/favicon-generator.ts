// 图标生成的通用数据逻辑。Canvas 绘制放在页面层，此处只定义尺寸和 ICO 二进制封装。

export const FAVICON_SIZES = [16, 32, 48, 180, 192, 512] as const;

export type FaviconSize = (typeof FAVICON_SIZES)[number];

export interface IconPngData {
  size: FaviconSize;
  data: Uint8Array;
}

export type IconShape = "rounded" | "circle";
export type IconStylePreset = "custom" | "macos" | "android";
export type IconFitMode = "contain" | "cover";

/** 1:1 裁剪框中的图像变换；偏移量以裁剪框边长的百分比表示。 */
export interface IconCropTransform {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

/** 图标画布的视觉参数；数值均使用相对于图标边长的百分比。 */
export interface IconStyleOptions {
  shape: IconShape;
  cornerRadius: number;
  contentPadding: number;
  outerMargin: number;
  transparentBackground: boolean;
  backgroundColor: string;
  shadow: {
    enabled: boolean;
    color: string;
    blur: number;
    offsetY: number;
    opacity: number;
  };
}

export interface IconStylePresetDefinition {
  id: IconStylePreset;
  label: string;
  description: string;
  fitMode: IconFitMode;
  options: IconStyleOptions;
}

/**
 * 常用图标外观预设。macOS 预设保留外圈以容纳阴影；Android 预设采用圆形自适应图标安全区。
 * 用户仍可在页面中继续调节每一个参数。
 */
export const ICON_STYLE_PRESETS: IconStylePresetDefinition[] = [
  {
    id: "custom",
    label: "自定义",
    description: "透明背景，按原图输出",
    fitMode: "contain",
    options: {
      shape: "rounded",
      cornerRadius: 18,
      contentPadding: 0,
      outerMargin: 0,
      transparentBackground: true,
      backgroundColor: "#ffffff",
      shadow: { enabled: false, color: "#000000", blur: 10, offsetY: 3, opacity: 24 },
    },
  },
  {
    id: "macos",
    label: "macOS 风格",
    description: "圆角方形、浅色底和柔和投影",
    fitMode: "cover",
    options: {
      shape: "rounded",
      cornerRadius: 22,
      contentPadding: 5,
      outerMargin: 9,
      transparentBackground: false,
      backgroundColor: "#f5f5f7",
      shadow: { enabled: true, color: "#1d1d1f", blur: 10, offsetY: 3, opacity: 24 },
    },
  },
  {
    id: "android",
    label: "Android 圆形",
    description: "圆形自适应图标和安全边距",
    fitMode: "contain",
    options: {
      shape: "circle",
      cornerRadius: 50,
      contentPadding: 12,
      outerMargin: 4,
      transparentBackground: false,
      backgroundColor: "#3ddc84",
      shadow: { enabled: false, color: "#000000", blur: 8, offsetY: 2, opacity: 20 },
    },
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

/** 返回独立副本，避免页面编辑某个预设时修改共享常量。 */
export function getIconStylePreset(id: IconStylePreset): IconStylePresetDefinition {
  const preset = ICON_STYLE_PRESETS.find((item) => item.id === id) ?? ICON_STYLE_PRESETS[0];
  return {
    ...preset,
    options: { ...preset.options, shadow: { ...preset.options.shadow } },
  };
}

/** 约束样式输入范围，防止边距过大、圆角越界或阴影数值异常。 */
export function normalizeIconStyle(options: IconStyleOptions): IconStyleOptions {
  return {
    ...options,
    cornerRadius: clamp(options.cornerRadius, 0, 50),
    contentPadding: clamp(options.contentPadding, 0, 40),
    outerMargin: clamp(options.outerMargin, 0, 24),
    shadow: {
      ...options.shadow,
      blur: clamp(options.shadow.blur, 0, 30),
      offsetY: clamp(options.shadow.offsetY, -12, 20),
      opacity: clamp(options.shadow.opacity, 0, 100),
    },
  };
}

/** 返回原图在 1:1 裁剪框中绘制后的尺寸，单位为裁剪框边长的百分比。 */
export function getCropImageBounds(width: number, height: number, fitMode: IconFitMode, zoom: number) {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const base = fitMode === "cover" ? Math.min(safeWidth, safeHeight) : Math.max(safeWidth, safeHeight);
  const scale = (100 / base) * Math.min(3, Math.max(1, zoom));
  return { width: safeWidth * scale, height: safeHeight * scale };
}

/** 限制平移范围：裁剪填充不露底，完整保留模式在有留白的一侧保持居中。 */
export function constrainIconCropTransform(
  transform: IconCropTransform,
  image: { width: number; height: number },
  fitMode: IconFitMode,
): IconCropTransform {
  const zoom = Math.min(3, Math.max(1, transform.zoom));
  const bounds = getCropImageBounds(image.width, image.height, fitMode, zoom);
  const maxOffsetX = Math.max(0, (bounds.width - 100) / 2);
  const maxOffsetY = Math.max(0, (bounds.height - 100) / 2);
  return {
    zoom,
    offsetX: Math.min(maxOffsetX, Math.max(-maxOffsetX, transform.offsetX)),
    offsetY: Math.min(maxOffsetY, Math.max(-maxOffsetY, transform.offsetY)),
  };
}

/**
 * 将多份 PNG 数据嵌入 ICO 容器。现代浏览器和 Windows 均可识别 PNG 压缩的 ICO 条目；
 * 尺寸为 256 时 ICO 头中的宽高应写为 0，这里也兼容该规则。
 */
export function createIco(pngs: IconPngData[]): Uint8Array {
  if (!pngs.length) return new Uint8Array();
  const headerSize = 6 + pngs.length * 16;
  const totalSize = headerSize + pngs.reduce((total, png) => total + png.data.byteLength, 0);
  const bytes = new Uint8Array(totalSize);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type: icon
  view.setUint16(4, pngs.length, true);

  let offset = headerSize;
  pngs.forEach((png, index) => {
    const entry = 6 + index * 16;
    bytes[entry] = png.size >= 256 ? 0 : png.size;
    bytes[entry + 1] = png.size >= 256 ? 0 : png.size;
    bytes[entry + 2] = 0; // 调色板颜色数量，PNG 不使用
    bytes[entry + 3] = 0;
    view.setUint16(entry + 4, 1, true); // color planes
    view.setUint16(entry + 6, 32, true); // bits per pixel
    view.setUint32(entry + 8, png.data.byteLength, true);
    view.setUint32(entry + 12, offset, true);
    bytes.set(png.data, offset);
    offset += png.data.byteLength;
  });
  return bytes;
}

/** 文件名仅保留安全字符，避免下载名称在不同系统中异常。 */
export function normalizeIconFileName(name: string): string {
  const normalized = name.trim().replace(/[\\/:*?"<>|]/g, "-");
  return normalized || "app-icon";
}
