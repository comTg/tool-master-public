"use client";

import { useState, useRef } from "react";
import jsQR from "jsqr";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function QRScanner() {
  const [result, setResult] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [imageUrl, setImageUrl] = useState<string>("");
  const [isCopied, setIsCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pasteZoneRef = useRef<HTMLDivElement>(null);
  
  const processImage = async (imageFile: File) => {
    setIsProcessing(true);
    setError("");
    
    try {
      // 创建图片URL用于预览
      const fileUrl = URL.createObjectURL(imageFile);
      setImageUrl(fileUrl);
      
      const image = new Image();
      image.src = fileUrl;
      
      image.onload = () => {
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");
        
        if (!context) {
          setError("浏览器不支持canvas");
          setIsProcessing(false);
          return;
        }
        
        // 设置canvas大小与图片相同
        canvas.width = image.width;
        canvas.height = image.height;
        
        // 将图片绘制到canvas上
        context.drawImage(image, 0, 0);
        
        // 获取图片数据
        const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
        
        // 使用jsQR库进行解码
        const code = jsQR(imageData.data, imageData.width, imageData.height);
        
        if (code) {
          setResult(code.data);
        } else {
          setError("未能识别二维码，请尝试其他图片");
        }
        
        setIsProcessing(false);
      };
      
      image.onerror = () => {
        setError("图片加载失败");
        setIsProcessing(false);
        URL.revokeObjectURL(fileUrl);
        setImageUrl("");
      };
    } catch {
      setError("处理图片时出错");
      setIsProcessing(false);
      setImageUrl("");
    }
  };
  
  const resetScanner = () => {
    if (imageUrl) {
      URL.revokeObjectURL(imageUrl);
    }
    setImageUrl("");
    setResult("");
    setError("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };
  
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(result);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch (err) {
      console.error("复制失败:", err);
    }
  };
  
  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      processImage(files[0]);
    }
  };
  
  const handlePasteCapture = (event: React.ClipboardEvent) => {
    const items = event.clipboardData.items;
    
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        const blob = items[i].getAsFile();
        if (blob) {
          processImage(blob);
          break;
        }
      }
    }
  };
  
  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      processImage(event.dataTransfer.files[0]);
    }
  };
  
  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault();
  };
  
  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>二维码识别</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!imageUrl ? (
          <div 
            ref={pasteZoneRef}
            className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-all ${isProcessing ? 'bg-muted' : ''}`}
            onClick={() => fileInputRef.current?.click()}
            onPaste={handlePasteCapture}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
          >
            <div className="mb-2">
              {isProcessing ? (
                <p>正在处理图片...</p>
              ) : (
                <>
                  <p>点击上传图片或将图片拖放到此处</p>
                  <p className="text-sm text-muted-foreground">也可以直接粘贴图片</p>
                </>
              )}
            </div>
            <Input 
              ref={fileInputRef}
              type="file" 
              accept="image/*" 
              onChange={handleFileChange}
              className="hidden"
              disabled={isProcessing}
            />
            <Button 
              variant="outline" 
              className="cursor-pointer"
              disabled={isProcessing}
            >
              {isProcessing ? "处理中..." : "选择图片"}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="relative">
              <div className="flex justify-center mb-2">
                <img 
                  src={imageUrl} 
                  alt="上传的图片" 
                  className="max-w-full max-h-[300px] object-contain rounded-md"
                />
              </div>
              <div className="flex justify-center mt-2 space-x-2">
                <Button 
                  variant="outline" 
                  className="cursor-pointer"
                  onClick={resetScanner}
                >
                  重新上传
                </Button>
              </div>
            </div>
            
            {isProcessing && (
              <div className="text-center py-2">
                <p>正在识别二维码...</p>
              </div>
            )}
          </div>
        )}
        
        {error && (
          <div className="text-red-500">{error}</div>
        )}
        
        {result && (
          <div className="mt-4">
            <Label>识别结果：</Label>
            <div className="p-3 bg-muted rounded-md break-all mt-1">{result}</div>
          </div>
        )}
      </CardContent>
      {result && (
        <CardFooter className="justify-between">
          <Button 
            className="cursor-pointer"
            onClick={handleCopy}
          >
            {isCopied ? "已复制！" : "复制结果"}
          </Button>
          
          {isCopied && (
            <div className="text-green-500 text-sm animate-fade-in">
              复制成功！
            </div>
          )}
        </CardFooter>
      )}
    </Card>
  );
} 