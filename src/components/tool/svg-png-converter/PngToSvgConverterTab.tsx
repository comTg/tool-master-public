'use client';

import React, { ChangeEvent, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Download, Upload } from 'lucide-react';

interface PngToSvgConverterTabProps {
  pngInput: string;
  handlePngFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  pngPreviewRef: React.RefObject<HTMLImageElement | null>;
  convertPngToSvg: () => void;
  svgOutput: string;
  downloadFile: (dataUrl: string, extension: string) => void;
}

const PngToSvgConverterTab: React.FC<PngToSvgConverterTabProps> = ({
  pngInput,
  handlePngFileChange,
  pngPreviewRef,
  convertPngToSvg,
  svgOutput,
  downloadFile,
}) => {
  return (
    <div className="space-y-4 p-4 border rounded-md">
      <div>
        <Label htmlFor="png-upload" className="flex items-center space-x-2 cursor-pointer">
          <Upload size={18} />
          <span>Upload PNG File</span>
        </Label>
        <Input id="png-upload" type="file" accept=".png" onChange={handlePngFileChange} className="mt-1" />
      </div>
      {pngInput && (
        <div className='my-2'>
          <p className='text-sm font-medium'>PNG Preview:</p>
          <img ref={pngPreviewRef} src={pngInput} alt="PNG Preview" className="max-w-full h-auto border rounded" style={{maxWidth: '300px', maxHeight: '300px'}}/>
        </div>
      )}
      <Button onClick={convertPngToSvg} disabled={!pngInput} className="w-full">
        Convert PNG to SVG
      </Button>
      {svgOutput && (
        <div className="mt-4 text-center">
          <p className='text-sm font-medium'>SVG Output Preview (embedded PNG):</p>
          <img src={svgOutput} alt="SVG Output" className="max-w-full h-auto border rounded mx-auto" style={{maxWidth: '300px', maxHeight: '300px'}}/>
          <Button onClick={() => downloadFile(svgOutput, 'svg')} className="mt-2">
            <Download size={18} className="mr-2" /> Download SVG
          </Button>
        </div>
      )}
    </div>
  );
};

export default PngToSvgConverterTab;