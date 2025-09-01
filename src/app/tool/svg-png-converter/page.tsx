'use client';

import React, { useState, ChangeEvent, useRef, DragEvent } from 'react';
import SvgToPngConverterTab from '@/components/tool/svg-png-converter/SvgToPngConverterTab';
import PngToSvgConverterTab from '@/components/tool/svg-png-converter/PngToSvgConverterTab';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Download, Upload } from 'lucide-react';

const SvgPngConverterPage = () => {
  const [svgInput, setSvgInput] = useState<string>('');
  const [rawSvgText, setRawSvgText] = useState<string>('');
  const [pngInput, setPngInput] = useState<string>('');
  const [pngOutputs, setPngOutputs] = useState<Array<{ size: number; dataUrl: string }>>([]);
  const [svgOutput, setSvgOutput] = useState<string>('');
  const [fileName, setFileName] = useState<string>('converted');
  const [imageDimensions, setImageDimensions] = useState<{ width: number, height: number }>({ width: 300, height: 150});

  const svgPreviewRef = useRef<HTMLImageElement>(null);
  const pngPreviewRef = useRef<HTMLImageElement>(null);

  const parseAndSetDimensionsFromSvg = (svgString: string, isDataUrlSource: boolean) => {
    const actualSvgString = isDataUrlSource
      ? decodeURIComponent(svgString.substring(svgString.indexOf(',') + 1))
      : svgString;

    try {
      const parser = new DOMParser();
      const svgDoc = parser.parseFromString(actualSvgString, "image/svg+xml");
      const svgElement = svgDoc.documentElement;

      if (svgElement.nodeName === 'parsererror' || !(svgElement instanceof SVGSVGElement)) {
        console.error("Failed to parse SVG or root is not <svg> element");
        // Optionally set to default or clear dimensions
        // setImageDimensions({ width: 0, height: 0 }); 
        return;
      }
      
      const viewBox = svgElement.getAttribute('viewBox');
      let width = parseInt(svgElement.getAttribute('width') || '0', 10);
      let height = parseInt(svgElement.getAttribute('height') || '0', 10);

      if (viewBox && (!width || !height)) {
        const parts = viewBox.split(/[\s,]+/);
        if (parts.length === 4) {
          width = parseInt(parts[2], 10);
          height = parseInt(parts[3], 10);
        }
      }

      if (width && height) {
        setImageDimensions({ width, height });
      } else {
        // Fallback if dimensions are not found via attributes or viewBox
        // Create an image element to get dimensions from rendered SVG (if it's a data URL)
        if (isDataUrlSource) {
          const img = new Image();
          img.onload = () => {
            setImageDimensions({ width: img.width, height: img.height });
          };
          img.onerror = () => {
            console.error("Failed to load SVG data URL in Image for dimension parsing.");
          };
          img.src = svgString; // Use the original data URL
        } else {
           // For raw SVG text, this path might be tricky without rendering
           console.warn("Could not determine dimensions from raw SVG text attributes or viewBox.");
        }
      }
    } catch (error) {
      console.error("Error parsing SVG for dimensions:", error);
    }
  };

  const handleSvgFileChange = (event: ChangeEvent<HTMLInputElement> | DragEvent<HTMLDivElement>) => {
    let file: File | null | undefined = null;
    if ('dataTransfer' in event) {
      event.preventDefault();
      event.stopPropagation();
      file = event.dataTransfer.files?.[0];
    } else {
      file = event.target.files?.[0];
    }

    if (file) {
      if (file.type !== "image/svg+xml") {
        alert("Please upload a valid SVG file.");
        setRawSvgText('');
        setSvgInput('');
        return;
      }
      setFileName(file.name.replace(/\.[^/.]+$/, ''));

      const textReader = new FileReader();
      textReader.onload = (e) => {
        const textContent = e.target?.result as string;
        setRawSvgText(textContent);
        const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(textContent)}`;
        setSvgInput(dataUrl);
        parseAndSetDimensionsFromSvg(dataUrl, true);
      };
      textReader.onerror = () => {
        console.error("Error reading file as text.");
        setRawSvgText('');
        setSvgInput('');
      };
      textReader.readAsText(file);
    }
  };

  const handleSvgTextChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const currentRawText = event.target.value;
    setRawSvgText(currentRawText);

    if (currentRawText.trim() === '') {
      setSvgInput('');
      // setImageDimensions({ width: 0, height: 0}); // Optionally reset
      return;
    }

    if (currentRawText.trim().toLowerCase().startsWith('<svg')) {
      const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(currentRawText)}`;
      setSvgInput(svgDataUrl);
      parseAndSetDimensionsFromSvg(svgDataUrl, true);
    } else {
      setSvgInput(''); // Clear data URL if not valid SVG start, button will be disabled
    }
  };

  const handlePngFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      setFileName(file.name.replace(/\.[^/.]+$/, ''));
      const reader = new FileReader();
      reader.onload = (e) => {
        const pngContent = e.target?.result as string;
        setPngInput(pngContent);
        const img = new Image();
        img.onload = () => {
          setImageDimensions({ width: img.width, height: img.height });
        };
        img.src = pngContent;
      };
      reader.readAsDataURL(file);
    }
  };

  const convertSvgToPng = (resolutions: number[]) => {
    if (!svgInput || !svgInput.startsWith('data:image/svg+xml')) {
      alert("Invalid SVG input. Please upload an SVG file or paste valid SVG code that can be previewed.");
      return;
    }

    const outputs: Array<{ size: number; dataUrl: string }> = [];
    let processedCount = 0;

    resolutions.forEach((resolution) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const img = new Image();

      img.onload = () => {
        canvas.width = resolution;
        canvas.height = resolution;
        ctx?.drawImage(img, 0, 0, resolution, resolution);
        const pngDataUrl = canvas.toDataURL('image/png');
        
        outputs.push({ size: resolution, dataUrl: pngDataUrl });
        processedCount++;
        
        // 当所有分辨率都处理完成时，更新状态
        if (processedCount === resolutions.length) {
          outputs.sort((a, b) => a.size - b.size);
          setPngOutputs(outputs);
        }
      };
      img.src = svgInput;
    });
  };

  const convertPngToSvg = () => {
    if (!pngInput) return;
    const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="${imageDimensions.width}" height="${imageDimensions.height}">
      <image href="${pngInput}" x="0" y="0" width="${imageDimensions.width}" height="${imageDimensions.height}" />
    </svg>`;
    const blob = new Blob([svgContent], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    setSvgOutput(url);
  };

  const downloadFile = (dataUrl: string, extension: string, customFileName?: string) => {
    const link = document.createElement('a');
    link.href = dataUrl;
    const finalFileName = customFileName || fileName;
    link.download = `${finalFileName}.${extension}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (extension === 'svg') {
      URL.revokeObjectURL(dataUrl); // Clean up object URL for SVG blob
    }
  };

  return (
    <div className="container mx-auto p-4">
      <h1 className="text-2xl font-bold mb-4 text-center">SVG &lt;-&gt; PNG Converter</h1>
      <Tabs defaultValue="svg-to-png" className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="svg-to-png">SVG to PNG</TabsTrigger>
          <TabsTrigger value="png-to-svg">PNG to SVG</TabsTrigger>
        </TabsList>
        <TabsContent value="svg-to-png">
          <SvgToPngConverterTab
            svgInputValue={rawSvgText}
            svgPreviewSrc={svgInput}
            handleSvgFileChange={handleSvgFileChange}
            handleSvgTextChange={handleSvgTextChange}
            svgPreviewRef={svgPreviewRef}
            convertSvgToPng={convertSvgToPng}
            pngOutputs={pngOutputs}
            downloadFile={downloadFile}
          />
        </TabsContent>
        <TabsContent value="png-to-svg">
          <PngToSvgConverterTab
            downloadFile={downloadFile}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default SvgPngConverterPage;