import { Images, ALargeSmall, FileJson, QrCode, Code, FileCode2 } from "lucide-react";

import AppItem from "@/components/tool/AppItem";
const ToolApp = [
  {
    title: "文本处理",
    id: "text",
    list: [
      {
        title: "Text Converter",
        description: "Convert text to other formats",
        icon: ALargeSmall,
        href: "/tool/text-converter",
      },
      {
        title: "JSON Formatter",
        description: "Format JSON to other formats",
        icon: FileJson,
        href: "/tool/json-formatter",
      },
      {
        title: "Code Runner",
        description: "Write and run JavaScript code in browser",
        icon: Code,
        href: "/tool/code-runner",
      },
      {
        title: "Code Compare",
        description: "Compare two code files",
        icon: FileCode2,
        href: "/tool/code-compare",
      }
    ]
  },
  {
    title: "图片处理",
    id: "image",
    list: [
      {
        title: "Webp Converter",
        description: "Convert Webp to other formats",
        icon: Images,
        href: "/tool/webp-converter",
      },
      {
        title: "QR Code Tool",
        description: "Generate and scan QR codes easily",
        icon: QrCode,
        href: "/tool/qr-code",
      },
    ]
  },

]

export default function ToolHome() {
  return (
    <div className="container mx-auto p-4">
      <div className="grid grid-rows-1 md:grid-rows-2 lg:grid-rows-3 gap-4">
        {ToolApp.map((item) => (
          <div key={item.id} id={item.id}>
            <h2 className="text-lg font-bold mb-4">{item.title}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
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
