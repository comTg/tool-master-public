import { Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatFileSize } from "@/lib/utils";

export interface DetectedSlice {
  url: string;
  blob: Blob;
  width: number;
  height: number;
}

interface ResultGridProps {
  slices: DetectedSlice[];
  onRemove: (index: number) => void;
  onDownloadZip: () => void;
  packaging: boolean;
}

export function ResultGrid({ slices, onRemove, onDownloadZip, packaging }: ResultGridProps) {
  if (slices.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">共检测到 {slices.length} 张切片</div>
        <Button onClick={onDownloadZip} disabled={packaging}>
          <Download className="w-4 h-4" />
          {packaging ? "打包中..." : "打包下载 ZIP"}
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {slices.map((slice, index) => (
          <div key={slice.url} className="group relative overflow-hidden rounded-lg border bg-card">
            <button
              type="button"
              onClick={() => onRemove(index)}
              className="absolute right-1 top-1 z-10 rounded-full bg-black/60 p-1 text-white opacity-0 transition group-hover:opacity-100"
              aria-label="移除此项"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <div
              className="flex aspect-square items-center justify-center bg-muted"
              style={{
                backgroundImage:
                  "linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)",
                backgroundSize: "16px 16px",
                backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
              }}
            >
              <img src={slice.url} alt={`切片 ${index + 1}`} className="max-h-full max-w-full object-contain" />
            </div>
            <div className="flex items-center justify-between px-2 py-1.5 text-xs text-muted-foreground">
              <span>#{index + 1}</span>
              <span>
                {slice.width}×{slice.height} · {formatFileSize(slice.blob.size)}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
