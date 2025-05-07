import {
  Images,
  ALargeSmall,
  FileJson,
  QrCode,
  Code,
  FileCode2,
  Palette,
  Brush,
  ListTodo,
  Keyboard,
  Spline,
  User,
  MapPinned,
} from "lucide-react";

export const ToolApp = [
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
        iconColor: "text-indigo-600",
      },
      {
        title: "文本编解码",
        description: "支持文本Base64, URL编解码等",
        icon: ALargeSmall,
        href: "/tool/text-converter",
        bgColor: "bg-purple-50",
        iconColor: "text-purple-600",
      },
      {
        title: "JSON格式化",
        description: "支持JSON格式化，JSON压缩，JSON美化等",
        icon: FileJson,
        href: "/tool/json-formatter",
        bgColor: "bg-amber-50",
        iconColor: "text-amber-600",
      },
      {
        title: "文本比较",
        description: "支持文本比较，文本差异等",
        icon: FileCode2,
        href: "/tool/text-compare",
        bgColor: "bg-emerald-50",
        iconColor: "text-emerald-600",
      },
    ],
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
        iconColor: "text-rose-600",
      },
      {
        title: "二维码工具",
        description: "支持二维码生成，二维码解码等",
        icon: QrCode,
        href: "/tool/qr-code",
        bgColor: "bg-sky-50",
        iconColor: "text-sky-600",
      },
      {
        title: "SVG与PNG转换",
        description: "支持SVG与PNG转换",
        icon: Images,
        href: "/tool/svg-png-converter",
        bgColor: "bg-indigo-50",
        iconColor: "text-indigo-600",
      }
    ],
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
        iconColor: "text-pink-600",
      },
    ],
  },
  {
    title: "项目工具",
    id: "project",
    list: [
      {
        title: "白板 & 画板",
        description: "支持白板 & 画板",
        icon: Brush,
        href: "/tool/whiteboard",
        bgColor: "bg-green-50",
        iconColor: "text-green-600",
      },
      {
        title: "任务看板",
        description: "支持对任务进行管理",
        icon: ListTodo,
        href: "/tool/kanban",
        bgColor: "bg-blue-50",
        iconColor: "text-blue-600",
      },
    ],
  },
  {
    title: "其他工具",
    id: "other",
    list: [
      {
        title: "键盘测试",
        description: "支持键盘测试",
        icon: Keyboard,
        href: "/tool/keyboard-tester",
        bgColor: "bg-red-50",
        iconColor: "text-red-600",
      },
      {
        title: "SVG 路径生成",
        description: "支持通过拖拽生成SVG路径",
        icon: Spline,
        href: "/tool/svg-path-generator",
        bgColor: "bg-orange-50",
        iconColor: "text-orange-600",
      },
      {
        title: "丑丑头像生成",
        description: "支持生成丑丑头像",
        icon: User,
        href: "/tool/ugly-avatar-generator",
        bgColor: "bg-purple-50",
        iconColor: "text-purple-600",
      },
      {
        title: "地图展示",
        description: "支持地图展示",
        icon: MapPinned,
        href: "/tool/map",
        bgColor: "bg-blue-50",
        iconColor: "text-blue-600",
      },
    ],
  },
];

export default ToolApp;
