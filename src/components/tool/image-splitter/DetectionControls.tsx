import { ScanSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

interface DetectionControlsProps {
  tolerance: number;
  onToleranceChange: (value: number) => void;
  minAreaPercent: number;
  onMinAreaPercentChange: (value: number) => void;
  padding: number;
  onPaddingChange: (value: number) => void;
  onDetect: () => void;
  detecting: boolean;
  disabled: boolean;
}

export function DetectionControls({
  tolerance,
  onToleranceChange,
  minAreaPercent,
  onMinAreaPercentChange,
  padding,
  onPaddingChange,
  onDetect,
  detecting,
  disabled,
}: DetectionControlsProps) {
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex items-center justify-between text-sm">
          <Label htmlFor="tolerance">背景容差</Label>
          <span className="font-medium">{tolerance}</span>
        </div>
        <Slider
          id="tolerance"
          min={0}
          max={100}
          step={1}
          value={[tolerance]}
          onValueChange={(values) => onToleranceChange(values[0] ?? tolerance)}
        />
        <p className="text-xs text-muted-foreground">
          数值越大，判定为"背景"的颜色范围越宽松。检测数量不对时优先调整这里。
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="min-area">最小面积过滤（占整图百分比）</Label>
        <Input
          id="min-area"
          type="number"
          min={0}
          max={50}
          step={0.1}
          value={minAreaPercent}
          onChange={(event) => onMinAreaPercentChange(Number(event.target.value) || 0)}
        />
        <p className="text-xs text-muted-foreground">用于过滤噪点，比这个面积更小的区域会被忽略。</p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="padding">裁切边距（px）</Label>
        <Input
          id="padding"
          type="number"
          step={1}
          value={padding}
          onChange={(event) => onPaddingChange(Number(event.target.value) || 0)}
        />
        <p className="text-xs text-muted-foreground">正数向外扩展，负数向内收缩，用于微调每张切片的裁切范围。</p>
      </div>

      <Button onClick={onDetect} disabled={disabled || detecting} className="w-full">
        <ScanSearch className="w-4 h-4" />
        {detecting ? "检测中..." : "开始检测"}
      </Button>
    </div>
  );
}
