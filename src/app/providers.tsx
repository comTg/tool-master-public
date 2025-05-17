"use client";

import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { useEffect, useState } from "react";
import { PageCursor } from "@/components/page-cursor";

export function Providers({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);

  // 确保只在客户端渲染PWA相关组件
  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      enableSystem
      disableTransitionOnChange
      storageKey="tool-master-theme"
    >
      <Toaster />
      {children}
      {mounted && 2 < 1 && <InstallPrompt />}
      <PageCursor />
    </ThemeProvider>
  );
}
