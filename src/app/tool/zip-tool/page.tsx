"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatFileSize } from "@/lib/utils";
import {
  type LoadedZipArchive,
  type ZipProgress,
  createZipArchive,
  extractZipEntries,
  openZipArchive,
} from "@/lib/zip-tool";
import { saveAs } from "file-saver";
import { Archive, Download, FileArchive, FileUp, FolderArchive, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

function baseName(name: string): string {
  return name.replace(/\.zip$/i, "") || "压缩包";
}

export default function ZipToolPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [archiveName, setArchiveName] = useState("我的文件");
  const [archive, setArchive] = useState<LoadedZipArchive | null>(null);
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState<ZipProgress | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [draggingZip, setDraggingZip] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const archiveFiles = useMemo(() => archive?.entries.filter((entry) => !entry.isDirectory) ?? [], [archive]);

  const addFiles = (nextFiles: FileList | File[]) => {
    const added = Array.from(nextFiles);
    if (!added.length) return;
    setFiles((current) => [...current, ...added]);
  };
  const createArchive = async () => {
    if (!files.length) return;
    setWorking(true);
    try {
      const output = await createZipArchive(files, setProgress);
      saveAs(output, `${archiveName.trim() || "我的文件"}.zip`);
      toast.success(`已打包 ${files.length} 个文件`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ZIP 创建失败");
    } finally {
      setWorking(false);
      setProgress(null);
    }
  };
  const readArchive = async (file: File) => {
    if (!/\.zip$/i.test(file.name) && !file.type.includes("zip")) {
      toast.error("请选择 ZIP 文件");
      return;
    }
    setWorking(true);
    try {
      const loaded = await openZipArchive(file);
      setZipFile(file);
      setArchive(loaded);
      setSelectedPaths(loaded.entries.filter((entry) => !entry.isDirectory).map((entry) => entry.path));
      toast.success(`已读取 ${loaded.entries.filter((entry) => !entry.isDirectory).length} 个文件`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ZIP 打开失败");
    } finally {
      setWorking(false);
    }
  };
  const extract = async () => {
    if (!archive || !zipFile) return;
    setWorking(true);
    try {
      const output = await extractZipEntries(archive, selectedPaths, setProgress);
      saveAs(output, `${baseName(zipFile.name)}-提取结果.zip`);
      toast.success(`已打包提取 ${selectedPaths.length} 个文件`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "提取失败");
    } finally {
      setWorking(false);
      setProgress(null);
    }
  };
  const togglePath = (path: string, checked: boolean) =>
    setSelectedPaths((current) => (checked ? [...current, path] : current.filter((item) => item !== path)));

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Archive className="size-5 sm:size-6" />
            ZIP 压缩 / 解压
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            创建 ZIP、查看压缩包目录并选择性提取，全程在浏览器本地完成不上传
          </p>
        </div>
        <Tabs defaultValue="compress">
          <TabsList className="w-full sm:w-auto">
            <TabsTrigger value="compress" className="flex-1 sm:flex-none">
              <FolderArchive className="size-4" />
              创建 ZIP
            </TabsTrigger>
            <TabsTrigger value="extract" className="flex-1 sm:flex-none">
              <FileArchive className="size-4" />
              打开 ZIP
            </TabsTrigger>
          </TabsList>
          <TabsContent value="compress" className="space-y-3">
            <Card className="p-3 sm:p-4">
              <div className="mb-3 flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Label htmlFor="zip-name">压缩包名称</Label>
                  <Input
                    id="zip-name"
                    value={archiveName}
                    disabled={working}
                    onChange={(event) => setArchiveName(event.target.value)}
                  />
                </div>
                <Button variant="outline" size="sm" onClick={() => setFiles([])} disabled={!files.length || working}>
                  <Trash2 className="size-4" />
                  清空
                </Button>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDraggingFiles(true);
                }}
                onDragLeave={() => setDraggingFiles(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDraggingFiles(false);
                  addFiles(event.dataTransfer.files);
                }}
                className={`flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center ${draggingFiles ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
              >
                <FileUp className="size-7 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">选择多个文件，或直接拖拽到这里</span>
                <span className="text-xs text-muted-foreground">同名文件会自动添加序号，文件内容不会离开浏览器</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  if (event.target.files) addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
              {files.length > 0 && (
                <div className="mt-3 max-h-48 space-y-1 overflow-y-auto rounded-md border p-2 text-sm">
                  {files.map((file) => (
                    <p key={`${file.name}-${file.lastModified}-${file.size}`} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">{file.webkitRelativePath || file.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(file.size)}</span>
                    </p>
                  ))}
                </div>
              )}
            </Card>
            <Button className="w-full" onClick={() => void createArchive()} disabled={!files.length || working}>
              {working ? <Loader2 className="size-4 animate-spin" /> : <Archive className="size-4" />}
              {working ? "正在打包…" : `生成 ZIP（${files.length}）`}
            </Button>
          </TabsContent>
          <TabsContent value="extract" className="space-y-3">
            <Card className="p-3 sm:p-4">
              <button
                type="button"
                onClick={() => zipInputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDraggingZip(true);
                }}
                onDragLeave={() => setDraggingZip(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDraggingZip(false);
                  const file = event.dataTransfer.files?.[0];
                  if (file) void readArchive(file);
                }}
                className={`flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center ${draggingZip ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
              >
                <FileUp className="size-7 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">选择或拖拽 ZIP 文件</span>
                <span className="text-xs text-muted-foreground">不支持加密 ZIP；提取结果会重新打包为 ZIP 下载</span>
              </button>
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip,application/x-zip-compressed"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void readArchive(file);
                  event.target.value = "";
                }}
              />
            </Card>
            {archive && (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{zipFile?.name}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {archiveFiles.length} 个文件 · 已选择 {selectedPaths.length} 个
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-sm">
                    <Checkbox
                      id="zip-select-all"
                      checked={archiveFiles.length > 0 && selectedPaths.length === archiveFiles.length}
                      onCheckedChange={(checked) =>
                        setSelectedPaths(checked === true ? archiveFiles.map((entry) => entry.path) : [])
                      }
                    />
                    <Label htmlFor="zip-select-all" className="cursor-pointer">
                      全选
                    </Label>
                  </div>
                </div>
                <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2">
                  {archive.entries.map((entry) =>
                    entry.isDirectory ? (
                      <p key={entry.path} className="py-1 text-sm text-muted-foreground">
                        📁 {entry.path}
                      </p>
                    ) : (
                      <div
                        key={entry.path}
                        className="flex min-h-9 min-w-0 items-center gap-2 rounded px-1 text-sm hover:bg-muted/60"
                      >
                        <Checkbox
                          id={`zip-entry-${entry.path}`}
                          checked={selectedPaths.includes(entry.path)}
                          onCheckedChange={(checked) => togglePath(entry.path, checked === true)}
                        />
                        <Label htmlFor={`zip-entry-${entry.path}`} className="min-w-0 truncate cursor-pointer">
                          {entry.path}
                        </Label>
                      </div>
                    ),
                  )}
                </div>
              </Card>
            )}
            <Button
              className="w-full"
              onClick={() => void extract()}
              disabled={!archive || !selectedPaths.length || working}
            >
              {working ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              {working ? "正在提取…" : `提取并下载（${selectedPaths.length}）`}
            </Button>
          </TabsContent>
        </Tabs>
        {working && progress && (
          <p className="text-center text-xs text-muted-foreground">
            处理中 {progress.current} / {progress.total}：{progress.fileName}
          </p>
        )}
        <div className="flex justify-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setFiles([]);
              setArchive(null);
              setZipFile(null);
              setSelectedPaths([]);
            }}
            disabled={working}
          >
            <RotateCcw className="size-4" />
            重置
          </Button>
        </div>
      </div>
    </div>
  );
}
