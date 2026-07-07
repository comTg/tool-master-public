"use client"

import { useState, useEffect, useMemo, useCallback } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Globe, Plus, X, Sun, Moon, Check } from "lucide-react"
import { toast } from "sonner"

// 常用城市与时区
interface CityTz {
  id: string // IANA 时区
  city: string // 中文城市名
  country: string // 国家 / 地区
}

const CITIES: CityTz[] = [
  { id: "Asia/Shanghai", city: "北京 / 上海", country: "中国" },
  { id: "Asia/Hong_Kong", city: "香港", country: "中国" },
  { id: "Asia/Taipei", city: "台北", country: "中国" },
  { id: "Asia/Tokyo", city: "东京", country: "日本" },
  { id: "Asia/Seoul", city: "首尔", country: "韩国" },
  { id: "Asia/Singapore", city: "新加坡", country: "新加坡" },
  { id: "Asia/Bangkok", city: "曼谷", country: "泰国" },
  { id: "Asia/Kolkata", city: "新德里", country: "印度" },
  { id: "Asia/Dubai", city: "迪拜", country: "阿联酋" },
  { id: "Asia/Jakarta", city: "雅加达", country: "印尼" },
  { id: "Australia/Sydney", city: "悉尼", country: "澳大利亚" },
  { id: "Australia/Perth", city: "珀斯", country: "澳大利亚" },
  { id: "Pacific/Auckland", city: "奥克兰", country: "新西兰" },
  { id: "Europe/London", city: "伦敦", country: "英国" },
  { id: "Europe/Paris", city: "巴黎", country: "法国" },
  { id: "Europe/Berlin", city: "柏林", country: "德国" },
  { id: "Europe/Moscow", city: "莫斯科", country: "俄罗斯" },
  { id: "Europe/Istanbul", city: "伊斯坦布尔", country: "土耳其" },
  { id: "Europe/Zurich", city: "苏黎世", country: "瑞士" },
  { id: "Africa/Cairo", city: "开罗", country: "埃及" },
  { id: "Africa/Johannesburg", city: "约翰内斯堡", country: "南非" },
  { id: "America/New_York", city: "纽约", country: "美国" },
  { id: "America/Chicago", city: "芝加哥", country: "美国" },
  { id: "America/Denver", city: "丹佛", country: "美国" },
  { id: "America/Los_Angeles", city: "洛杉矶", country: "美国" },
  { id: "America/Anchorage", city: "安克雷奇", country: "美国" },
  { id: "America/Sao_Paulo", city: "圣保罗", country: "巴西" },
  { id: "America/Mexico_City", city: "墨西哥城", country: "墨西哥" },
  { id: "America/Toronto", city: "多伦多", country: "加拿大" },
  { id: "Pacific/Honolulu", city: "檀香山", country: "美国" },
]

const STORAGE_KEY = "world-clock-cities"
const DEFAULT_IDS = ["Asia/Shanghai", "Asia/Tokyo", "Europe/London", "America/New_York"]

// 获取某时区当前的时间部件
function getZoneParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("zh-CN", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  })
  const parts = fmt.formatToParts(date)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ""
  const hour = parseInt(get("hour"), 10)
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    weekday: get("weekday"),
    time: `${get("hour")}:${get("minute")}:${get("second")}`,
    hour,
    isDay: hour >= 6 && hour < 18,
  }
}

// 计算相对本地时区的偏移（小时），基于同一时刻两地的挂钟时间差
function getOffsetLabel(date: Date, timeZone: string) {
  const tzTime = new Date(date.toLocaleString("en-US", { timeZone }))
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone
  const localTime = new Date(date.toLocaleString("en-US", { timeZone: localTz }))
  const diffHours = Math.round((tzTime.getTime() - localTime.getTime()) / 3600000)
  if (diffHours === 0) return "与本地相同"
  const sign = diffHours > 0 ? "+" : "-"
  return `本地 ${sign}${Math.abs(diffHours)} 小时`
}

function ClockCard({
  city,
  now,
  onRemove,
}: {
  city: CityTz
  now: Date
  onRemove: () => void
}) {
  const parts = useMemo(() => getZoneParts(now, city.id), [now, city.id])
  const offset = useMemo(() => getOffsetLabel(now, city.id), [now, city.id])

  return (
    <Card className="relative p-5 flex flex-col gap-3 overflow-hidden group">
      <button
        onClick={onRemove}
        aria-label={`移除 ${city.city}`}
        className="absolute top-2 right-2 h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-muted transition-opacity"
      >
        <X size={15} />
      </button>

      <div className="flex items-center gap-2">
        {parts.isDay ? (
          <Sun size={16} className="text-amber-500" />
        ) : (
          <Moon size={16} className="text-indigo-400" />
        )}
        <div className="flex flex-col">
          <span className="font-semibold leading-tight">{city.city}</span>
          <span className="text-xs text-muted-foreground">{city.country}</span>
        </div>
      </div>

      <div className="text-4xl font-mono font-bold tracking-tight tabular-nums">
        {parts.time}
      </div>

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>
          {parts.date} {parts.weekday}
        </span>
        <span className="px-2 py-0.5 rounded-full bg-muted">{offset}</span>
      </div>
    </Card>
  )
}

export default function WorldClock() {
  const [now, setNow] = useState<Date>(new Date())
  const [selectedIds, setSelectedIds] = useState<string[]>(DEFAULT_IDS)
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)

  // 读取本地存储
  useEffect(() => {
    setMounted(true)
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved) {
        const ids = JSON.parse(saved) as string[]
        if (Array.isArray(ids) && ids.length > 0) {
          setSelectedIds(ids.filter((id) => CITIES.some((c) => c.id === id)))
        }
      }
    } catch {
      /* 忽略解析错误，使用默认值 */
    }
  }, [])

  // 每秒更新
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])

  // 持久化
  useEffect(() => {
    if (!mounted) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(selectedIds))
    } catch {
      /* 存储不可用时静默忽略 */
    }
  }, [selectedIds, mounted])

  const selectedCities = useMemo(
    () =>
      selectedIds
        .map((id) => CITIES.find((c) => c.id === id))
        .filter((c): c is CityTz => Boolean(c)),
    [selectedIds]
  )

  const toggleCity = useCallback((id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id)
      }
      return [...prev, id]
    })
  }, [])

  const removeCity = useCallback((id: string) => {
    setSelectedIds((prev) => prev.filter((x) => x !== id))
  }, [])

  const localZone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    []
  )

  return (
    <div className="mx-auto p-6 py-8 px-4 max-w-5xl">
      <h1 className="text-3xl font-bold mb-2 text-center flex items-center justify-center gap-3">
        <Globe className="w-8 h-8" />
        世界时间
      </h1>
      <p className="text-center text-sm text-muted-foreground mb-8">
        实时查看全球各地当前时间 · 本地时区：{mounted ? localZone : "…"}
      </p>

      <div className="flex justify-center mb-6">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="gap-2">
              <Plus size={16} />
              添加城市
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-0" align="center">
            <Command>
              <CommandInput placeholder="搜索城市或国家…" />
              <CommandList>
                <CommandEmpty>未找到匹配的城市</CommandEmpty>
                <CommandGroup>
                  {CITIES.map((c) => {
                    const active = selectedIds.includes(c.id)
                    return (
                      <CommandItem
                        key={c.id}
                        value={`${c.city} ${c.country} ${c.id}`}
                        onSelect={() => {
                          toggleCity(c.id)
                          if (!active) {
                            toast.success(`已添加 ${c.city}`)
                          }
                        }}
                        className="flex items-center justify-between"
                      >
                        <span>
                          {c.city}
                          <span className="ml-2 text-xs text-muted-foreground">
                            {c.country}
                          </span>
                        </span>
                        {active && <Check size={15} className="text-primary" />}
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>

      {selectedCities.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {selectedCities.map((c) => (
            <ClockCard
              key={c.id}
              city={c}
              now={now}
              onRemove={() => removeCity(c.id)}
            />
          ))}
        </div>
      ) : (
        <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">
          还没有添加城市，点击「添加城市」开始吧
        </div>
      )}
    </div>
  )
}
