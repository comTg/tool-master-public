// Server Component:卡片视觉在服务端渲染(图标在此渲染，不跨 client 边界)。
// hover 动效改用 Tailwind(group-hover),移除 framer-motion(PERF-02)。
// iframe 类工具的交互(弹窗)委托给 client 岛 IframeLauncher,仅传可序列化的 props + 已渲染的 children。
import Link from "next/link";
import { IframeLauncher } from "./IframeLauncher";

interface AppItemProps {
  title: string;
  description: string;
  icon: React.ElementType;
  href: string;
  bgColor?: string;
  iconColor?: string;
  isIframe?: boolean;
  width?: string | number;
  height?: string | number;
}

const AppItem = ({
  title,
  description,
  icon: Icon,
  href,
  bgColor = "bg-blue-50",
  iconColor = "text-blue-500",
  isIframe,
  width,
  height,
}: AppItemProps) => {
  const content = (
    <div className="group flex items-center p-4 rounded-lg shadow-md border border-border bg-card hover:shadow-lg transition-all duration-300 hover:border-foreground/20 h-full cursor-pointer">
      <div className={`flex items-center justify-center w-12 h-12 rounded-full ${bgColor} mr-4 flex-shrink-0 relative overflow-hidden`}>
        <div className="flex items-center justify-center w-full h-full transition-transform duration-300 group-hover:scale-110 group-hover:rotate-6">
          <Icon className={`w-6 h-6 ${iconColor}`} />
        </div>
      </div>
      <div>
        <h3 className="text-lg font-medium mb-1">{title}</h3>
        <p className="text-sm text-muted-foreground line-clamp-1">{description}</p>
      </div>
    </div>
  );

  if (isIframe) {
    return (
      <IframeLauncher href={href} width={width} height={height} title={title}>
        {content}
      </IframeLauncher>
    );
  }

  return <Link href={href}>{content}</Link>;
};

export default AppItem;
