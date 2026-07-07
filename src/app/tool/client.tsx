/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from "@/components/ui/tooltip_white";
import { LetterText, FileImage, House, Palette, Briefcase, Drill } from "lucide-react";
import Link from "next/link";
import Logo from "@/components/shared/Logo";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/shared/ThemeToggle";

interface MenuItem {
  title: string;
  url?: string;
  href?: string;
  icon: any;
  items?: { title: string; href: string }[];
}

// 侧边栏导航项:渲染在 SidebarProvider 内,以便用 useSidebar 在移动端点击后收起抽屉(UI-08)。
// active 高亮由父级用 IntersectionObserver 计算的 activeSection 决定(UI-07)。
function SidebarNav({
  items,
  open,
  activeSection,
}: {
  items: MenuItem[];
  open: boolean;
  activeSection: string | null;
}) {
  const { setOpenMobile, isMobile } = useSidebar();

  const isItemActive = (item: MenuItem) => {
    const id = item.url?.split("#")[1];
    return !!id && id === activeSection;
  };

  return (
    <SidebarMenu>
      {items.map((item) => (
        <TooltipProvider delayDuration={300} key={item.title}>
          <Tooltip>
            <TooltipTrigger asChild>
              <SidebarMenuItem key={item.title} title={item.title}>
                <SidebarMenuButton asChild isActive={isItemActive(item)}>
                  <Link
                    href={item.url || item.href || "/"}
                    className="flex items-center gap-2 p-[8px] cursor-pointer"
                    onClick={() => {
                      if (isMobile) setOpenMobile(false);
                    }}
                  >
                    <item.icon className="w-4 h-4 shrink-0" />
                    {open && <span className="flex-1">{item.title}</span>}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </TooltipTrigger>
            {!open && <TooltipContent side="right">{item.title}</TooltipContent>}
          </Tooltip>
        </TooltipProvider>
      ))}
    </SidebarMenu>
  );
}


const DashboardLayout = ({ children }: { children: React.ReactNode }) => {
  const sidebarItems: MenuItem[] = [
    {
      title: "文本处理",
      url: "/tool/#text",
      icon: LetterText
    },
    {
      title: "图片处理",
      url: "/tool/#image",
      icon: FileImage 
    },
    {
      title: "颜色处理",
      url: "/tool/#color",
      icon: Palette
    },
    {
      title: "项目工具",
      url: "/tool/#project",
      icon: Briefcase
    },
    {
      title: "其他工具",
      url: "/tool/#other",
      icon: Drill
    }
  ]

  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(true);
  const [collapsible, setCollapsible] = useState<"offcanvas" | "icon" | "none">(
    "icon"
  );
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const initOpenStatus = localStorage.getItem("sidebar-open") === "true";
    setOpen(initOpenStatus);
  }, []);

  // UI-07:用 IntersectionObserver 观察首页各分区,滚动/切换时高亮对应侧边栏项
  // (原逻辑用带 #hash 的 url 比无 hash 的 pathname,恒不匹配)。
  useEffect(() => {
    if (pathname !== "/tool") {
      setActiveSection(null);
      return;
    }
    const ids = sidebarItems
      .map((i) => i.url?.split("#")[1])
      .filter((id): id is string => Boolean(id));
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) setActiveSection(visible[0].target.id);
      },
      { root: scrollRef.current, rootMargin: "0px 0px -70% 0px", threshold: 0 },
    );
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
    // sidebarItems 内容恒定,仅需随 pathname 重新绑定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // 是否显示「返回工具首页」按钮：不在工具首页时显示
  const showHomeButton = useMemo(() => {
    return pathname !== "/tool";
  }, [pathname]);

  const goToToolHome = () => {
    router.push("/tool");
  }

  const handleSidebarOpenChange = (open: boolean) => {
    setOpen(open);
    window.localStorage.setItem("sidebar-open", open.toString());
  }

  useEffect(() => {
    setCollapsible("icon");
  }, [pathname])

  return (
    <div className="flex h-screen bg-background">
      <SidebarProvider open={open} onOpenChange={handleSidebarOpenChange}>
        <Sidebar collapsible={collapsible}>
          <SidebarHeader>
          <div className="w-full justify-center flex">
            <Logo className="cursor-pointer"
                size={40}
                onClick={() => router.push("/")}
              />
            </div>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarNav items={sidebarItems} open={open} activeSection={activeSection} />
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter />
        </Sidebar>
        <main className="flex-1 flex flex-col bg-background">
          <div className="flex items-center gap-2 p-2">
            <SidebarTrigger className="cursor-pointer text-2xl" />
            {showHomeButton && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="返回工具首页"
                className="size-7"
                onClick={goToToolHome}
              >
                <House className="size-6" />
              </Button>
            )}
            <ThemeToggle className="ml-auto" />
          </div>
          <div ref={scrollRef} className="flex-1 relative overflow-y-auto">{children}</div>
        </main>
      </SidebarProvider>
    </div>
  )
}

export default DashboardLayout;