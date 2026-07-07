import type { DetectedRegion } from "@/lib/image-grid-splitter";

interface PreviewOverlayProps {
  previewUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  regions: DetectedRegion[];
}

export function PreviewOverlay({ previewUrl, naturalWidth, naturalHeight, regions }: PreviewOverlayProps) {
  return (
    <div className="relative inline-block w-full overflow-hidden rounded-xl border bg-muted">
      <img
        src={previewUrl}
        alt="原图预览"
        className="block w-full h-auto"
        width={naturalWidth}
        height={naturalHeight}
      />
      {regions.map((region, index) => (
        <div
          key={`${region.x}-${region.y}-${index}`}
          className="absolute border-2 border-emerald-500 bg-emerald-500/10"
          style={{
            left: `${(region.x / naturalWidth) * 100}%`,
            top: `${(region.y / naturalHeight) * 100}%`,
            width: `${(region.width / naturalWidth) * 100}%`,
            height: `${(region.height / naturalHeight) * 100}%`,
          }}
        >
          <span className="absolute left-1 top-1 rounded bg-emerald-600 px-1.5 py-0.5 text-xs font-medium text-white">
            {index + 1}
          </span>
        </div>
      ))}
    </div>
  );
}
