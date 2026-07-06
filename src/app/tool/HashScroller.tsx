"use client";

import { useEffect } from "react";

/**
 * 处理首页锚点(#text/#image/...)平滑滚动的极小 client 岛。
 * 页面主体改为 Server Component 后，滚动逻辑抽到这里；
 * 各分区 <section> 带有 id，直接用 getElementById 定位，无需 ref。
 */
export function HashScroller() {
  useEffect(() => {
    const scrollToHash = () => {
      const hash = window.location.hash.substring(1);
      if (!hash) return;
      document.getElementById(hash)?.scrollIntoView({ behavior: "smooth" });
    };

    // 首次加载时处理 hash
    scrollToHash();
    window.addEventListener("hashchange", scrollToHash);
    return () => window.removeEventListener("hashchange", scrollToHash);
  }, []);

  return null;
}
