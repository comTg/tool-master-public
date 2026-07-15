export type RgbColor = { r: number; g: number; b: number };

export interface ContrastResult {
  ratio: number;
  aaNormal: boolean;
  aaLarge: boolean;
  aaaNormal: boolean;
  aaaLarge: boolean;
}

/** 规范化 #RGB / #RRGGBB 为小写 #RRGGBB；仅接受不透明十六进制色。 */
export function normalizeHexColor(value: string): string | null {
  let hex = value.trim();
  if (!hex.startsWith("#")) hex = `#${hex}`;
  if (/^#[0-9a-f]{3}$/i.test(hex)) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : null;
}

export function hexToRgb(hex: string): RgbColor | null {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;
  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16),
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (channel: number) =>
    Math.max(0, Math.min(255, Math.round(channel)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** WCAG 2.x 相对亮度：先做 sRGB 线性化，再按人眼敏感度加权。 */
export function relativeLuminance(color: RgbColor): number {
  const linear = ([color.r, color.g, color.b] as const).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function getContrastRatio(foreground: string, background: string): number | null {
  const fg = hexToRgb(foreground);
  const bg = hexToRgb(background);
  if (!fg || !bg) return null;
  const [lighter, darker] = [relativeLuminance(fg), relativeLuminance(bg)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getContrastResult(foreground: string, background: string): ContrastResult | null {
  const ratio = getContrastRatio(foreground, background);
  if (ratio === null) return null;
  return {
    ratio,
    aaNormal: ratio >= 4.5,
    aaLarge: ratio >= 3,
    aaaNormal: ratio >= 7,
    aaaLarge: ratio >= 4.5,
  };
}

function mix(start: RgbColor, end: RgbColor, amount: number): RgbColor {
  return {
    r: start.r + (end.r - start.r) * amount,
    g: start.g + (end.g - start.g) * amount,
    b: start.b + (end.b - start.b) * amount,
  };
}

/**
 * 仅沿当前前景色到黑/白的方向微调，通过二分搜索找到满足目标对比度的最近颜色。
 * 这样保留原色倾向；若黑白都无法达标（理论上不会），返回 null。
 */
export function suggestForegroundColor(foreground: string, background: string, target = 4.5): string | null {
  const source = hexToRgb(foreground);
  if (!source || !hexToRgb(background)) return null;
  if ((getContrastRatio(foreground, background) ?? 0) >= target) return normalizeHexColor(foreground);

  const candidates = [
    { color: { r: 0, g: 0, b: 0 }, amount: 0 },
    { color: { r: 255, g: 255, b: 255 }, amount: 0 },
  ];

  for (const candidate of candidates) {
    if ((getContrastRatio(rgbToHex(candidate.color), background) ?? 0) < target) continue;
    let low = 0;
    let high = 1;
    for (let step = 0; step < 18; step++) {
      const middle = (low + high) / 2;
      const color = rgbToHex(mix(source, candidate.color, middle));
      if ((getContrastRatio(color, background) ?? 0) >= target) high = middle;
      else low = middle;
    }
    candidate.amount = high;
  }

  const available = candidates.filter((candidate) => candidate.amount > 0);
  if (available.length === 0) return null;
  const closest = available.reduce((best, candidate) => (candidate.amount < best.amount ? candidate : best));
  return rgbToHex(mix(source, closest.color, closest.amount));
}
