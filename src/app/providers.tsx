"use client";

import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { useEffect, useState } from "react";

export function Providers({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);

  // 确保只在客户端渲染PWA相关组件
  useEffect(() => {
    setMounted(true);
  }, []);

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
      defaultTheme="light"
      enableSystem
      disableTransitionOnChange
      storageKey="tool-master-theme"
    >
      <Toaster />
      {children}
      {mounted && 2 < 1 && <InstallPrompt />}
    </ThemeProvider>
  );
}
