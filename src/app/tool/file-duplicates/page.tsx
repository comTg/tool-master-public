"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { type DuplicateScanProgress, type DuplicateScanResult, findDuplicateFiles } from "@/lib/file-duplicates";
import { cn, formatFileSize } from "@/lib/utils";
import { Copy, FileSearch, FileUp, FolderOpen, Loader2, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

function displayFileName(file: File): string {
  return file.webkitRelativePath || file.name;
}

export default function FileDuplicatesPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [result, setResult] = useState<DuplicateScanResult | null>(null);
  const [progress, setProgress] = useState<DuplicateScanProgress | null>(null);
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);

  const addFiles = (nextFiles: FileList | File[]) => {
    const incoming = Array.from(nextFiles);
    if (incoming.length === 0) return;
    setFiles((current) => [...current, ...incoming]);
    setResult(null);
    setProgress(null);
  };

  const scan = async () => {
    if (files.length < 2) {
      toast.error("请至少选择两个文件");
      return;
    }
    setScanning(true);
    setResult(null);
    try {
      const nextResult = await findDuplicateFiles(files, setProgress);
      setResult(nextResult);
      toast.success(nextResult.groups.length ? `发现 ${nextResult.groups.length} 组重复文件` : "未发现重复文件");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "扫描失败，请重试");
    } finally {
      setScanning(false);
    }
  };

  const copyHash = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      toast.success("SHA-256 已复制");
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const reusableBytes = result?.groups.reduce((total, group) => total + group.size * (group.files.length - 1), 0) ?? 0;

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <FileSearch className="size-5 sm:size-6" />
            文件查重器
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            用 SHA-256 精确找出相同内容的文件，所有扫描只在浏览器本地完成
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <label
            htmlFor="duplicate-file-input"
            className={cn(
              "flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-center transition-colors",
              dragging ? "border-primary bg-primary/5" : "hover:bg-muted/50",
            )}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              addFiles(event.dataTransfer.files);
            }}
          >
            <FileUp className="size-7 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">选择多个文件，或把文件拖拽到这里</p>
            <p className="text-xs text-muted-foreground">先按文件大小筛选，再计算内容哈希；不会上传、删除或修改文件</p>
          </label>
          <input
            ref={fileInputRef}
            id="duplicate-file-input"
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <input
            ref={(node) => {
              directoryInputRef.current = node;
              node?.setAttribute("webkitdirectory", "");
            }}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={(event) => {
                event.stopPropagation();
                directoryInputRef.current?.click();
              }}
              disabled={scanning}
            >
              <FolderOpen className="size-4" />
              选择文件夹（Chrome）
            </Button>
            {files.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setFiles([]);
                  setResult(null);
                  setProgress(null);
                }}
                disabled={scanning}
              >
                <RotateCcw className="size-4" />
                清空（{files.length}）
              </Button>
            )}
          </div>
        </Card>

        {files.length > 0 && (
          <Card className="p-3 sm:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">已选 {files.length} 个文件</p>
              <p className="text-xs text-muted-foreground">
                总计 {formatFileSize(files.reduce((total, file) => total + file.size, 0))}
              </p>
            </div>
            <div className="max-h-32 space-y-1 overflow-y-auto text-xs text-muted-foreground">
              {files.slice(0, 100).map((file) => (
                <p key={`${displayFileName(file)}-${file.lastModified}-${file.size}`} className="truncate">
                  {displayFileName(file)} · {formatFileSize(file.size)}
                </p>
              ))}
              {files.length > 100 && <p>其余 {files.length - 100} 个文件未展开显示</p>}
            </div>
          </Card>
        )}

        <div className="flex flex-col items-center gap-2">
          <Button onClick={() => void scan()} disabled={files.length < 2 || scanning}>
            {scanning ? <Loader2 className="size-4 animate-spin" /> : <FileSearch className="size-4" />}
            {scanning ? "正在计算内容哈希…" : "开始精准查重"}
          </Button>
          {scanning && progress && (
            <p className="max-w-full truncate text-xs text-muted-foreground">
              正在处理 {progress.current} / {progress.total}：{progress.fileName}
            </p>
          )}
        </div>

        {result && (
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="font-semibold">查重结果</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  实际计算哈希 {result.hashedFiles} 个；{result.skippedBySize} 个文件因大小唯一而跳过
                </p>
              </div>
              <p className="text-sm text-muted-foreground">可考虑清理的冗余副本：{formatFileSize(reusableBytes)}</p>
            </div>
            {result.groups.length === 0 ? (
              <p className="rounded-md bg-muted/60 p-4 text-center text-sm text-muted-foreground">
                未找到内容完全相同的文件。
              </p>
            ) : (
              <div className="space-y-3">
                {result.groups.map((group) => (
                  <div key={group.hash} className="min-w-0 rounded-lg border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium">
                        {group.files.length} 个相同文件 · 单个 {formatFileSize(group.size)}
                      </p>
                      <Button variant="ghost" size="sm" onClick={() => void copyHash(group.hash)}>
                        <Copy className="size-3.5" />
                        复制哈希
                      </Button>
                    </div>
                    <code className="mt-2 block truncate rounded bg-muted px-2 py-1 text-xs">
                      SHA-256: {group.hash}
                    </code>
                    <div className="mt-2 space-y-1">
                      {group.files.map((file) => (
                        <p
                          key={`${displayFileName(file)}-${file.lastModified}-${file.size}`}
                          className="break-all text-sm text-muted-foreground"
                        >
                          {displayFileName(file)}
                        </p>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
