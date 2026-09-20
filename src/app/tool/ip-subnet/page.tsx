"use client"

import { useState } from "react"
import { Check, Network } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  analyzeCidr,
  containsIp,
  formatCidr,
  formatIp,
  integerRangeText,
  mergeCidrs,
  splitCidr,
  splitCidrByCount,
  type CidrBlock,
  type SubnetInfo,
} from "@/lib/ip-subnet"

function ErrorText({ message }: { message: string | null }) {
  return message ? <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{message}</div> : null
}

function ResultRow({ label, value }: { label: string; value: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(`已复制${label}`)
    } catch {
      toast.error("复制失败")
    }
  }
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 border-b py-2 last:border-0">
      <span className="shrink-0 text-xs text-muted-foreground sm:text-sm">{label}</span>
      <div className="flex min-w-0 items-center gap-1.5">
        <code className="break-all text-right text-xs sm:text-sm">{value}</code>
        <button type="button" onClick={copy} aria-label={`复制${label}`} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Check className="size-3.5" /></button>
      </div>
    </div>
  )
}

function CidrSummary({ info }: { info: SubnetInfo }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-x-5 sm:grid-cols-2">
      <ResultRow label="规范 CIDR" value={formatCidr(info.cidr)} />
      <ResultRow label="网络地址" value={formatIp(info.network)} />
      <ResultRow label="掩码" value={formatIp(info.netmask)} />
      {info.wildcardMask && <ResultRow label="通配符掩码" value={formatIp(info.wildcardMask)} />}
      <ResultRow label="最后地址" value={formatIp(info.lastAddress)} />
      <ResultRow label="可用主机起点" value={formatIp(info.firstHost)} />
      <ResultRow label="可用主机终点" value={formatIp(info.lastHost)} />
      <ResultRow label="可用主机数" value={info.hostCount.toString()} />
      <ResultRow label="地址总数" value={info.totalCount.toString()} />
      <ResultRow label="整数范围" value={integerRangeText(info)} />
    </div>
  )
}

function AnalyzeSection() {
  const [value, setValue] = useState("192.168.1.0/24")
  const [info, setInfo] = useState<SubnetInfo | null>(() => analyzeCidr("192.168.1.0/24"))
  const [error, setError] = useState<string | null>(null)
  const run = () => {
    try { setInfo(analyzeCidr(value)); setError(null) } catch (e) { setInfo(null); setError(e instanceof Error ? e.message : "解析失败") }
  }
  return (
    <Card className="gap-4 p-4 sm:p-5">
      <div><h2 className="font-semibold">单段解析</h2><p className="text-xs text-muted-foreground">输入 IPv4 / IPv6 CIDR，输出网络地址、掩码、范围与主机数。</p></div>
      <div className="flex flex-col gap-2 sm:flex-row"><Input value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") run() }} placeholder="192.168.1.0/24 或 2001:db8::/48" className="font-mono" /><Button type="button" onClick={run} className="w-full sm:w-auto">解析</Button></div>
      <ErrorText message={error} />
      {info && <CidrSummary info={info} />}
    </Card>
  )
}

function SplitSection() {
  const [value, setValue] = useState("192.168.1.0/24")
  const [targetPrefix, setTargetPrefix] = useState("26")
  const [count, setCount] = useState("4")
  const [mode, setMode] = useState<"prefix" | "count">("prefix")
  const [results, setResults] = useState<CidrBlock[]>([])
  const [error, setError] = useState<string | null>(null)
  const run = () => {
    try {
      const list = mode === "prefix" ? splitCidr(value, Number(targetPrefix)) : splitCidrByCount(value, Number(count))
      setResults(list); setError(null)
    } catch (e) { setResults([]); setError(e instanceof Error ? e.message : "切分失败") }
  }
  return (
    <Card className="gap-4 p-4 sm:p-5">
      <div><h2 className="font-semibold">子网划分</h2><p className="text-xs text-muted-foreground">按目标前缀或 2 的幂次数量切分，最多展示 4096 个结果。</p></div>
      <div className="flex flex-wrap gap-2"><Button type="button" variant={mode === "prefix" ? "default" : "outline"} onClick={() => setMode("prefix")}>目标前缀</Button><Button type="button" variant={mode === "count" ? "default" : "outline"} onClick={() => setMode("count")}>子网数量</Button></div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_160px]"><div className="flex flex-col gap-1.5"><Label htmlFor="split-cidr">源 CIDR</Label><Input id="split-cidr" value={value} onChange={(e) => setValue(e.target.value)} className="font-mono" /></div><div className="flex flex-col gap-1.5"><Label htmlFor="split-number">{mode === "prefix" ? "目标前缀" : "数量（2 的幂）"}</Label><Input id="split-number" type="number" inputMode="numeric" min={0} value={mode === "prefix" ? targetPrefix : count} onChange={(e) => mode === "prefix" ? setTargetPrefix(e.target.value) : setCount(e.target.value)} /></div></div>
      <Button type="button" onClick={run}>生成子网</Button>
      <ErrorText message={error} />
      {results.length > 0 && <div className="flex flex-col gap-2"><div className="text-xs text-muted-foreground">共 {results.length} 个子网</div><div className="max-h-72 overflow-y-auto rounded-md border p-2 font-mono text-xs">{results.map((item) => <div key={formatCidr(item)} className="border-b py-1.5 last:border-0">{formatCidr(item)}</div>)}</div></div>}
    </Card>
  )
}

function MembershipSection() {
  const [cidr, setCidr] = useState("10.0.0.0/8")
  const [ip, setIp] = useState("10.12.3.4")
  const [result, setResult] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = () => { try { setResult(containsIp(cidr, ip)); setError(null) } catch (e) { setResult(null); setError(e instanceof Error ? e.message : "匹配失败") } }
  return (
    <Card className="gap-4 p-4 sm:p-5">
      <div><h2 className="font-semibold">归属匹配</h2><p className="text-xs text-muted-foreground">判断一个 IP 是否落在指定网段内，IPv4 与 IPv6 不跨版本匹配。</p></div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><div className="flex flex-col gap-1.5"><Label htmlFor="membership-cidr">网段 CIDR</Label><Input id="membership-cidr" value={cidr} onChange={(e) => setCidr(e.target.value)} className="font-mono" /></div><div className="flex flex-col gap-1.5"><Label htmlFor="membership-ip">待匹配 IP</Label><Input id="membership-ip" value={ip} onChange={(e) => setIp(e.target.value)} className="font-mono" /></div></div>
      <Button type="button" onClick={run}>检查归属</Button>
      <ErrorText message={error} />
      {result !== null && <div className={`rounded-md border px-3 py-2 text-sm ${result ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300" : "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300"}`}>{ip} {result ? "属于" : "不属于"} {cidr}</div>}
    </Card>
  )
}

function MergeSection() {
  const [value, setValue] = useState("192.168.0.0/25\n192.168.0.128/25\n10.0.0.0/8")
  const [results, setResults] = useState<CidrBlock[]>([])
  const [error, setError] = useState<string | null>(null)
  const run = () => { try { setResults(mergeCidrs(value.split(/[\n,]+/).map((item) => item.trim()).filter(Boolean))); setError(null) } catch (e) { setResults([]); setError(e instanceof Error ? e.message : "合并失败") } }
  return (
    <Card className="gap-4 p-4 sm:p-5">
      <div><h2 className="font-semibold">批量合并</h2><p className="text-xs text-muted-foreground">每行一个 CIDR；会去重、移除被父网段覆盖的子网，并折叠相邻兄弟网段。</p></div>
      <Textarea value={value} onChange={(e) => setValue(e.target.value)} placeholder="每行一个 CIDR" spellCheck={false} className="min-h-28 font-mono text-xs" />
      <Button type="button" onClick={run}>合并去重</Button>
      <ErrorText message={error} />
      {results.length > 0 && <div className="rounded-md border p-3 font-mono text-xs">{results.map((item) => <div key={formatCidr(item)} className="border-b py-1.5 last:border-0">{formatCidr(item)}</div>)}</div>}
    </Card>
  )
}

export default function IpSubnet() {
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="flex shrink-0 items-center justify-center gap-2"><Network className="size-5 sm:size-6" /><h1 className="text-lg font-bold sm:text-2xl">IP / 子网计算器</h1><span className="ml-1 hidden text-xs font-normal text-muted-foreground md:inline">IPv4 / IPv6、CIDR、子网划分与合并，纯浏览器本地计算不上传</span></div>
        <AnalyzeSection />
        <SplitSection />
        <MembershipSection />
        <MergeSection />
      </div>
    </div>
  )
}
