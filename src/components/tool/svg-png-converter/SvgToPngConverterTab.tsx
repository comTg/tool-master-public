'use client';

import React, { ChangeEvent, useRef, DragEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Download, Upload } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
// import { BinaryImageConverter, ColorImageConverter } from '../../../../vtrace/pkg/vtracer_webapp';
import { BinaryImageConverter, ColorImageConverter } from 'vtracer';

interface SvgToPngConverterTabProps {
  svgInputValue: string;
  svgPreviewSrc: string;
  handleSvgFileChange: (event: ChangeEvent<HTMLInputElement> | DragEvent<HTMLDivElement>) => void;
  handleSvgTextChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  svgPreviewRef: React.RefObject<HTMLImageElement | null>;
  convertSvgToPng: () => void;
  pngOutput: string;
  downloadFile: (dataUrl: string, extension: string) => void;
}

const SvgToPngConverterTab: React.FC<SvgToPngConverterTabProps> = ({
  svgInputValue,
  svgPreviewSrc,
  handleSvgFileChange,
  handleSvgTextChange,
  svgPreviewRef,
  convertSvgToPng,
  pngOutput,
  downloadFile,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = React.useState(false);

  console.log('xxxxxxxxxx->:', BinaryImageConverter);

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
      <Button onClick={convertSvgToPng} disabled={!svgPreviewSrc} className="w-full">
        Convert SVG to PNG
      </Button>
      {pngOutput && (
        <div className="mt-4 text-center">
          <p className='text-sm font-medium'>PNG Output Preview:</p>
          <img src={pngOutput} alt="PNG Output" className="max-w-full h-auto border rounded mx-auto" style={{maxWidth: '300px', maxHeight: '300px'}}/>
          <Button onClick={() => downloadFile(pngOutput, 'png')} className="mt-2">
            <Download size={18} className="mr-2" /> Download PNG
          </Button>
        </div>
      )}
    </div>
  );
};

export default SvgToPngConverterTab;