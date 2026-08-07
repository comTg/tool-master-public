// 工具首页:Server Component，直接在服务端渲染 ToolApp,
// 首屏 HTML 即包含各工具标题/链接(利于 FCP/LCP 与 SEO)。
// 交互部分抽到极小 client 岛:HashScroller(锚点滚动);iframe 弹窗由 AppItem 内部委托 IframeLauncher。
import ToolApp from "@/data/tools";
import AppItem from "@/components/tool/AppItem";
import RecentTools from "@/components/tool/RecentTools";
import { HashScroller } from "./HashScroller";

export default function ToolHome() {
  return (
    <div className="mx-auto p-6">
      <HashScroller />
      {/* 最近使用（无记录时自身不渲染） */}
      <RecentTools className="mb-8" />
      <div className="flex flex-col gap-4">
        {ToolApp.map((item) => (
          <section key={item.id} id={item.id} className="rounded-xl mb-4">
            <h2 className="text-lg font-bold mb-4">{item.title}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {item.list.map((app) => (
                <AppItem key={app.href} {...app} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
