// 首页 Hero 主视觉：徽章 + 标题 + slogan + CTA。
// Server Component（CTA 用 <Link>/锚点，无需客户端交互）；装饰背景复用现成的 ScrollBackground。
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import ScrollBackground from "./client/ScrollBackground";

export default function HomeHero() {
  return (
    <section className="relative overflow-hidden">
      <ScrollBackground />
      <div className="mx-auto max-w-[1200px] px-4 pt-32 pb-16 text-center md:pt-40 md:pb-24">
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1 text-xs text-muted-foreground backdrop-blur">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          20+ 免费在线工具 · 无需登录
        </div>
        <h1 className="bg-gradient-to-r from-foreground to-foreground/60 bg-clip-text text-4xl font-bold tracking-tight text-transparent md:text-6xl">
          Tool Master
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base text-muted-foreground md:text-lg">
          开发者的一站式在线工具箱 —— 代码、图片、颜色、文本处理，纯浏览器本地运行，隐私安全。
        </p>
        <div className="mt-8 flex items-center justify-center gap-3">
          <Link
            href="/tool"
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-6 py-3 text-sm font-medium text-white shadow-lg shadow-primary/20 transition hover:opacity-90"
          >
            进入工具 <ArrowRight className="h-4 w-4" />
          </Link>
          <a
            href="#tools"
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-6 py-3 text-sm font-medium transition hover:bg-muted"
          >
            浏览全部
          </a>
        </div>
      </div>
    </section>
  );
}
