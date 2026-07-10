"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { saveAs } from "file-saver"
import { toast } from "sonner"
import { FileImage, FileUp, MapPin, ShieldCheck, Loader2, Eraser } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { readMetadata, stripMetadata, type MetadataResult } from "@/lib/image-metadata"
import { formatFileSize } from "@/lib/utils"

function isImage(file: File): boolean {
  return file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|tiff?|avif)$/i.test(file.name)
}

export default function ImageExif() {
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [meta, setMeta] = useState<MetadataResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [stripping, setStripping] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 释放 objectURL，避免内存泄漏
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  const handleFile = useCallback(
    async (uploaded: File) => {
      if (!isImage(uploaded)) {
        toast.error("请选择图片文件")
        return
      }
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev)
        return URL.createObjectURL(uploaded)
      })
      setFile(uploaded)
      setMeta(null)
      setLoading(true)
      try {
        setMeta(await readMetadata(uploaded))
      } catch (e) {
        setMeta({ entries: [], hasMetadata: false, error: (e as Error).message })
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (f) void handleFile(f)
    e.target.value = ""
  }

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
    const f = e.dataTransfer.files?.[0]
    if (f) void handleFile(f)
  }

  const download = async () => {
    if (!file) return
    setStripping(true)
    try {
      const result = await stripMetadata(file)
      saveAs(result.blob, result.fileName)
      toast.success(result.method)
    } catch (e) {
      toast.error((e as Error).message || "处理失败")
    } finally {
      setStripping(false)
    }
  }

  const reset = () => {
    setFile(null)
    setMeta(null)
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="flex flex-col p-2 sm:p-4 md:p-6 gap-3 sm:gap-4 max-w-4xl mx-auto w-full">
        <div className="shrink-0 flex items-center justify-center gap-2">
          <FileImage className="w-5 h-5 sm:w-6 sm:h-6" />
          <h1 className="text-lg sm:text-2xl font-bold">图片 EXIF 查看 / 清除</h1>
          <span className="hidden md:inline text-xs text-muted-foreground font-normal ml-1">
            查看拍摄参数与定位信息，一键导出无元数据副本，纯本地处理
          </span>
        </div>

        {!file ? (
          <Card className="p-4 sm:p-6">
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setIsDragging(true)
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={onDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 sm:p-10 cursor-pointer transition-colors ${
                isDragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"
              }`}
            >
              <FileUp className="size-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground text-center">
                点击选择图片，或拖拽到此处
              </p>
              <p className="text-xs text-muted-foreground">支持 JPEG / PNG / WebP / HEIC / TIFF</p>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={onInputChange}
              />
            </div>
          </Card>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,280px)_1fr] gap-3 sm:gap-4">
            {/* 预览 + 操作 */}
            <div className="flex flex-col gap-3">
              <Card className="p-3 sm:p-4 gap-3">
                {previewUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewUrl}
                    alt={file.name}
                    className="w-full rounded-md border object-contain max-h-56 bg-muted/30"
                  />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate" title={file.name}>
                    {file.name}
                  </div>
                  <div className="text-xs text-muted-foreground">{formatFileSize(file.size)}</div>
                </div>
                <div className="flex flex-col gap-2">
                  <Button onClick={download} disabled={stripping} className="gap-1.5">
                    {stripping ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Eraser className="size-4" />
                    )}
                    下载无元数据副本
                  </Button>
                  <Button variant="outline" onClick={reset} disabled={stripping}>
                    重新选择
                  </Button>
                </div>
              </Card>
            </div>

            {/* 元数据 */}
            <Card className="p-4 sm:p-5 gap-3">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
                  <Loader2 className="size-5 animate-spin" />
                  正在解析元数据…
                </div>
              ) : (
                <>
                  {/* GPS 警示 */}
                  {meta?.gps && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm dark:border-amber-900 dark:bg-amber-950/40">
                      <div className="flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                        <MapPin className="size-4" />
                        该图片包含拍摄定位信息
                      </div>
                      <div className="mt-1 font-mono text-xs text-amber-700/90 dark:text-amber-400/90 break-all">
                        {meta.gps.latitude.toFixed(6)}, {meta.gps.longitude.toFixed(6)}
                        <a
                          href={`https://www.openstreetmap.org/?mlat=${meta.gps.latitude}&mlon=${meta.gps.longitude}#map=16/${meta.gps.latitude}/${meta.gps.longitude}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ml-2 underline hover:no-underline"
                        >
                          在地图查看
                        </a>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <Label className="text-muted-foreground">
                      元数据{meta && meta.entries.length > 0 ? `（${meta.entries.length} 项）` : ""}
                    </Label>
                  </div>

                  {meta?.error ? (
                    <div className="text-sm text-muted-foreground">解析失败：{meta.error}</div>
                  ) : meta && meta.entries.length > 0 ? (
                    <div className="rounded-lg border overflow-hidden">
                      <div className="max-h-[28rem] overflow-auto">
                        <table className="w-full text-xs sm:text-sm">
                          <tbody>
                            {meta.entries.map((e) => (
                              <tr key={e.key} className="border-b last:border-0 align-top">
                                <td className="px-3 py-2 text-muted-foreground whitespace-nowrap w-1/3">
                                  {e.key}
                                </td>
                                <td className="px-3 py-2 break-words">{e.value}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-sm text-muted-foreground">
                      <ShieldCheck className="size-8 text-emerald-500" />
                      未检测到 EXIF/元数据，这张图片较为「干净」
                    </div>
                  )}
                </>
              )}
            </Card>
          </div>
        )}

        <p className="shrink-0 text-center text-xs text-muted-foreground">
          提示：JPEG/PNG 采用无损剔除，不改变画质；其他格式会重新编码为 PNG。全程本地处理，图片不上传。
        </p>
      </div>
    </div>
  )
}
