import { Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConversionFormat } from "./ConversionButtons";

interface ResultPreviewProps {
  resultImage: string | null;
  format: ConversionFormat | null;
  onCopy: () => void;
  onDownload: () => void;
}

export function ResultPreview({ resultImage, format, onCopy, onDownload }: ResultPreviewProps) {
  if (!resultImage) {
    return (
      <div className="h-full flex items-center justify-center border-2 border-dashed border-gray-300 rounded-lg">
        <p className="text-gray-500">转换结果将在这里显示</p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col border border-gray-200 rounded-lg overflow-hidden">
      <div className="p-3 border-b flex items-center justify-between bg-gray-50">
        <p className="font-medium">转换结果 (.{format})</p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            className="flex items-center gap-1"
            onClick={onCopy}
          >
            <Copy className="w-4 h-4" />
            <span>复制</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="flex items-center gap-1"
            onClick={onDownload}
          >
            <Download className="w-4 h-4" />
            <span>下载</span>
          </Button>
        </div>
      </div>

      <div className="flex-grow overflow-auto p-4 flex items-center justify-center bg-gray-100">
        <img
          src={resultImage}
          alt={`转换后的${format}图片`}
          className="max-w-full max-h-full object-contain"
        />
      </div>
    </div>
  );
} 