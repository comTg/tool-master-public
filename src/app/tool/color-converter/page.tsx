"use client"

import { useState, useEffect, useMemo, useCallback } from "react"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Separator } from "@/components/ui/separator"
import { toast } from "sonner"

// 将颜色显示区域拆分为单独组件
const ColorDisplay = ({ format, value, formatLabel, onCopy, isCopied }: {
  format: string;
  value: string;
  formatLabel: string;
  onCopy: (value: string, format: string) => void;
  isCopied: boolean;
}) => (
  <div className="space-y-2 flex items-center">
    <h3 className="font-medium mr-4 w-30 text-right">{formatLabel}: </h3>
    <div className="flex flex-1 items-center justify-between p-3 bg-muted rounded-md">
      <code className="text-sm font-mono">{value}</code>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button 
            variant="ghost" 
            size="sm" 
            onClick={() => onCopy(value, format)}
          >
            {isCopied ? (
              <span className="text-green-500">已复制</span>
            ) : "复制"}
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {isCopied ? "已复制！" : "复制到剪贴板"}
        </TooltipContent>
      </Tooltip>
    </div>
  </div>
);

// 颜色格式验证和规范化处理：合法返回规范化后的 #RRGGBB，非法返回 null（不再静默回退默认色）
const normalizeColor = (inputColor: string): string | null => {
  // 移除所有空格
  let color = inputColor.trim();

  // 检查是否有#前缀，如果没有则添加
  if (!color.startsWith('#')) {
    color = '#' + color;
  }

  // 处理简写形式 #RGB 转换为 #RRGGBB
  if (/^#[0-9A-Fa-f]{3}$/.test(color)) {
    color = '#' + color[1] + color[1] + color[2] + color[2] + color[3] + color[3];
  }

  // 验证是否为有效的6位十六进制颜色
  if (/^#[0-9A-Fa-f]{6}$/.test(color)) {
    return color.toLowerCase();
  }

  // 格式不正确
  return null;
};

// 透明度输入统一 clamp 到 0–100，并对 NaN（如清空输入框）回退为 0
const clampOpacity = (raw: number): number => {
  if (Number.isNaN(raw)) return 0;
  return Math.min(100, Math.max(0, raw));
};

export default function ColorConverter() {
  const [color, setColor] = useState("#1e90ff")
  const [inputValue, setInputValue] = useState("#1e90ff")
  const [opacity, setOpacity] = useState(100)
  const [copied, setCopied] = useState<string | null>(null)
  const [isValidColor, setIsValidColor] = useState(true)

  // 使用useMemo缓存计算结果
  const colorFormats = useMemo(() => {
    // 透明度值(0-100)转换为16进制(00-ff)
    const opacityToHex = (opacity: number): string => {
      const hexOpacity = Math.round((opacity / 100) * 255).toString(16)
      return hexOpacity.length === 1 ? `0${hexOpacity}` : hexOpacity
    }

    // 转换颜色格式
    const hexToRgb = (hex: string): string => {
      const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
      if (!result) return "无效的颜色值"
      const r = parseInt(result[1], 16)
      const g = parseInt(result[2], 16)
      const b = parseInt(result[3], 16)
      return `rgb(${r}, ${g}, ${b})`
    }

    const hexToRgba = (hex: string, opacity: number): string => {
      const rgb = hexToRgb(hex)
      if (rgb === "无效的颜色值") return rgb
      const alpha = opacity / 100
      return rgb.replace("rgb", "rgba").replace(")", `, ${alpha.toFixed(2)})`)
    }

    const hexToHsl = (hex: string): string => {
      const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
      if (!result) return "无效的颜色值"
      
      const r = parseInt(result[1], 16) / 255
      const g = parseInt(result[2], 16) / 255
      const b = parseInt(result[3], 16) / 255
      
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      let h = 0, s = 0
      const l = (max + min) / 2

      if (max !== min) {
        const d = max - min
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
        
        switch (max) {
          case r: h = (g - b) / d + (g < b ? 6 : 0); break
          case g: h = (b - r) / d + 2; break
          case b: h = (r - g) / d + 4; break
        }
        
        h /= 6
      }

      return `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
    }

    const hexToHsla = (hex: string, opacity: number): string => {
      const hsl = hexToHsl(hex)
      if (hsl === "无效的颜色值") return hsl
      const alpha = opacity / 100
      return hsl.replace("hsl", "hsla").replace(")", `, ${alpha.toFixed(2)})`)
    }

    const getHexWithOpacity = (hex: string, opacity: number): string => {
      return `${hex}${opacityToHex(opacity)}`.toUpperCase()
    }

    return {
      hex: color,
      hexAlpha: getHexWithOpacity(color, opacity),
      rgb: hexToRgb(color),
      rgba: hexToRgba(color, opacity),
      hsl: hexToHsl(color),
      hsla: hexToHsla(color, opacity),
      displayColor: hexToRgba(color, opacity)
    }
  }, [color, opacity])

  // 处理颜色输入变化
  const handleColorInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setInputValue(value);

    // 当输入长度至少为4时尝试验证颜色（#RGB 或更长）
    if (value.length >= 4) {
      const normalizedColor = normalizeColor(value);
      if (normalizedColor) {
        setColor(normalizedColor);
        setIsValidColor(true);
      } else {
        setIsValidColor(false);
      }
    }
  };

  // 处理输入框失焦时验证颜色
  const handleColorInputBlur = () => {
    const normalizedColor = normalizeColor(inputValue);
    if (normalizedColor) {
      setColor(normalizedColor);
      setInputValue(normalizedColor);
      setIsValidColor(true);
    } else {
      // 非法输入不静默变色，保留用户输入并提示无效
      setIsValidColor(false);
    }
  };

  // 处理颜色选择器变化（原生取色器始终合法）
  const handleColorPickerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newColor = e.target.value;
    setColor(newColor);
    setInputValue(newColor);
    setIsValidColor(true);
  };

  // 复制颜色代码到剪贴板
  const copyToClipboard = useCallback(async (text: string, format: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(format)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限")
    }
  }, [])

  // 当输入的颜色改变时重置复制状态
  useEffect(() => {
    setCopied(null)
  }, [color, opacity])

  return (
    <div className="mx-auto p-6 py-8 px-4">
      <h1 className="text-3xl font-bold mb-6 text-center">颜色转换工具</h1>
      
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mb-8">
        {/* 左侧颜色选择器 */}
        <Card className="p-6 flex flex-col gap-4">
          <h2 className="text-xl font-semibold mb-2">选择颜色</h2>
          
          <div className="flex gap-4 items-center">
            <div 
              className="w-20 h-20 rounded-md border border-border"
              style={{ overflow: 'hidden' }}
            >
              {/* 使用CSS实现棋盘格背景 */}
              <div 
                className="w-full h-full" 
                style={{ 
                  backgroundColor: colorFormats.displayColor,
                  backgroundImage: 'linear-gradient(45deg, #ccc 25%, transparent 25%, transparent 75%, #ccc 75%), linear-gradient(45deg, #ccc 25%, transparent 25%, transparent 75%, #ccc 75%)',
                  backgroundSize: '10px 10px',
                  backgroundPosition: '0 0, 5px 5px'
                }}
              />
            </div>
            
            <div className="flex-1">
              <Label htmlFor="color-picker" className="mb-2 block">
                选择或输入颜色
              </Label>
              <div className="flex gap-2">
                <Input 
                  type="color" 
                  id="color-picker"
                  value={color} 
                  onChange={handleColorPickerChange}
                  className="w-12 h-10 p-1 cursor-pointer"
                />
                <Input
                  type="text"
                  value={inputValue}
                  onChange={handleColorInputChange}
                  onBlur={handleColorInputBlur}
                  aria-invalid={!isValidColor}
                  className={`flex-1 ${!isValidColor ? "border-red-500 focus-visible:ring-red-500" : ""}`}
                  placeholder="#RRGGBB"
                />
              </div>
              {!isValidColor && (
                <p className="mt-1 text-xs text-red-500">无效颜色值，请输入如 #1e90ff 或 #abc 的十六进制颜色</p>
              )}
              
              <div className="mt-4">
                <Label htmlFor="opacity-slider" className="mb-2 block">
                  透明度: {opacity}%
                </Label>
                <div className="flex gap-2 items-center">
                  <Input
                    type="range"
                    id="opacity-slider"
                    min="0"
                    max="100"
                    value={opacity}
                    onChange={(e) => setOpacity(clampOpacity(parseInt(e.target.value, 10)))}
                    className="flex-1"
                  />
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    value={opacity}
                    onChange={(e) => setOpacity(clampOpacity(parseInt(e.target.value, 10)))}
                    className="w-16 text-center"
                  />
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* 右侧预览 */}
        <Card className="p-6">
          <h2 className="text-xl font-semibold mb-4">颜色预览</h2>
          
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-white p-4 rounded-md shadow">
              <div className="relative h-16 rounded-md overflow-hidden">
                {/* 使用CSS创建棋盘格背景而不是渲染大量DOM元素 */}
                <div 
                  className="absolute inset-0" 
                  style={{ 
                    backgroundImage: 'linear-gradient(45deg, #f0f0f0 25%, #ffffff 25%, #ffffff 75%, #f0f0f0 75%), linear-gradient(45deg, #f0f0f0 25%, #ffffff 25%, #ffffff 75%, #f0f0f0 75%)',
                    backgroundSize: '10px 10px',
                    backgroundPosition: '0 0, 5px 5px'
                  }}
                />
                <div 
                  className="w-full h-full relative z-10" 
                  style={{ backgroundColor: colorFormats.displayColor }}
                />
              </div>
              <p className="mt-2 text-sm text-center">亮色背景</p>
            </div>
            
            <div className="bg-gray-900 p-4 rounded-md shadow">
              <div className="relative h-16 rounded-md overflow-hidden">
                {/* 使用CSS创建棋盘格背景而不是渲染大量DOM元素 */}
                <div 
                  className="absolute inset-0" 
                  style={{ 
                    backgroundImage: 'linear-gradient(45deg, #404040 25%, #303030 25%, #303030 75%, #404040 75%), linear-gradient(45deg, #404040 25%, #303030 25%, #303030 75%, #404040 75%)',
                    backgroundSize: '10px 10px',
                    backgroundPosition: '0 0, 5px 5px'
                  }}
                />
                <div 
                  className="w-full h-full relative z-10" 
                  style={{ backgroundColor: colorFormats.displayColor }}
                />
              </div>
              <p className="mt-2 text-sm text-center text-white">暗色背景</p>
            </div>
          </div>
        </Card>
      </div>

      {/* 颜色代码展示 */}
      <Card className="p-6">
        <h2 className="text-xl font-semibold mb-4">颜色代码格式</h2>
        
        <div className="space-y-4">
          {/* HEX */}
          <ColorDisplay 
            format="hex"
            value={colorFormats.hex}
            formatLabel="HEX"
            onCopy={copyToClipboard}
            isCopied={copied === "hex"}
          />
          
          {/* HEX + Alpha */}
          <ColorDisplay 
            format="hex-alpha"
            value={colorFormats.hexAlpha}
            formatLabel="HEX + Alpha"
            onCopy={copyToClipboard}
            isCopied={copied === "hex-alpha"}
          />
          
          <Separator />
          
          {/* RGB */}
          <ColorDisplay 
            format="rgb"
            value={colorFormats.rgb}
            formatLabel="RGB"
            onCopy={copyToClipboard}
            isCopied={copied === "rgb"}
          />
          
          {/* RGBA */}
          <ColorDisplay 
            format="rgba"
            value={colorFormats.rgba}
            formatLabel="RGBA"
            onCopy={copyToClipboard}
            isCopied={copied === "rgba"}
          />
          
          <Separator />
          
          {/* HSL */}
          <ColorDisplay 
            format="hsl"
            value={colorFormats.hsl}
            formatLabel="HSL"
            onCopy={copyToClipboard}
            isCopied={copied === "hsl"}
          />
          
          {/* HSLA */}
          <ColorDisplay 
            format="hsla"
            value={colorFormats.hsla}
            formatLabel="HSLA"
            onCopy={copyToClipboard}
            isCopied={copied === "hsla"}
          />
        </div>
      </Card>
    </div>
  )
}