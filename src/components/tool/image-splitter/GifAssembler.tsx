import { Download, Film } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn, formatFileSize } from "@/lib/utils";
import type { GifAssembleOptions } from "@/lib/gif-assembler";

const PRESET_BACKGROUND_COLORS = ["#ffffff", "#000000", "#22c55e", "#3b82f6"];

export interface GifPreview {
  url: string;
  width: number;
  height: number;
  size: number;
}

interface GifAssemblerProps {
  frameCount: number;
  options: GifAssembleOptions;
  onOptionsChange: (options: GifAssembleOptions) => void;
  onGenerate: () => void;
  generating: boolean;
  result: GifPreview | null;
  onDownload: () => void;
}

export function GifAssembler({
  frameCount,
  options,
  onOptionsChange,
  onGenerate,
  generating,
  result,
  onDownload,
}: GifAssemblerProps) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="space-y-2">
          <Label htmlFor="gif-delay">每帧时长（ms）</Label>
          <Input
            id="gif-delay"
            type="number"
            min={20}
            step={10}
            value={options.delay}
            onChange={(event) =>
              onOptionsChange({ ...options, delay: Math.max(20, Number(event.target.value) || 0) })
            }
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="gif-fit">切片尺寸不一致时</Label>
          <select
            id="gif-fit"
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            value={options.fit}
            onChange={(event) =>
              onOptionsChange({ ...options, fit: event.target.value as GifAssembleOptions["fit"] })
            }
          >
            <option value="contain">按比例缩放居中（留边）</option>
            <option value="stretch">拉伸填满（可能变形）</option>
            <option value="cropToMin">按最小尺寸裁切（不缩放，居中裁掉多余部分）</option>
          </select>
        </div>
        <div className="space-y-2">
          <Label>背景色</Label>
          <div className="flex h-9 items-center gap-2">
            {PRESET_BACKGROUND_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => onOptionsChange({ ...options, backgroundColor: color })}
                className={cn(
                  "h-7 w-7 rounded-full border-2 transition",
                  options.backgroundColor.toLowerCase() === color
                    ? "border-primary ring-2 ring-primary/30"
                    : "border-border",
                )}
                style={{ backgroundColor: color }}
                aria-label={`背景色 ${color}`}
              />
            ))}
            <label
              className={cn(
                "relative h-7 w-7 cursor-pointer overflow-hidden rounded-full border-2",
                !PRESET_BACKGROUND_COLORS.includes(options.backgroundColor.toLowerCase())
                  ? "border-primary ring-2 ring-primary/30"
                  : "border-dashed border-border",
              )}
              title="自定义颜色"
            >
              <input
                type="color"
                value={options.backgroundColor}
                onChange={(event) => onOptionsChange({ ...options, backgroundColor: event.target.value })}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                aria-label="自定义背景色"
              />
              <span
                className="pointer-events-none block h-full w-full"
                style={{
                  backgroundColor: !PRESET_BACKGROUND_COLORS.includes(options.backgroundColor.toLowerCase())
                    ? options.backgroundColor
                    : "transparent",
                }}
              />
            </label>
          </div>
        </div>
      </div>

      <Button onClick={onGenerate} disabled={generating || frameCount === 0}>
        <Film className="w-4 h-4" />
        {generating ? "生成中..." : `按当前 ${frameCount} 张切片顺序生成 GIF`}
      </Button>

      {result && (
        <div className="space-y-3 rounded-xl border p-4">
          <div
            className="flex items-center justify-center overflow-hidden rounded-lg border bg-muted"
            style={{
              backgroundImage:
                "linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)",
              backgroundSize: "16px 16px",
              backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
            }}
          >
            <img src={result.url} alt="生成的 GIF 预览" className="max-h-[320px] max-w-full object-contain" />
          </div>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {result.width} × {result.height} · {formatFileSize(result.size)}
            </span>
            <Button size="sm" onClick={onDownload}>
              <Download className="w-4 h-4" />
              下载 GIF
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
