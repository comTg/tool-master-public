// 首页 Hero 主视觉：徽章 + 标题 + slogan + CTA。
// Server Component（CTA 用 <Link>/锚点，无需客户端交互）。
// 背景由 SkyScene 全局提供（fixed 铺满整页），这里只负责在其上排版：
// 文案一律浅色 + 文字阴影，保证在正午的亮天空与深夜的暗天空上都可读。

import { ArrowRight, ChevronDown } from "lucide-react";
import Link from "next/link";

export default function HomeHero() {
  return (
    <section className="relative flex min-h-[100svh] flex-col items-center justify-center px-4 text-center">
      <div className="mx-auto max-w-[1200px]">
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-xs text-white/85 backdrop-blur">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          20+ 免费在线工具 · 无需登录
        </div>
        <h1 className="text-4xl font-bold tracking-tight text-white [text-shadow:0_2px_24px_rgba(0,0,0,0.45)] md:text-6xl">
          Tool Master
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base text-white/85 [text-shadow:0_1px_12px_rgba(0,0,0,0.5)] md:text-lg">
          开发者的一站式在线工具箱 —— 代码、图片、颜色、文本处理，纯浏览器本地运行，隐私安全。
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/tool"
            className="inline-flex items-center gap-2 rounded-lg bg-white px-6 py-3 text-sm font-medium text-[#0f172a] shadow-lg shadow-black/25 transition hover:opacity-90"
          >
            进入工具 <ArrowRight className="h-4 w-4" />
          </Link>
          <a
            href="#tools"
            // 次要按钮用深色玻璃而非浅色：浅色底在正午的亮蓝天空上会和背景糊成一片，
            // 深色底在白天（亮天空）和夜晚（暗天空）两端都能撑住白字。
            className="inline-flex items-center gap-2 rounded-lg border border-white/35 bg-black/25 px-6 py-3 text-sm font-medium text-white backdrop-blur transition hover:bg-black/40"
          >
            浏览全部
          </a>
        </div>
      </div>

      {/* 首屏被场景占满，工具入口全在折叠线以下，给一个滚动提示 */}
      <a
        href="#tools"
        aria-label="滚动到工具列表"
        className="absolute bottom-7 left-1/2 -translate-x-1/2 text-white/70 transition hover:text-white"
      >
        {/* motion-reduce 必须显式写：Tailwind 的 animate-bounce 不受
            globals.css 里那份 prefers-reduced-motion 名单管辖，
            于是减少动效模式下整页只剩这一枚箭头还在跳 */}
        <ChevronDown className="h-6 w-6 animate-bounce motion-reduce:animate-none" />
      </a>
    </section>
  );
}
