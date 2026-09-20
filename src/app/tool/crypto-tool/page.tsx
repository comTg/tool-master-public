"use client"

import { useState } from "react"
import { Check, Copy, Download, KeyRound, LockKeyhole, ShieldCheck, UnlockKeyhole } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import {
  decryptBlob,
  encryptBlob,
  isCryptoContainer,
  type CryptoProgress,
} from "@/lib/crypto-container"
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
  decryptWithPrivateKey,
  encryptWithPublicKey,
  exportPrivateKeyPem,
  exportPublicKeyPem,
  generateKeyPair,
  importPublicKeyPem,
  signWithPrivateKey,
  verifyWithPublicKey,
  type KeyAlgorithm,
} from "@/lib/crypto-keys"

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function CopyBox({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      toast.success(`已复制${label}`)
      setTimeout(() => setCopied(false), 1200)
    } catch {
      toast.error("复制失败，请手动选择文本")
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-muted-foreground">{label}</Label>
        <Button type="button" variant="ghost" size="sm" onClick={copy} disabled={!value} className="h-8 px-2">
          {copied ? <Check className="mr-1 size-3.5 text-emerald-600" /> : <Copy className="mr-1 size-3.5" />}
          复制
        </Button>
      </div>
      <Textarea value={value} readOnly spellCheck={false} className="min-h-28 break-all font-mono text-xs" />
    </div>
  )
}

function PasswordHint({ password }: { password: string }) {
  const score = [password.length >= 12, /[a-z]/.test(password), /[A-Z]/.test(password), /\d/.test(password), /[^A-Za-z\d]/.test(password)].filter(Boolean).length
  const label = !password ? "建议使用 12 位以上、包含大小写/数字/符号的口令" : score >= 5 ? "强口令" : score >= 3 ? "中等口令，建议继续增加长度和字符种类" : "弱口令，容易被猜测"
  return <div className={cn("text-xs", !password || score < 3 ? "text-amber-600" : score < 5 ? "text-muted-foreground" : "text-emerald-600")}>{label}</div>
}

function ProgressBar({ progress }: { progress: CryptoProgress | null }) {
  if (!progress) return null
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>处理中</span>
        <span>{Math.round(progress.ratio * 100)}% · {formatBytes(progress.processed)} / {formatBytes(progress.total)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress.ratio * 100}%` }} />
      </div>
    </div>
  )
}

function FileCryptoPanel() {
  const [mode, setMode] = useState<"encrypt" | "decrypt">("encrypt")
  const [file, setFile] = useState<File | null>(null)
  const [password, setPassword] = useState("")
  const [progress, setProgress] = useState<CryptoProgress | null>(null)
  const [working, setWorking] = useState(false)
  const [output, setOutput] = useState<{ blob: Blob; name: string } | null>(null)

  const run = async () => {
    if (!file) return toast.error("请先选择文件")
    if (!password) return toast.error("请输入口令")
    setWorking(true)
    setProgress(null)
    setOutput(null)
    try {
      if (mode === "encrypt") {
        const blob = await encryptBlob(file, password, { fileName: file.name, onProgress: setProgress })
        setOutput({ blob, name: `${file.name}.tmenc` })
      } else {
        if (!(await isCryptoContainer(file))) return toast.error("这不是 TMENC1 加密文件")
        const result = await decryptBlob(file, password, setProgress)
        setOutput({ blob: result.blob, name: result.fileName || "decrypted.bin" })
      }
      toast.success(mode === "encrypt" ? "文件已加密" : "文件已解密")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "处理失败")
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={mode === "encrypt" ? "default" : "outline"} onClick={() => setMode("encrypt")}>
          <LockKeyhole className="mr-1.5 size-4" /> 加密文件
        </Button>
        <Button type="button" variant={mode === "decrypt" ? "default" : "outline"} onClick={() => setMode("decrypt")}>
          <UnlockKeyhole className="mr-1.5 size-4" /> 解密文件
        </Button>
      </div>
      <Card className="gap-4 p-4 sm:p-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="crypto-file">{mode === "encrypt" ? "选择要加密的文件" : "选择 .tmenc 文件"}</Label>
          <Input id="crypto-file" type="file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="h-auto min-h-10 py-2" />
          {file && <div className="break-all text-xs text-muted-foreground">{file.name} · {formatBytes(file.size)}</div>}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="file-password">口令</Label>
          <Input id="file-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="口令不会离开本机" />
          <PasswordHint password={password} />
        </div>
        <Button type="button" onClick={run} disabled={working || !file}>{working ? "处理中…" : mode === "encrypt" ? "开始加密" : "开始解密"}</Button>
        <ProgressBar progress={progress} />
        {output && (
          <div className="flex flex-col gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
            <div className="break-all text-sm text-emerald-800 dark:text-emerald-300">已生成：{output.name} · {formatBytes(output.blob.size)}</div>
            <Button type="button" variant="outline" onClick={() => downloadBlob(output.blob, output.name)} className="w-full sm:w-fit">
              <Download className="mr-1.5 size-4" /> 下载结果
            </Button>
          </div>
        )}
      </Card>
      <p className="text-xs leading-relaxed text-muted-foreground">这是本工具自定义的 TMENC1 格式，只能用本工具解开，不与 GPG / 7z / OpenSSL 互通。口令一旦忘记，任何人都无法恢复，包括本站。</p>
    </div>
  )
}

function TextCryptoPanel() {
  const [mode, setMode] = useState<"encrypt" | "decrypt">("encrypt")
  const [text, setText] = useState("")
  const [password, setPassword] = useState("")
  const [result, setResult] = useState("")
  const [working, setWorking] = useState(false)

  const run = async () => {
    if (!text.trim() || !password) return toast.error("请输入文本和口令")
    setWorking(true)
    try {
      if (mode === "encrypt") {
        const encrypted = await encryptBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), password, { fileName: "text.txt" })
        setResult(arrayBufferToBase64(await encrypted.arrayBuffer()))
        toast.success("文本已加密，请复制完整密文")
      } else {
        const binary = base64ToArrayBuffer(text)
        const decrypted = await decryptBlob(new Blob([binary]), password)
        setResult(await decrypted.blob.text())
        toast.success("文本已解密")
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "处理失败")
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={mode === "encrypt" ? "default" : "outline"} onClick={() => { setMode("encrypt"); setText(""); setResult("") }}>加密文本</Button>
        <Button type="button" variant={mode === "decrypt" ? "default" : "outline"} onClick={() => { setMode("decrypt"); setText(""); setResult("") }}>解密文本</Button>
      </div>
      <Card className="gap-4 p-4 sm:p-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="crypto-text">{mode === "encrypt" ? "明文" : "TMENC1 Base64 密文"}</Label>
          <Textarea id="crypto-text" value={text} onChange={(event) => setText(event.target.value)} placeholder={mode === "encrypt" ? "输入要加密的短文本" : "粘贴完整的 Base64 密文"} spellCheck={false} className="min-h-32 break-all font-mono text-xs" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="text-password">口令</Label>
          <Input id="text-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          <PasswordHint password={password} />
        </div>
        <Button type="button" onClick={run} disabled={working}>{working ? "处理中…" : mode === "encrypt" ? "加密并生成 Base64" : "解密"}</Button>
        {result && <CopyBox label={mode === "encrypt" ? "Base64 密文" : "解密结果"} value={result} />}
      </Card>
      <p className="text-xs text-muted-foreground">文本模式为方便复制而使用 Base64 包装，文件模式直接下载二进制 TMENC1 容器；两者都使用同一套分块 AES-GCM 认证机制。</p>
    </div>
  )
}

function KeyPairPanel() {
  const [algorithm, setAlgorithm] = useState<KeyAlgorithm>("ECDSA")
  const [keyPair, setKeyPair] = useState<CryptoKeyPair | null>(null)
  const [publicPem, setPublicPem] = useState("")
  const [privatePem, setPrivatePem] = useState("")
  const [importedPublicPem, setImportedPublicPem] = useState("")
  const [importedPublicKey, setImportedPublicKey] = useState<CryptoKey | null>(null)
  const [message, setMessage] = useState("这是一段只在浏览器本地处理的测试消息")
  const [ciphertext, setCiphertext] = useState("")
  const [signature, setSignature] = useState("")
  const [operationResult, setOperationResult] = useState("")
  const [working, setWorking] = useState(false)

  const generate = async () => {
    setWorking(true)
    try {
      const pair = await generateKeyPair(algorithm)
      setKeyPair(pair)
      setPublicPem(await exportPublicKeyPem(pair.publicKey))
      setPrivatePem("")
      setCiphertext("")
      setSignature("")
      toast.success(`${algorithm} 密钥对已生成`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "生成失败")
    } finally {
      setWorking(false)
    }
  }

  const revealPrivate = async () => {
    if (!keyPair || !window.confirm("私钥一旦泄露，持有者就可能冒充你。确认要显示并导出私钥吗？")) return
    setPrivatePem(await exportPrivateKeyPem(keyPair.privateKey))
  }

  const importPublic = async () => {
    try {
      setImportedPublicKey(await importPublicKeyPem(importedPublicPem, algorithm))
      toast.success("公钥导入成功")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "公钥导入失败")
    }
  }

  const usePublicKey = importedPublicKey ?? keyPair?.publicKey

  const encrypt = async () => {
    if (algorithm !== "RSA-OAEP") return toast.error("ECDSA 用于签名验签，请切换到 RSA-OAEP 加密")
    if (!usePublicKey || !message) return toast.error("请先生成或导入公钥，并输入消息")
    try {
      setCiphertext(arrayBufferToBase64(await encryptWithPublicKey(usePublicKey, message)))
      setOperationResult("")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "加密失败；RSA-OAEP 只能加密较短文本")
    }
  }

  const decrypt = async () => {
    if (!keyPair || algorithm !== "RSA-OAEP" || !ciphertext) return toast.error("需要当前生成的 RSA 私钥和密文")
    try {
      setOperationResult(await decryptWithPrivateKey(keyPair.privateKey, base64ToArrayBuffer(ciphertext)))
    } catch {
      toast.error("解密失败：密文或私钥不匹配")
    }
  }

  const sign = async () => {
    if (!keyPair || algorithm !== "ECDSA") return toast.error("请先生成 ECDSA 密钥对")
    try {
      setSignature(arrayBufferToBase64(await signWithPrivateKey(keyPair.privateKey, message)))
      setOperationResult("")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "签名失败")
    }
  }

  const verify = async () => {
    if (!usePublicKey || algorithm !== "ECDSA" || !signature) return toast.error("需要公钥和签名")
    try {
      setOperationResult((await verifyWithPublicKey(usePublicKey, message, base64ToArrayBuffer(signature))) ? "签名有效：消息与公钥匹配" : "签名无效：消息或签名已改变")
    } catch {
      toast.error("验签失败：签名格式不正确")
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Card className="gap-4 p-4 sm:p-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="key-algorithm">算法</Label>
          <select id="key-algorithm" value={algorithm} onChange={(event) => { setAlgorithm(event.target.value as KeyAlgorithm); setKeyPair(null); setPublicPem(""); setPrivatePem(""); setImportedPublicKey(null) }} className="h-10 rounded-md border bg-background px-3 text-sm">
            <option value="ECDSA">ECDSA P-256（签名 / 验签）</option>
            <option value="RSA-OAEP">RSA-OAEP 2048（公钥加密 / 私钥解密）</option>
          </select>
        </div>
        <Button type="button" onClick={generate} disabled={working}>{working ? "生成中…" : "生成新密钥对"}</Button>
        {publicPem && <CopyBox label="公钥 PEM（可安全分享）" value={publicPem} />}
        {keyPair && !privatePem && <Button type="button" variant="outline" onClick={revealPrivate}>显示并导出私钥（需要确认）</Button>}
        {privatePem && <CopyBox label="私钥 PEM（请妥善保管）" value={privatePem} />}
      </Card>

      <Card className="gap-4 p-4 sm:p-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="import-public-key">导入他人的公钥 PEM（可选）</Label>
          <Textarea id="import-public-key" value={importedPublicPem} onChange={(event) => setImportedPublicPem(event.target.value)} placeholder="-----BEGIN PUBLIC KEY-----" spellCheck={false} className="min-h-24 break-all font-mono text-xs" />
          <Button type="button" variant="outline" onClick={importPublic} disabled={!importedPublicPem}>导入公钥</Button>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="key-message">测试消息</Label>
          <Textarea id="key-message" value={message} onChange={(event) => setMessage(event.target.value)} className="min-h-20" />
        </div>
        {algorithm === "RSA-OAEP" ? (
          <>
            <div className="flex flex-wrap gap-2"><Button type="button" onClick={encrypt}>用公钥加密</Button><Button type="button" variant="outline" onClick={decrypt}>用当前私钥解密</Button></div>
            {ciphertext && <CopyBox label="RSA 密文 Base64" value={ciphertext} />}
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-2"><Button type="button" onClick={sign}>用私钥签名</Button><Button type="button" variant="outline" onClick={verify}>用公钥验签</Button></div>
            {signature && <CopyBox label="ECDSA 签名 Base64" value={signature} />}
          </>
        )}
        {operationResult && <div className={cn("rounded-md border px-3 py-2 text-sm", operationResult.includes("有效") || operationResult.includes("匹配") ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300" : "text-muted-foreground")}>{operationResult}</div>}
      </Card>
      <p className="text-xs leading-relaxed text-muted-foreground">PEM 仅是密钥的文本封装，不是密码。RSA-OAEP 适合短消息加密；大文件请使用上面的口令分块加密。ECDSA 私钥签名不提供加密能力。</p>
    </div>
  )
}

export default function CryptoTool() {
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="flex shrink-0 items-center justify-center gap-2">
          <ShieldCheck className="size-5 sm:size-6" />
          <h1 className="text-lg font-bold sm:text-2xl">本地加解密</h1>
          <span className="ml-1 hidden text-xs font-normal text-muted-foreground md:inline">口令加密、密钥对与签名验签，纯浏览器本地处理不上传</span>
        </div>
        <Tabs defaultValue="file" className="w-full">
          <TabsList className="grid h-auto w-full grid-cols-3">
            <TabsTrigger value="file" className="min-h-9 px-1 text-xs sm:text-sm">文件加解密</TabsTrigger>
            <TabsTrigger value="text" className="min-h-9 px-1 text-xs sm:text-sm">文本加解密</TabsTrigger>
            <TabsTrigger value="keys" className="min-h-9 px-1 text-xs sm:text-sm"><KeyRound className="mr-1 size-3.5" />密钥对</TabsTrigger>
          </TabsList>
          <TabsContent value="file"><FileCryptoPanel /></TabsContent>
          <TabsContent value="text"><TextCryptoPanel /></TabsContent>
          <TabsContent value="keys"><KeyPairPanel /></TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
