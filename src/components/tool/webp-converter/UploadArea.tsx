import { Upload } from "lucide-react";
import { toast } from "sonner";

interface UploadAreaProps {
  onImageUpload: (file: File, imageUrl: string) => void;
  /** 页面上正有文件拖进窗口：高亮上传区。拖放由页面的 useFileDrop 整窗接收 */
  isDragging?: boolean;
}

/** 只收 WebP：上传区的文件框和页面的整窗拖入共用 */
export function acceptWebpFile(file: File | undefined, onImageUpload: UploadAreaProps["onImageUpload"]) {
  if (!file) return;
  if (file.type !== "image/webp") {
    toast.error("请上传 WebP 格式的图片");
    return;
  }
  onImageUpload(file, URL.createObjectURL(file));
}

export function UploadArea({ onImageUpload, isDragging = false }: UploadAreaProps) {
  return (
    <div
      className={`h-full flex flex-col items-center justify-center p-6 border-2 border-dashed rounded-lg ${
        isDragging ? "border-blue-500 bg-blue-50 dark:bg-blue-950/30" : "border-border"
      }`}
    >
      <label className="w-full h-full flex flex-col items-center justify-center cursor-pointer">
        <Upload className="w-12 h-12 text-muted-foreground mb-4" />
        <p className="text-lg font-medium">将WebP图片拖放到此处</p>
        <p className="text-sm text-muted-foreground mt-2">或点击上传</p>
        <input
          type="file"
          accept="image/webp"
          className="hidden"
          onChange={(e) => acceptWebpFile(e.target.files?.[0], onImageUpload)}
        />
      </label>
    </div>
  );
}
