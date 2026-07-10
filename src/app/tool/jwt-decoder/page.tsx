"use client"

import { useMemo, useState } from "react"
import { KeyRound, ShieldCheck, ShieldAlert, ShieldQuestion, Copy, Check } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  decodeJwt,
  analyzeClaims,
  verifySignature,
  type VerifyResult,
} from "@/lib/jwt-tool"

// 示例 token：密钥为 your-256-bit-secret，可在下方「签名校验」中验证通过。
const SAMPLE_JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IuW8oOS4iSIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTUxNjIzOTAyMiwiZXhwIjo0MTAyNDQ0ODAwfQ.ObeKV0MizRexcZfd08nuh0vgLaSgiyudvF2h7gJX3as"

const STATUS_STYLE: Record<string, string> = {
  ok: "text-emerald-600 dark:text-emerald-400",
  warn: "text-amber-600 dark:text-amber-400",
  error: "text-destructive",
}

function JsonBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast.success(`已复制 ${label}`)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("复制失败")
    }
  }
  return (
    <Card className="p-4 sm:p-5 gap-2">
      <div className="flex items-center justify-between">
        <Label className="text-muted-foreground">{label}</Label>
        <button
          type="button"
          onClick={copy}
          aria-label={`复制${label}`}
          className="text-muted-foreground hover:text-foreground"
        >
          {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
        </button>
      </div>
      <pre className="rounded-md border bg-muted/30 p-3 text-xs sm:text-sm font-mono whitespace-pre-wrap break-words overflow-x-auto">
        {text}
      </pre>
    </Card>
  )
}

export default function JwtDecoder() {
  const [token, setToken] = useState(SAMPLE_JWT)
  const [secret, setSecret] = useState("")
  const [verify, setVerify] = useState<VerifyResult | null>(null)
  const [verifying, setVerifying] = useState(false)

  const decoded = useMemo(() => decodeJwt(token), [token])
  const claims = useMemo(
    () => (decoded.ok && decoded.payload ? analyzeClaims(decoded.payload) : []),
    [decoded],
  )

  // token 三段配色，便于直观区分 header / payload / signature。
  const coloredParts = useMemo(() => {
    const parts = token.trim().split(".")
    if (parts.length !== 3) return null
    return parts
  }, [token])

  const onVerify = async () => {
    setVerifying(true)
    try {
      setVerify(await verifySignature(decoded, secret))
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="flex flex-col p-2 sm:p-4 md:p-6 gap-3 sm:gap-4 max-w-5xl mx-auto w-full">
        <div className="shrink-0 flex items-center justify-center gap-2">
          <KeyRound className="w-5 h-5 sm:w-6 sm:h-6" />
          <h1 className="text-lg sm:text-2xl font-bold">JWT 解码 / 校验</h1>
          <span className="hidden md:inline text-xs text-muted-foreground font-normal ml-1">
            解析 Header/Payload、标准声明与本地 HMAC 验签，token 不上传
          </span>
        </div>

        {/* token 输入 */}
        <Card className="p-4 sm:p-5 gap-2">
          <div className="flex items-center justify-between">
            <Label className="text-muted-foreground">JWT</Label>
            <Button variant="ghost" size="sm" onClick={() => setToken("")} disabled={!token}>
              清空
            </Button>
          </div>
          <Textarea
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="粘贴 JWT，形如 xxxxx.yyyyy.zzzzz"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="font-mono min-h-24 resize-y break-all"
          />
          {coloredParts && (
            <div className="rounded-md border bg-muted/30 p-3 text-xs sm:text-sm font-mono break-all leading-relaxed">
              <span className="text-rose-600 dark:text-rose-400">{coloredParts[0]}</span>
              <span className="text-muted-foreground">.</span>
              <span className="text-violet-600 dark:text-violet-400">{coloredParts[1]}</span>
              <span className="text-muted-foreground">.</span>
              <span className="text-sky-600 dark:text-sky-400">{coloredParts[2]}</span>
            </div>
          )}
          {!decoded.ok && token.trim() && (
            <div className="flex items-center gap-1.5 text-xs sm:text-sm text-destructive">
              <ShieldAlert className="size-4 shrink-0" />
              {decoded.error}
            </div>
          )}
        </Card>

        {decoded.ok && (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
              <JsonBlock label="Header" text={decoded.headerText ?? ""} />
              <JsonBlock label="Payload" text={decoded.payloadText ?? ""} />
            </div>

            {/* 标准声明解析 */}
            {claims.length > 0 && (
              <Card className="p-4 sm:p-5 gap-2">
                <Label className="text-muted-foreground">声明解析</Label>
                <div className="rounded-lg border overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs sm:text-sm">
                      <tbody>
                        {claims.map((c) => (
                          <tr key={c.key} className="border-b last:border-0">
                            <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                              {c.label}
                              <code className="ml-1.5 font-mono text-[11px] opacity-70">{c.key}</code>
                            </td>
                            <td className="px-3 py-2 font-mono break-all">
                              {c.time ?? String(c.raw)}
                            </td>
                            <td
                              className={cn(
                                "px-3 py-2 whitespace-nowrap text-right",
                                c.status && STATUS_STYLE[c.status],
                              )}
                            >
                              {c.note}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </Card>
            )}

            {/* 验签 */}
            <Card className="p-4 sm:p-5 gap-3">
              <div className="flex items-center gap-2">
                <Label className="text-muted-foreground">签名校验</Label>
                {decoded.alg && (
                  <code className="rounded bg-muted px-1.5 py-0.5 text-xs font-mono">
                    alg: {decoded.alg}
                  </code>
                )}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <Input
                  value={secret}
                  onChange={(e) => {
                    setSecret(e.target.value)
                    setVerify(null)
                  }}
                  placeholder="输入 HMAC 密钥（Secret）进行本地验签"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="font-mono"
                />
                <Button onClick={onVerify} disabled={verifying} className="shrink-0">
                  {verifying ? "校验中…" : "验证签名"}
                </Button>
              </div>
              {verify && (
                <div
                  className={cn(
                    "flex items-center gap-2 rounded-md border px-3 py-2 text-sm",
                    verify.status === "valid" &&
                      "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-400",
                    verify.status === "invalid" &&
                      "border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400",
                    (verify.status === "unsupported" || verify.status === "error") &&
                      "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-400",
                  )}
                >
                  {verify.status === "valid" ? (
                    <ShieldCheck className="size-4 shrink-0" />
                  ) : verify.status === "invalid" ? (
                    <ShieldAlert className="size-4 shrink-0" />
                  ) : (
                    <ShieldQuestion className="size-4 shrink-0" />
                  )}
                  {verify.message}
                </div>
              )}
            </Card>
          </>
        )}

        <p className="shrink-0 text-center text-xs text-muted-foreground">
          提示：解析与验签全程在浏览器本地完成，请勿在不可信页面粘贴生产环境 token。
        </p>
      </div>
    </div>
  )
}
