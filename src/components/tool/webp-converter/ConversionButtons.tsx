import { Button } from "@/components/ui/button";
import { FileImage, Film, Image, Loader2 } from "lucide-react";

export type ConversionFormat = "gif" | "png" | "jpg";

interface ConversionButtonsProps {
  onConvert: (format: ConversionFormat) => void;
  isLoading: boolean;
  disabled: boolean;
  currentFormat: ConversionFormat | null;
}

export function ConversionButtons({ onConvert, isLoading, disabled, currentFormat }: ConversionButtonsProps) {
  return (
    <div className="flex flex-col gap-4 w-full">
      <Button
        variant="outline"
        className={`flex items-center justify-center gap-2 p-6 relative ${currentFormat === "gif" ? "border-blue-500 bg-blue-50" : ""}`}
        onClick={() => onConvert("gif")}
        disabled={isLoading || disabled}
      >
        {isLoading && currentFormat === "gif" ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>正在转换...</span>
          </>
        ) : (
          <>
            <Film className="w-5 h-5" />
            <span>转换为 GIF</span>
          </>
        )}
      </Button>
      
      <Button
        variant="outline"
        className={`flex items-center justify-center gap-2 p-6 ${currentFormat === "png" ? "border-blue-500 bg-blue-50" : ""}`}
        onClick={() => onConvert("png")}
        disabled={isLoading || disabled}
      >
        {isLoading && currentFormat === "png" ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>正在转换...</span>
          </>
        ) : (
          <>
            <Image className="w-5 h-5" />
            <span>转换为 PNG</span>
          </>
        )}
      </Button>
      
      <Button
        variant="outline"
        className={`flex items-center justify-center gap-2 p-6 ${currentFormat === "jpg" ? "border-blue-500 bg-blue-50" : ""}`}
        onClick={() => onConvert("jpg")}
        disabled={isLoading || disabled}
      >
        {isLoading && currentFormat === "jpg" ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>正在转换...</span>
          </>
        ) : (
          <>
            <FileImage className="w-5 h-5" />
            <span>转换为 JPG</span>
          </>
        )}
      </Button>
    </div>
  );
} 