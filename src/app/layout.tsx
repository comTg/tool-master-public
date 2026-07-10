import type { Metadata, Viewport } from "next";
import { SpeedInsights } from "@vercel/speed-insights/next"
import Document from "@/components/Document";
import { Providers } from "@/app/providers";
import NextTopLoader from "nextjs-toploader";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tools Master",
  description: "功能强大的工具集合应用",
  applicationName: "Tools Master",
  manifest: "/manifest.json",
  keywords: ["next.js", "tools", "pwa", "工具集合"],
  authors: [
    {
      name: "Tools Master Team",
    },
  ],
  icons: [
    { rel: "apple-touch-icon", url: "/icons/icon-192x192.png" },
    { rel: "icon", url: "/favicon.ico", type: "image/x-icon" },
  ],
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Tools Master",
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  minimumScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#000000",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <Document>
      <NextTopLoader 
        color="#2299DD"
        initialPosition={0.08}
        crawlSpeed={200}
        height={3}
        crawl={true}
        showSpinner={false}
        easing="ease"
        speed={200}
        shadow="0 0 10px #2299DD,0 0 5px #2299DD"
      />
      <Providers>{children}</Providers>
      <SpeedInsights />
    </Document>
  )
}
