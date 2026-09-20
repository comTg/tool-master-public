"use client";

import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { CommandPalette } from "@/components/shared/CommandPalette";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { useEffect } from "react";

export function Providers({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") {
      return;
    }

    if (!("serviceWorker" in navigator)) {
      return;
    }

    let cancelled = false;

    const cleanupDevServiceWorkers = async () => {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        const unregisterResults = await Promise.all(
          registrations.map((registration) => registration.unregister()),
        );

        if ("caches" in window) {
          const cacheKeys = await caches.keys();
          await Promise.all(cacheKeys.map((key) => caches.delete(key)));
        }

        const hasActiveRegistration =
          registrations.length > 0 && unregisterResults.some(Boolean);
        const reloadFlag = "tool-master-dev-sw-cleaned";

        if (
          !cancelled &&
          hasActiveRegistration &&
          !window.sessionStorage.getItem(reloadFlag)
        ) {
          window.sessionStorage.setItem(reloadFlag, "1");
          window.location.reload();
        }
      } catch (error) {
        console.warn("Failed to clean development service workers:", error);
      }
    };

    cleanupDevServiceWorkers();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      storageKey="tool-master-theme"
    >
      <Toaster />
      {children}
      {/* 全局命令面板：自身会判断是否顶层文档，iframe / ?bare=1 里不挂载 */}
      <CommandPalette />
      <InstallPrompt />
    </ThemeProvider>
  );
}
