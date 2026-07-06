'use client';

import React, { ChangeEvent, useRef, DragEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Download, Upload } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

interface SvgToPngConverterTabProps {
  svgInputValue: string;
  svgPreviewSrc: string;
  handleSvgFileChange: (event: ChangeEvent<HTMLInputElement> | DragEvent<HTMLDivElement>) => void;
  handleSvgTextChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  svgPreviewRef: React.RefObject<HTMLImageElement | null>;
  convertSvgToPng: (resolutions: number[]) => void;
  pngOutputs: Array<{ size: number; dataUrl: string }>;
  downloadFile: (dataUrl: string, extension: string, fileName?: string) => void;
}

const SvgToPngConverterTab: React.FC<SvgToPngConverterTabProps> = ({
  svgInputValue,
  svgPreviewSrc,
  handleSvgFileChange,
  handleSvgTextChange,
  svgPreviewRef,
  convertSvgToPng,
  pngOutputs,
  downloadFile,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = React.useState(false);

  // 预设的分辨率选项
  const resolutionOptions = [
    { size: 16, label: '16×16' },
    { size: 32, label: '32×32' },
    { size: 48, label: '48×48' },
    { size: 64, label: '64×64' },
    { size: 128, label: '128×128' },
    { size: 256, label: '256×256' },
    { size: 512, label: '512×512' },
  ];

  const [selectedResolutions, setSelectedResolutions] = React.useState<number[]>([64, 128, 256]);

  const handleResolutionChange = (size: number, checked: boolean) => {
    if (checked) {
      setSelectedResolutions(prev => [...prev, size].sort((a, b) => a - b));
    } else {
      setSelectedResolutions(prev => prev.filter(s => s !== size));
    }
  };

  const handleConvert = () => {
    if (selectedResolutions.length === 0) {
      toast.error('请至少选择一种分辨率');
      return;
    }
    convertSvgToPng(selectedResolutions);
  };


  const handleLabelClick = () => {
    fileInputRef.current?.click();
  };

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
      handleSvgFileChange(event as unknown as DragEvent<HTMLDivElement>);
      event.dataTransfer.clearData();
    }
  };

  return (
    <div className="space-y-6 p-4 border rounded-md">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <Label htmlFor="svg-text-input" className="text-sm font-medium mb-1 block">
            Paste SVG Code
          </Label>
          <Textarea
            id="svg-text-input"
            placeholder="<svg>...</svg>"
            value={svgInputValue}
            onChange={handleSvgTextChange}
            className="mt-1 h-40 resize-none"
          />
        </div>
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={cn(
            "flex flex-col items-center justify-center p-6 border-2 border-dashed rounded-md transition-colors h-40 mt-6",
            isDragging ? "border-primary bg-primary/10" : "hover:border-primary/70"
          )}
        >
          <Upload size={32} className={cn("mb-2", isDragging ? "text-primary" : "text-gray-400")} />
          <Label
            htmlFor="svg-upload-dnd"
            className={cn("text-sm font-medium cursor-pointer", isDragging ? "text-primary" : "text-primary/80 hover:text-primary")}
            onClick={handleLabelClick}
          >
            Upload SVG File
          </Label>
          <p className={cn("text-xs mt-1", isDragging ? "text-primary/90" : "text-gray-500")}>
            or drag and drop
          </p>
          <Input
            id="svg-upload-dnd"
            type="file"
            accept=".svg"
            onChange={handleSvgFileChange}
            className="hidden"
            ref={fileInputRef}
          />
        </div>
      </div>
      {svgPreviewSrc && (
        <div className='my-2'>
          <p className='text-sm font-medium'>SVG Preview:</p>
          <img ref={svgPreviewRef} src={svgPreviewSrc} alt="SVG Preview" className="max-w-full h-auto border rounded" style={{maxWidth: '300px', maxHeight: '300px'}}/>
        </div>
      )}
      
      {/* 分辨率选择 */}
      <div className="space-y-4">
        <Label className="text-sm font-medium">选择输出分辨率:</Label>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {resolutionOptions.map((option) => (
            <div key={option.size} className="flex items-center space-x-2">
              <Checkbox
                id={`resolution-${option.size}`}
                checked={selectedResolutions.includes(option.size)}
                onCheckedChange={(checked) => handleResolutionChange(option.size, checked as boolean)}
              />
              <Label
                htmlFor={`resolution-${option.size}`}
                className="text-sm cursor-pointer"
              >
                {option.label}
              </Label>
            </div>
          ))}
        </div>
      </div>
      
      <Button onClick={handleConvert} disabled={!svgPreviewSrc} className="w-full">
        Convert SVG to PNG
      </Button>
      
      {pngOutputs && pngOutputs.length > 0 && (
        <div className="mt-4 space-y-4">
          <p className='text-sm font-medium'>PNG Output ({pngOutputs.length} files):</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pngOutputs.map((output, index) => (
              <div key={index} className="text-center border rounded p-4">
                <p className="text-xs text-gray-600 mb-2">{output.size}×{output.size}</p>
                <img 
                  src={output.dataUrl} 
                  alt={`PNG Output ${output.size}x${output.size}`} 
                  className="max-w-full h-auto border rounded mx-auto mb-2" 
                  style={{maxWidth: '150px', maxHeight: '150px'}}
                />
                <Button 
                  onClick={() => downloadFile(output.dataUrl, 'png', `converted-${output.size}x${output.size}`)} 
                  className="w-full" 
                  size="sm"
                >
                  <Download size={16} className="mr-2" /> Download {output.size}×{output.size}
                </Button>
              </div>
            ))}
          </div>
          
          {/* 批量下载按钮 */}
          <div className="text-center">
            <Button 
              onClick={() => {
                pngOutputs.forEach(output => {
                  setTimeout(() => {
                    downloadFile(output.dataUrl, 'png', `converted-${output.size}x${output.size}`);
                  }, 100);
                });
              }} 
              variant="outline" 
              className="w-full"
            >
              <Download size={18} className="mr-2" /> Download All
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default SvgToPngConverterTab;