"use client";

import { useState, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function QRGenerator() {
  const [text, setText] = useState<string>("");
  const [bgColor, setBgColor] = useState<string>("#FFFFFF");
  const [fgColor, setFgColor] = useState<string>("#000000");
  const [size, setSize] = useState<number>(200);
  const [isCopied, setIsCopied] = useState(false);
  const qrRef = useRef<HTMLDivElement>(null);
  
  const handleTextChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setText(event.target.value);
  };
  
  const handleSizeChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const newSize = parseInt(event.target.value);
    setSize(newSize);
  };
  
  const handleCopyText = async () => {
    if (!text) return;
    
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch (err) {
      console.error("复制失败:", err);
    }
  };
  
  const downloadQRCode = () => {
    if (!qrRef.current || !text) return;
    
    // 创建一个新的Canvas元素
    const canvas = document.createElement("canvas");
    const svgElement = qrRef.current.querySelector("svg");
    
    if (!svgElement) return;
    
    const svgData = new XMLSerializer().serializeToString(svgElement);
    const img = new Image();
    
    img.onload = () => {
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      
      if (!ctx) return;
      
      // 先绘制背景色
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      
      // 绘制SVG内容
      ctx.drawImage(img, 0, 0);
      
      // 创建下载链接
      const a = document.createElement("a");
      a.download = "qrcode.png";
      a.href = canvas.toDataURL("image/png");
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };
    
    img.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svgData)));
  };
  
  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>二维码生成</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="qr-text">输入文本</Label>
          <Input
            id="qr-text"
            placeholder="请输入要转换为二维码的文本"
            value={text}
            onChange={handleTextChange}
          />
        </div>
        
        <div className="flex flex-wrap gap-4">
          <div className="space-y-2">
            <Label htmlFor="bg-color">背景颜色</Label>
            <div className="flex items-center gap-2">
              <Input
                id="bg-color"
                type="color"
                value={bgColor}
                onChange={(e) => setBgColor(e.target.value)}
                className="w-16 h-8 cursor-pointer"
              />
              <span>{bgColor}</span>
            </div>
          </div>
          
          <div className="space-y-2">
            <Label htmlFor="fg-color">前景颜色</Label>
            <div className="flex items-center gap-2">
              <Input
                id="fg-color"
                type="color"
                value={fgColor}
                onChange={(e) => setFgColor(e.target.value)}
                className="w-16 h-8 cursor-pointer"
              />
              <span>{fgColor}</span>
            </div>
          </div>
          
          <div className="space-y-2">
            <Label htmlFor="qr-size">二维码大小</Label>
            <div className="flex items-center gap-2">
              <Input
                id="qr-size"
                type="range"
                min="100"
                max="400"
                step="10"
                value={size}
                onChange={handleSizeChange}
                className="w-48 cursor-pointer"
              />
              <span>{size}px</span>
            </div>
          </div>
        </div>
        
        <div className="flex justify-center py-4" ref={qrRef}>
          {text ? (
            <QRCodeSVG
              value={text}
              size={size}
              bgColor={bgColor}
              fgColor={fgColor}
              level="H"
              includeMargin={true}
            />
          ) : (
            <div className="w-[200px] h-[200px] border-2 border-dashed flex items-center justify-center text-muted-foreground rounded-md">
              请输入文本生成二维码
            </div>
          )}
        </div>
      </CardContent>
      <CardFooter className="justify-between">
        <div className="flex space-x-2">
          <Button
            variant="outline"
            className="cursor-pointer"
            disabled={!text}
            onClick={handleCopyText}
          >
            {isCopied ? "已复制!" : "复制文本"}
          </Button>
          <Button
            className="cursor-pointer"
            disabled={!text}
            onClick={downloadQRCode}
          >
            下载二维码
          </Button>
        </div>
        
        {isCopied && (
          <div className="text-green-500 text-sm animate-fade-in">
            复制成功！
          </div>
        )}
      </CardFooter>
    </Card>
  );
} 