import HomeFeatures from "@/components/home/HomeFeatures";
import HomeFooter from "@/components/home/HomeFooter";
import HomeHeader from "@/components/home/HomeHeader";
import HomeHero from "@/components/home/HomeHero";
import HomeTools from "@/components/home/HomeTools";
import SkyScene from "@/components/home/client/SkyScene";
import { PageCursor } from "@/components/page-cursor";
import FavoriteTools from "@/components/tool/FavoriteTools";
import RecentTools from "@/components/tool/RecentTools";

export default function Home() {
  return (
    // sky-surface：重定义主题 token，让首页内所有复用组件自动切换到
    // 「浅色文字 + 玻璃卡片」（见 globals.css 末尾）。作用域仅限首页，工具页不受影响。
    <div className="sky-surface relative min-h-screen bg-[#0a1020]">
      <SkyScene />

      {/* 内容层压在 fixed 场景之上 */}
      <div className="relative z-10">
        <HomeHeader />
        <main>
          <HomeHero />

          {/* 内容区：半透明深色底，让场景透出来同时保证卡片可读。
              顶部 24 行的渐变负责从 Hero 平滑过渡，不留硬边。 */}
          <div className="relative">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 -top-24 h-24 bg-gradient-to-b from-transparent to-[#040a16]/[0.78]"
            />
            <div className="bg-[#040a16]/[0.78]">
              {/* 收藏与最近使用：无记录时各自不渲染，不占位 */}
              <FavoriteTools className="mx-auto max-w-[1200px] px-4 pt-12" headingClassName="text-2xl font-bold" />
              <RecentTools className="mx-auto max-w-[1200px] px-4 pt-12" headingClassName="text-2xl font-bold" />
              <HomeTools />
              <HomeFeatures />
            </div>
          </div>
        </main>
        <div className="bg-[#040a16]/[0.78]">
          <HomeFooter />
        </div>
      </div>

      <PageCursor />
    </div>
  );
}
