"use client";

import { Images, ALargeSmall, FileJson, QrCode, Code, FileCode2, Palette, Brush } from "lucide-react";

import AppItem from "@/components/tool/AppItem";
const ToolApp = [
  {
    title: "文本处理",
    id: "text",
    list: [
      {
        title: "代码运行",
        description: "支持JavaScript代码运行",
        icon: Code,
        href: "/tool/code-runner",
        bgColor: "bg-indigo-50",
        iconColor: "text-indigo-600"
      },
      {
        title: "文本编解码",
        description: "支持文本Base64, URL编解码等",
        icon: ALargeSmall,
        href: "/tool/text-converter",
        bgColor: "bg-purple-50",
        iconColor: "text-purple-600"
      },
      {
        title: "JSON格式化",
        description: "支持JSON格式化，JSON压缩，JSON美化等",
        icon: FileJson,
        href: "/tool/json-formatter",
        bgColor: "bg-amber-50",
        iconColor: "text-amber-600"
      },
      {
        title: "文本比较",
        description: "支持文本比较，文本差异等",
        icon: FileCode2,
        href: "/tool/text-compare",
        bgColor: "bg-emerald-50",
        iconColor: "text-emerald-600"
      }
    ]
  },
  {
    title: "图片处理",
    id: "image",
    list: [
      {
        title: "Webp转换",
        description: "支持Webp转换为Gif,Jpg,Png等格式",
        icon: Images,
        href: "/tool/webp-converter",
        bgColor: "bg-rose-50",
        iconColor: "text-rose-600"
      },
      {
        title: "二维码工具",
        description: "支持二维码生成，二维码解码等",
        icon: QrCode,
        href: "/tool/qr-code",
        bgColor: "bg-sky-50",
        iconColor: "text-sky-600"
      },
    ]
  },
  {
    title: "颜色处理",
    id: "color",
    list: [
      {
        title: "颜色转换",
        description: "支持颜色转换为RGB, HEX, HSL, HSV等格式",
        icon: Palette,
        href: "/tool/color-converter",
        bgColor: "bg-pink-50",
        iconColor: "text-pink-600"
      }
    ]
  },
  {
    title: "文档工具",
    id: "document",
    list: [
      {
        title: "白板 & 画板",
        description: "支持白板 & 画板",
        icon: Brush,
        href: "/tool/whiteboard",
        bgColor: "bg-green-50",
        iconColor: "text-green-600"
      }
    ]
  }
]

export default function ToolHome() {
  return (
    <div className="mx-auto p-6">
      <div className="flex flex-col gap-4">
        {ToolApp.map((item) => (
          <div key={item.id} id={item.id}>
            <h2 className="text-lg font-bold mb-4">{item.title}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {item.list.map((app) => (
                <AppItem key={app.href} {...app} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
