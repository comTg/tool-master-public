"use client";

import { useState } from "react";
import { UploadArea } from "@/components/tool/webp-converter/UploadArea";
import { ConversionButtons, ConversionFormat } from "@/components/tool/webp-converter/ConversionButtons";
import { ResultPreview } from "@/components/tool/webp-converter/ResultPreview";
import { ImageConverter } from "@/lib/image-converter";
import { replaceFileExtension } from "@/lib/utils";

export default function WebpConverter() {
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadedImageUrl, setUploadedImageUrl] = useState<string | null>(null);
  const [resultImage, setResultImage] = useState<string | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<ConversionFormat | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [conversionError, setConversionError] = useState<string | null>(null);

  const handleImageUpload = (file: File, imageUrl: string) => {
    setUploadedFile(file);
    setUploadedImageUrl(imageUrl);
    setResultImage(null);
    setSelectedFormat(null);
    setConversionError(null);
  };

  const handleConvert = async (format: ConversionFormat) => {
    if (!uploadedFile) return;

    try {
      setIsLoading(true);
      setSelectedFormat(format);
      setConversionError(null);
      
      // 执行转换
      const convertedImageUrl = await ImageConverter.convertWebpTo(uploadedFile, format);
      setResultImage(convertedImageUrl);
    } catch (error) {
      console.error("转换失败:", error);
      setConversionError((error as Error).message || "转换失败，请重试");
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!resultImage) return;

    try {
      await ImageConverter.copyImageToClipboard(resultImage);
      alert("已复制到剪贴板");
    } catch (error) {
      console.error("复制失败:", error);
      alert("复制失败，请重试");
    }
  };

  const handleDownload = () => {
    if (!resultImage || !uploadedFile || !selectedFormat) return;

    const filename = replaceFileExtension(uploadedFile.name, selectedFormat);
    ImageConverter.downloadImage(resultImage, filename);
  };

  return (
    <div className="container mx-auto p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold mb-2">WebP 转换工具</h1>
        <p className="text-gray-500">将 WebP 图像转换为 GIF、PNG 或 JPG 格式</p>
      </div>

      {conversionError && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-600 rounded-md">
          {conversionError}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 h-[500px]">
        {/* 左侧上传区域 */}
        <div className="h-full">
          {uploadedImageUrl ? (
            <div className="h-full flex flex-col border border-gray-200 rounded-lg overflow-hidden">
              <div className="p-3 border-b bg-gray-50">
                <p className="font-medium">原始 WebP 图像</p>
              </div>
              <div className="flex-grow overflow-auto p-4 flex items-center justify-center bg-gray-100">
                <img
                  src={uploadedImageUrl}
                  alt="上传的WebP图像"
                  className="max-w-full max-h-full object-contain"
                />
              </div>
            </div>
          ) : (
            <UploadArea onImageUpload={handleImageUpload} />
          )}
        </div>

        {/* 中间控制区域 */}
        <div className="flex flex-col justify-center h-full">
          <ConversionButtons
            onConvert={handleConvert}
            isLoading={isLoading}
            disabled={!uploadedFile}
            currentFormat={selectedFormat}
          />

          {uploadedFile && (
            <button
              onClick={() => {
                setUploadedFile(null);
                setUploadedImageUrl(null);
                setResultImage(null);
                setSelectedFormat(null);
                setConversionError(null);
              }}
              className="mt-4 text-sm text-blue-500 hover:underline text-center"
            >
              重新上传
            </button>
          )}
        </div>

        {/* 右侧结果区域 */}
        <div className="h-full">
          <ResultPreview
            resultImage={resultImage}
            format={selectedFormat}
            onCopy={handleCopy}
            onDownload={handleDownload}
          />
        </div>
      </div>
    </div>
  );
}