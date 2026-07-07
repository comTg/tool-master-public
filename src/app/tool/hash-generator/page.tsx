"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Copy, FileUp, Hash, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { HASH_ALGOS, hashAllBuffer, hashAllText, type HashAlgo } from "@/lib/hash-utils"

type HashResult = Record<HashAlgo, string> | null

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ["KB", "MB", "GB"]
  let value = bytes / 1024
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return `${value.toFixed(2)} ${units[i]}`
}

function HashResultList({ result, uppercase }: { result: HashResult; uppercase: boolean }) {
  const [copied, setCopied] = useState<HashAlgo | null>(null)

  const copy = useCallback(async (algo: HashAlgo, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(algo)
      toast.success(`${algo} 已复制`)
      setTimeout(() => setCopied((c) => (c === algo ? null : c)), 2000)
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限")
    }
  }, [])

  if (!result) {
    return (
      <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
        暂无结果
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {HASH_ALGOS.map((algo) => {
        const value = uppercase ? result[algo].toUpperCase() : result[algo]
        return (
          <div key={algo} className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-muted-foreground">{algo}</span>
              <Button variant="ghost" size="sm" onClick={() => copy(algo, value)}>
                {copied === algo ? <span className="text-green-500">已复制</span> : (
                  <>
                    <Copy className="size-3.5" />
                    复制
                  </>
                )}
              </Button>
            </div>
            <div className="p-3 bg-muted rounded-md break-all">
              <code className="text-sm font-mono">{value}</code>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export default function HashGenerator() {
  const [text, setText] = useState("")
  const [uppercase, setUppercase] = useState(false)
  const [textResult, setTextResult] = useState<HashResult>(null)
  const [computing, setComputing] = useState(false)

  const [file, setFile] = useState<File | null>(null)
  const [fileResult, setFileResult] = useState<HashResult>(null)
  const [fileComputing, setFileComputing] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!text) {
      setTextResult(null)
      return
    }
    let cancelled = false
    setComputing(true)
    const timer = setTimeout(() => {
      hashAllText(text).then((res) => {
        if (!cancelled) {
          setTextResult(res)
          setComputing(false)
        }
      })
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [text])

  const handleFile = useCallback((f: File) => {
    setFile(f)
    setFileResult(null)
    setFileComputing(true)
    f.arrayBuffer()
      .then((buf) => hashAllBuffer(buf))
      .then((res) => setFileResult(res))
      .catch(() => toast.error("文件哈希计算失败"))
      .finally(() => setFileComputing(false))
  }, [])

  const onFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0]
      if (f) handleFile(f)
      e.target.value = ""
    },
    [handleFile]
  )

  const onDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setIsDragging(false)
      const f = e.dataTransfer.files?.[0]
      if (f) handleFile(f)
    },
    [handleFile]
  )

  return (
    <div className="mx-auto p-6 py-8 max-w-3xl">
      <h1 className="text-3xl font-bold mb-6 text-center flex items-center justify-center gap-2">
        <Hash className="size-7" />
        哈希生成工具
      </h1>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>哈希计算</CardTitle>
          <CardDescription>支持 MD5、SHA-1、SHA-256、SHA-512，输入文本或选择文件即可计算</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="text" className="w-full">
            <TabsList className="mb-4">
              <TabsTrigger value="text">文本</TabsTrigger>
              <TabsTrigger value="file">文件</TabsTrigger>
            </TabsList>

            <TabsContent value="text" className="space-y-4">
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="输入需要计算哈希的文本内容"
                className="min-h-32 font-mono text-sm"
              />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="uppercase-text"
                    checked={uppercase}
                    onCheckedChange={(v) => setUppercase(v === true)}
                  />
                  <Label htmlFor="uppercase-text" className="cursor-pointer">大写</Label>
                </div>
                {computing && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Loader2 className="size-3 animate-spin" />
                    计算中...
                  </span>
                )}
              </div>
              <HashResultList result={textResult} uppercase={uppercase} />
            </TabsContent>

            <TabsContent value="file" className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setIsDragging(true)
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={onDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 cursor-pointer transition-colors ${
                  isDragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"
                }`}
              >
                <FileUp className="size-8 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">
                  点击选择文件，或将文件拖拽到此处
                </p>
                {file && (
                  <p className="text-sm font-medium">
                    {file.name} · {formatFileSize(file.size)}
                  </p>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  onChange={onFileInputChange}
                />
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="uppercase-file"
                    checked={uppercase}
                    onCheckedChange={(v) => setUppercase(v === true)}
                  />
                  <Label htmlFor="uppercase-file" className="cursor-pointer">大写</Label>
                </div>
                {fileComputing && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Loader2 className="size-3 animate-spin" />
                    计算中...
                  </span>
                )}
              </div>
              <HashResultList result={fileResult} uppercase={uppercase} />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  )
}
