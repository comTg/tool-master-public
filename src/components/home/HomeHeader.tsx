"use client";

import ScrollHeader from "./client/ScrollHeader";
import Logo from "@/components/shared/Logo";
import GoDashboard from "./GoDashboard";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/shared/ThemeToggle";

export default function HomeHeader() {
  return (
    <>
      <ScrollHeader>
        <div className="mx-auto max-w-[1200px] px-4">
          <div className="flex items-center justify-between h-16">
            <div 
              className="flex items-center gap-2 cursor-pointer"
              onClick={() => (window.location.href = "/")}
            >
              <Logo size={32} />
              <span className="text-[24px] font-bold">Tool Master</span>
            </div>

            <div className="flex items-center gap-2 md:gap-4">
              <ThemeToggle />
              <div className="hidden md:flex items-center gap-4">
                <GoDashboard type="tool">
                  <Button
                    type="submit"
                    // 首页在 .sky-surface 作用域内，--primary 是浅天蓝，
                    // 文字必须用 primary-foreground（深色）而非 text-white，否则看不见。
                    className="bg-primary cursor-pointer hover:opacity-90 text-primary-foreground h-8 text-sm px-4"
                  >
                    Tools
                  </Button>
                </GoDashboard>
              </div>
            </div>
          </div>
        </div>
      </ScrollHeader>
    </>
  );
}