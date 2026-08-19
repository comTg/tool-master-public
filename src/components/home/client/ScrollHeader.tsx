"use client";
import { useScroll } from "framer-motion";
import { useEffect, useState } from "react";

interface ScrollHeaderProps {
  children: React.ReactNode;
}

export default function ScrollHeader({ children }: ScrollHeaderProps) {
  const { scrollY } = useScroll();
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    const unsubscribe = scrollY.on("change", (latest) => {
      setIsScrolled(latest > 0);
    });

    return () => {
      unsubscribe();
    };
  }, [scrollY]);

  return (
    <header
      // 首页背景是天空场景，不能用 bg-background/80：该 token 在 .sky-surface 里
      // 本身就带 55% 透明度，再乘 80% 只剩 44%，工具卡片会直接从 Logo 文字后穿出来。
      // 这里给一个明确的深色玻璃底。
      className={`fixed top-0 left-0 w-full z-50 transition-colors duration-200 ${
        isScrolled ? "bg-[#040a16]/85 backdrop-blur" : "bg-transparent"
      }`}
    >
      {children}
    </header>
  );
}
