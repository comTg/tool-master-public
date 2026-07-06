import { useState, useCallback } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";

interface UploadAreaProps {
  onImageUpload: (file: File, imageUrl: string) => void;
}

export function UploadArea({ onImageUpload }: UploadAreaProps) {
  const [isDragging, setIsDragging] = useState(false);
  
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);
  
  const handleDragLeave = useCallback(() => {
    setIsDragging(false);
  }, []);
  
  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const file = e.dataTransfer.files[0];
      if (file.type === "image/webp") {
        processFile(file);
      } else {
        toast.error("请上传 WebP 格式的图片");
      }
    }
  }, [onImageUpload]);
  
  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (file.type === "image/webp") {
        processFile(file);
      } else {
        toast.error("请上传 WebP 格式的图片");
      }
    }
  }, [onImageUpload]);
  
  const processFile = (file: File) => {
    const imageUrl = URL.createObjectURL(file);
    onImageUpload(file, imageUrl);
  };
  
  return (
    <div 
      className={`h-full flex flex-col items-center justify-center p-6 border-2 border-dashed rounded-lg ${
        isDragging ? "border-blue-500 bg-blue-50 dark:bg-blue-950/30" : "border-border"
      }`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <label className="w-full h-full flex flex-col items-center justify-center cursor-pointer">
        <Upload className="w-12 h-12 text-muted-foreground mb-4" />
        <p className="text-lg font-medium">将WebP图片拖放到此处</p>
        <p className="text-sm text-muted-foreground mt-2">或点击上传</p>
        <input 
          type="file" 
          accept="image/webp" 
          className="hidden" 
          onChange={handleFileChange}
        />
      </label>
    </div>
  );
} 