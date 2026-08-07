import HomeHeader from "@/components/home/HomeHeader";
import HomeHero from "@/components/home/HomeHero";
import HomeTools from "@/components/home/HomeTools";
import HomeFeatures from "@/components/home/HomeFeatures";
import HomeFooter from "@/components/home/HomeFooter";
import RecentTools from "@/components/tool/RecentTools";
import { PageCursor } from "@/components/page-cursor";

export default function Home() {
  return (
    <div className="relative min-h-screen bg-gradient-to-b from-[#f8f9fb] to-white dark:from-gray-900 dark:to-gray-800">
      <HomeHeader />
      <main>
        <HomeHero />
        {/* 最近使用：无记录时自身不渲染，不占位 */}
        <RecentTools
          className="mx-auto max-w-[1200px] px-4 pt-12"
          headingClassName="text-2xl font-bold"
        />
        <HomeTools />
        <HomeFeatures />
      </main>
      <HomeFooter />
      <PageCursor />
    </div>
  );
}
