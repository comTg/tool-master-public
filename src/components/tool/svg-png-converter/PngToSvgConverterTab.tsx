'use client';

import React, { ChangeEvent, useRef, DragEvent, useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { BinaryImageConverter, ColorImageConverter, initSync } from 'vtracer';
import { Slider } from '@/components/ui/slider';

interface ImageVectorizerProps {
  downloadFile: (dataUrl: string, extension: string) => void;
}

const wasmPath = '/wasm/vtracer_webapp_bg.wasm';

const ImageVectorizer: React.FC<ImageVectorizerProps> = ({
  downloadFile,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [imagePreviewSrc, setImagePreviewSrc] = useState<string>('');
  const [svgOutput, setSvgOutput] = useState<string>('');
  const [progress, setProgress] = useState<number>(0);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [convertedSvg, setConvertedSvg] = useState<string>('');

  // 配置选项状态
  const [colorMode, setColorMode] = useState<'binary' | 'color'>('color');
  const [outputType, setOutputType] = useState<'cutout' | 'stacked'>('stacked');
  const [filterSpeckle, setFilterSpeckle] = useState<number>(4);
  const [colorPrecision, setColorPrecision] = useState<number>(6);
  const [gradientStep, setGradientStep] = useState<number>(16);
  const [curveFitting, setCurveFitting] = useState<'none' | 'polygon' | 'spline'>('spline');
  const [cornerThreshold, setCornerThreshold] = useState<number>(60);
  const [segmentLength, setSegmentLength] = useState<number>(4);
  const [spliceThreshold, setSpliceThreshold] = useState<number>(45);
  const [pathPrecision, setPathPrecision] = useState<number>(8);

  // 在组件顶部添加状态变量
  const [isWasmInitialized, setIsWasmInitialized] = useState<boolean>(false);
  const [wasmError, setWasmError] = useState<string | null>(null);


  // 在其他useEffect之前添加初始化代码
  useEffect(() => {
    const initWasm = async () => {
      try {
        // 尝试初始化WebAssembly模块
        const response = await fetch(wasmPath);
        const wasmBuffer = await response.arrayBuffer();
        const wasmModule = new WebAssembly.Module(wasmBuffer);
        initSync(wasmModule);
        setIsWasmInitialized(true);
        console.log('WebAssembly模块初始化成功');
      } catch (error) {
        console.error('WebAssembly模块初始化失败:', error);
        setWasmError(`初始化失败: ${error instanceof Error ? error.message : String(error)}`);
      }
    };

    initWasm();
  }, []);

  // 页面加载时监听粘贴事件
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (e.clipboardData) {
        const items = e.clipboardData.items;
        if (!items) return;

        for (let i = 0; i < items.length; i++) {
          if (items[i].type.indexOf("image") !== -1) {
            const blob = items[i].getAsFile();
            if (blob) {
              const URLObj = window.URL || window.webkitURL;
              const source = URLObj.createObjectURL(blob);
              setSourceAndProcess(source);
            }
          }
        }
        e.preventDefault();
      }
    };

    document.addEventListener('paste', handlePaste);
    return () => {
      document.removeEventListener('paste', handlePaste);
    };
  }, []);

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      const file = event.dataTransfer.files[0];
      const reader = new FileReader();
      
      reader.onload = (e) => {
        if (e.target?.result) {
          setSourceAndProcess(e.target.result as string);
        }
      };
      
      reader.readAsDataURL(file);
      event.dataTransfer.clearData();
    }
  };

  // 设置图片源并准备处理
  const setSourceAndProcess = (source: string) => {
    setImagePreviewSrc(source);
    setProgress(0);
    setSvgOutput('');
    
    const img = new Image();
    img.onload = () => {
      if (canvasRef.current && svgRef.current) {
        const width = img.naturalWidth, height = img.naturalHeight; // 获取图片的原始宽高
        // 设置SVG的viewBox以匹配图片尺寸
        svgRef.current.setAttribute('viewBox', `0 0 ${width} ${height}`);
        canvasRef.current.style.opacity = '';
        
        // 设置画布尺寸
        const canvas = canvasRef.current;
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        // 根据图片的宽高比调整画布容器的样式，以保持宽高比并居中显示
        if (height > width) { // 如果图片高度大于宽度 (竖图)
          canvas.style.width = '50%';
          // canvas.style.marginBottom = (height / width * 50) + '%';
        } else { // 如果图片宽度大于或等于高度 (横图或方图)
          canvas.style.width = '';
          // canvas.style.marginBottom = (height / width * 100) + '%';
        }
        
        // 在画布上绘制图片
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        }
        convertToSvg()
      }
    };
    if (canvasRef.current) {
      canvasRef.current.style.display = 'block';
    }
    img.src = source;
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      const reader = new FileReader();
      
      reader.onload = (event) => {
        if (event.target?.result) {
          setSourceAndProcess(event.target.result as string);
        }
      };
      
      reader.readAsDataURL(file);
    }
  };

  const handleReset = () => {
    setImagePreviewSrc('');
    setConvertedSvg('');
    setProgress(0);
    setIsProcessing(false);
    if (svgRef.current) {
      while (svgRef.current.firstChild) {
        svgRef.current.removeChild(svgRef.current.firstChild);
      }
    }
  }

  const convertToSvg = () => {
    if (!isWasmInitialized) {
      alert('WebAssembly模块尚未初始化，请稍后再试');
      return;
    }
    
    if (!imagePreviewSrc || !canvasRef.current || !svgRef.current) return;
    
    setIsProcessing(true);
    setProgress(0);
    
    try {
      // 准备转换参数
      const converterParams = JSON.stringify({
        'canvas_id': canvasRef.current.id,
        'svg_id': svgRef.current.id,
        'mode': curveFitting,
        'clustering_mode': colorMode,
        'hierarchical': outputType,
        'corner_threshold': (cornerThreshold / 180) * Math.PI, // 转换为弧度
        'length_threshold': segmentLength,
        'max_iterations': 10,
        'splice_threshold': (spliceThreshold / 180) * Math.PI, // 转换为弧度
        'filter_speckle': filterSpeckle * filterSpeckle, // vtracer内部使用面积
        'color_precision': 8 - colorPrecision, // vtracer内部数值与UI相反
        'layer_difference': gradientStep,
        'path_precision': pathPrecision,
      });
      
      console.log('color image converter->:', ColorImageConverter);
      // 根据聚类模式选择并创建转换器
      const converter = colorMode === 'color' 
        ? ColorImageConverter.new_with_string(converterParams)  // 使用静态工厂方法
        : BinaryImageConverter.new_with_string(converterParams); // 使用静态工厂方法

      console.log('converter->:', converter);
      
      converter.init();
      
      // 执行转换过程
      const runConversion = () => {
        let done = false;
        const startTime = performance.now();
        
        // 执行一批处理步骤，但不超过25ms以避免UI阻塞
        while (!(done = converter.tick()) && performance.now() - startTime < 25) {}
        
        // 更新进度
        const currentProgress = converter.progress();
        setProgress(currentProgress);
        if (canvasRef.current) {
          if (currentProgress >= 50) {
            canvasRef.current.style.display = 'none';
          } else {
            canvasRef.current.style.opacity = (50 - currentProgress) / 25 + '';
          }
        }
        if (svgRef.current && svgRef.current.style.display === 'none') {
          svgRef.current.style.display = 'block';
        }
        
        if (!done) {
          // 如果还没完成，安排下一次执行
          setTimeout(runConversion, 1);
        } else {
          // 完成后操作
          setIsProcessing(false);
          setProgress(100);
          
          // 导出SVG
          const serializer = new XMLSerializer();
          const svgString = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Generator: visioncortex VTracer -->\n${svgRef.current ? serializer.serializeToString(svgRef.current) : ''}`;
          setConvertedSvg(svgString);
          
          // 释放转换器资源
          converter.free();
        }
      };
      
      // 开始转换过程
      runConversion();
    } catch (error) {
      console.error('Error converting image to SVG:', error);
      setIsProcessing(false);
    }
  };

  const handleLabelClick = () => {
    fileInputRef.current?.click();
  };

  // 导出处理后的SVG
  const exportSvg = () => {
    if (convertedSvg) {
      const blob = new Blob([convertedSvg], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      downloadFile(url, 'svg');
    }
  };

  return (
    <div className="flex flex-col md:flex-row gap-6">
      {/* 左侧上传区和预览 */}
      <div className="flex-1">
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={cn(
            "flex flex-col items-center justify-center p-6 border-2 border-dashed rounded-md transition-colors min-h-[450px] relative",
            isDragging ? "border-primary bg-primary/10" : "border-yellow-400 hover:border-primary/70",
            imagePreviewSrc ? "bg-gray-100" : "bg-[#001947]" // 深蓝色背景
          )}
        >
            <div className={cn(
              imagePreviewSrc ? 'flex flex-col items-center justify-center' : 'hidden'
            )}>
              {isProcessing && (
                <div className="absolute top-4 left-4 right-4">
                  <div className="w-full bg-gray-200 rounded-full h-2.5">
                    <div 
                      className="bg-blue-600 h-2.5 rounded-full transition-all" 
                      style={{ width: `${progress}%` }}
                    ></div>
                  </div>
                </div>
              )}
              {/* <img 
                src={imagePreviewSrc} 
                alt="Preview" 
                className="max-w-full max-h-full object-contain"
                style={{ display: isProcessing || convertedSvg ? 'none' : 'block' }}
              /> */}
              <canvas 
                ref={canvasRef} 
                id="image-canvas" 
                className="max-w-full max-h-full object-contain"
              />
              <svg 
                ref={svgRef} 
                id="output-svg" 
                className="w-full h-auto"
                style={{ display: convertedSvg ? 'block' : 'none' }}
              />
            </div>
            {
              !imagePreviewSrc && (
                <div className="text-center">
                  <p className="text-yellow-400 text-lg mb-2">拖拽图像到这里, Cmd-V粘贴 或</p>
                  <button
                    onClick={handleLabelClick}
                    className="text-blue-400 hover:text-blue-300 underline"
                  >
                    选择文件
                  </button>
                  <Input
                    id="image-upload"
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="hidden"
                    ref={fileInputRef}
                  />
                </div>
              )
            }

        </div>

        {/* 示例图片 */}
        {/* <div className="mt-4">
          <div className="flex overflow-x-auto gap-4 py-4 px-2">
            {sampleImages.map((src, index) => (
              <img
                key={index}
                src={src}
                alt={`示例 ${index + 1}`}
                className="h-16 w-auto object-cover rounded cursor-pointer hover:opacity-80"
                onClick={() => setSourceAndProcess(src)}
              />
            ))}
          </div>
          <div className="text-right text-xs text-gray-500">
            图片版权
          </div>
        </div> */}
      </div>

      {/* 右侧配置面板 */}
      <div className="w-full md:w-80 space-y-6 p-4">
        <div className="grid grid-cols-2 gap-4">
          {
            imagePreviewSrc && (
              <Button 
                variant="outline"
                className="cursor-pointer"
                onClick={handleReset}
              >
                重新上传
              </Button>
            )
          }
          {/* 转换按钮 */}
          {imagePreviewSrc && !isProcessing && !convertedSvg && (
            <Button 
              onClick={convertToSvg} 
              className="bg-blue-700 hover:bg-blue-800 cursor-pointer"
              disabled={!isWasmInitialized}
            >
              {isWasmInitialized ? '矢量化' : 'WebAssembly初始化中...'}
            </Button>
          )}

          {/* SVG 导出 */}
          {convertedSvg && (
            <Button 
              onClick={exportSvg} 
              variant="outline" 
              className="cursor-pointer"
            >
              下载 SVG
            </Button>
          )}
        </div>
        <h2 className="text-xl font-medium mb-4">聚类</h2>
        
        {/* 聚类模式 */}
        <div className="flex gap-2">
          <button
            className={cn(
              "flex-1 py-2 rounded-md border",
              colorMode === 'binary' ? "bg-gray-200" : "bg-white"
            )}
            onClick={() => setColorMode('binary')}
          >
            B/W
          </button>
          <button
            className={cn(
              "flex-1 py-2 rounded-md border",
              colorMode === 'color' ? "bg-blue-800 text-white" : "bg-white"
            )}
            onClick={() => setColorMode('color')}
          >
            COLOR
          </button>
        </div>

        {/* 输出类型 */}
        <div className="flex gap-2">
          <button
            className={cn(
              "flex-1 py-2 rounded-md border",
              outputType === 'cutout' ? "bg-gray-200" : "bg-white"
            )}
            onClick={() => setOutputType('cutout')}
          >
            CUTOUT
          </button>
          <button
            className={cn(
              "flex-1 py-2 rounded-md border",
              outputType === 'stacked' ? "bg-blue-800 text-white" : "bg-white"
            )}
            onClick={() => setOutputType('stacked')}
          >
            STACKED
          </button>
        </div>

        {/* Filter Speckle */}
        <div className="space-y-2">
          <div className="flex justify-between items-center">
            <Label htmlFor="filter-speckle">Filter Speckle <span className="text-xs text-gray-500">(Cleaner)</span></Label>
            <span className="font-medium">{filterSpeckle}</span>
          </div>
          <Slider
            id="filter-speckle"
            min={1}
            max={10}
            step={1}
            value={[filterSpeckle]}
            onValueChange={(value) => setFilterSpeckle(value[0])}
          />
        </div>

        {/* Color Precision */}
        <div className="space-y-2">
          <div className="flex justify-between items-center">
            <Label htmlFor="color-precision">Color Precision <span className="text-xs text-gray-500">(More accurate)</span></Label>
            <span className="font-medium">{colorPrecision}</span>
          </div>
          <Slider
            id="color-precision"
            min={1}
            max={12}
            step={1}
            value={[colorPrecision]}
            onValueChange={(value) => setColorPrecision(value[0])}
          />
        </div>

        {/* Gradient Step */}
        <div className="space-y-2">
          <div className="flex justify-between items-center">
            <Label htmlFor="gradient-step">Gradient Step <span className="text-xs text-gray-500">(Less layers)</span></Label>
            <span className="font-medium">{gradientStep}</span>
          </div>
          <Slider
            id="gradient-step"
            min={1}
            max={30}
            step={1}
            value={[gradientStep]}
            onValueChange={(value) => setGradientStep(value[0])}
          />
        </div>

        <h2 className="text-xl font-medium mt-8 mb-4">曲线拟合</h2>
        
        {/* 曲线拟合 */}
        <div className="flex gap-2">
          <button
            className={cn(
              "flex-1 py-2 rounded-md border",
              curveFitting === 'none' ? "bg-gray-200" : "bg-white"
            )}
            onClick={() => setCurveFitting('none')}
          >
            PIXEL
          </button>
          <button
            className={cn(
              "flex-1 py-2 rounded-md border",
              curveFitting === 'polygon' ? "bg-gray-200" : "bg-white"
            )}
            onClick={() => setCurveFitting('polygon')}
          >
            POLYGON
          </button>
          <button
            className={cn(
              "flex-1 py-2 rounded-md border",
              curveFitting === 'spline' ? "bg-blue-800 text-white" : "bg-white"
            )}
            onClick={() => setCurveFitting('spline')}
          >
            SPLINE
          </button>
        </div>

        {/* Corner Threshold */}
        <div className="space-y-2">
          <div className="flex justify-between items-center">
            <Label htmlFor="corner-threshold">Corner Threshold <span className="text-xs text-gray-500">(Smoother)</span></Label>
            <span className="font-medium">{cornerThreshold}</span>
          </div>
          <Slider
            id="corner-threshold"
            min={10}
            max={180}
            step={1}
            value={[cornerThreshold]}
            onValueChange={(value) => setCornerThreshold(value[0])}
          />
        </div>

        {/* Segment Length */}
        <div className="space-y-2">
          <div className="flex justify-between items-center">
            <Label htmlFor="segment-length">Segment Length <span className="text-xs text-gray-500">(More coarse)</span></Label>
            <span className="font-medium">{segmentLength}</span>
          </div>
          <Slider
            id="segment-length"
            min={1}
            max={10}
            step={1}
            value={[segmentLength]}
            onValueChange={(value) => setSegmentLength(value[0])}
          />
        </div>

        {/* Splice Threshold */}
        <div className="space-y-2">
          <div className="flex justify-between items-center">
            <Label htmlFor="splice-threshold">Splice Threshold <span className="text-xs text-gray-500">(Less accurate)</span></Label>
            <span className="font-medium">{spliceThreshold}</span>
          </div>
          <Slider
            id="splice-threshold"
            min={10}
            max={100}
            step={1}
            value={[spliceThreshold]}
            onValueChange={(value) => setSpliceThreshold(value[0])}
          />
        </div>

        {/* 路径精度 */}
        <div className="space-y-2">
          <div className="flex justify-between items-center">
            <Label htmlFor="path-precision">Path Precision</Label>
            <span className="font-medium">{pathPrecision}</span>
          </div>
          <Slider
            id="path-precision"
            min={1}
            max={10}
            step={1}
            value={[pathPrecision]}
            onValueChange={(value) => setPathPrecision(value[0])}
          />
        </div>

        {/* 初始化状态提示 */}
        {!isWasmInitialized && wasmError && (
          <div className="absolute top-0 left-0 right-0 bg-yellow-100 p-2 text-center text-yellow-800 z-10">
            {`初始化WebAssembly失败: ${wasmError}`}
          </div>
        )}
      </div>
    </div>
  );
};

export default ImageVectorizer;