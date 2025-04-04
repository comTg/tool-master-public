import { Images, ALargeSmall, FileJson, QrCode, Code, FileCode2 } from "lucide-react";

import AppItem from "@/components/tool/AppItem";
const ToolApp = [
  {
    title: "Webp Converter",
    description: "Convert Webp to other formats",
    icon: Images,
    href: "/tool/webp-converter",
  },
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
    title: "QR Code Tool",
    description: "Generate and scan QR codes easily",
    icon: QrCode,
    href: "/tool/qr-code",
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

export default function ToolHome() {
  return (
    <div className="container mx-auto p-4">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {ToolApp.map((item) => (
          <AppItem key={item.href} {...item} />
        ))}
      </div>
    </div>
  );
}
