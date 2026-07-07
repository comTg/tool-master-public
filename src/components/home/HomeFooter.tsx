// 首页页脚：Logo + 版权。Server Component（Logo 自身为 client，可被服务端组件渲染）。
import Logo from "@/components/shared/Logo";

export default function HomeFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-[1200px] flex-col items-center justify-between gap-4 px-4 py-8 md:flex-row">
        <div className="flex items-center gap-2">
          <Logo size={24} />
          <span className="font-semibold">Tool Master</span>
        </div>
        <p className="text-sm text-muted-foreground">
          © {year} Tool Master · 开发者的一站式工具箱
        </p>
      </div>
    </footer>
  );
}
