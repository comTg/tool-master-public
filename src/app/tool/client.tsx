/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";
import { useEffect, useMemo, useState } from "react";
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
  SidebarTrigger
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from "@/components/ui/tooltip_white";
import { LetterText, FileImage, House, Palette, Briefcase, Drill } from "lucide-react";
import Logo from "@/components/shared/Logo";

interface MenuItem {
  title: string;
  url?: string;
  href?: string;
  icon: any;
  items?: { title: string; href: string }[];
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

  useEffect(() => {
    const initOpenStatus = localStorage.getItem("sidebar-open") === "true";
    setOpen(initOpenStatus);
  }, []);

  const handleItemClick = (item: MenuItem) => {
    console.log('handle item click', item);
    router.push(item.url || item.href || "/");
  }

  // 判断是否在工具首页
  const isToolHome = useMemo(() => {
    return pathname !== "/tool";
  }, [pathname]);

  const goToToolHome = () => {
    router.push("/tool");
  }

  const isItemActive = (item: MenuItem) => {
    if (item.items) {
      return item.items.some((subItem) => pathname === subItem.href);
    }
    return item.url === pathname || item.href === pathname;
  };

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
                <SidebarMenu>
                  {sidebarItems.map((item) => (
                    <TooltipProvider delayDuration={300} key={item.title}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <SidebarMenuItem key={item.title} title={item.title}>
                            <SidebarMenuButton
                              asChild
                              isActive={isItemActive(item)}
                            >
                              <div 
                                className="flex items-center gap-2 p-[8px] cursor-pointer"
                                onClick={() => handleItemClick(item)}
                              >
                                <item.icon className="w-4 h-4 shrink-0" />
                                {
                                  open && (
                                    <span className="flex-1">{item.title}</span>
                                  )
                                }
                              </div>
                            </SidebarMenuButton>
                            {
                              item.items && open && (
                                <div className="ml-6 mt-1 space-y-1">
                                  {item.items.map((subItem) => (
                                    <div
                                      key={subItem.href}
                                      className={`cursor-pointer px-2 py-1 rounded-md text-sm ${
                                        pathname === subItem.href
                                          ? "bg-accent text-accent-foreground"
                                          : "hover:bg-accent/50"
                                      }`}
                                      onClick={() => router.push(subItem.href)}
                                    >
                                      {subItem.title}
                                    </div>
                                  ))}
                                </div>
                              )
                            }
                          </SidebarMenuItem>
                        </TooltipTrigger>
                        {
                          !open && (
                            <TooltipContent side="right">
                              {item.title}
                            </TooltipContent>
                          )
                        }
                      </Tooltip>
                    </TooltipProvider>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter />
        </Sidebar>
        <main className="flex-1 flex flex-col bg-[#F9FAFB]">
          <div className="flex items-center gap-2 p-2">
            <SidebarTrigger className="cursor-pointer text-2xl" />
            {isToolHome && <House className="cursor-pointer" onClick={goToToolHome} />}
          </div>
          <div className="flex-1 relative overflow-y-auto">{children}</div>
        </main>
      </SidebarProvider>
    </div>
  )
}

export default DashboardLayout;