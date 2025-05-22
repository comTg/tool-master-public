import HomeHeader from "@/components/home/HomeHeader";
import { PageCursor } from "@/components/page-cursor";
export default function Home() {
  return (
    <div className="releative bg-gradient-to-b from-[#f8f9fb] to-white dark:from-gray-900 dark:to-gray-800">
      <HomeHeader />
      <PageCursor />
    </div>
  );
}
