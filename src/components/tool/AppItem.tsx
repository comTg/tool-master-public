// Server Component:卡片视觉在服务端渲染(图标在此渲染，不跨 client 边界)。
// hover 动效改用 Tailwind(group-hover),移除 framer-motion(PERF-02)。
// iframe 类工具的交互(弹窗)委托给 client 岛 IframeLauncher,仅传可序列化的 props + 已渲染的 children。
//
// 收藏星标是另一个 client 岛 FavoriteStar，**必须放在 Link / IframeLauncher 的外面**：
// 卡片本体是 <a> 或 <button>，把 <button> 放进去属于非法嵌套，会直接导致整页 hydration
// 失败、事件处理全部丢失（点什么都没反应）。因此外层再包一个 relative 容器，星标叠在其上。
import Link from "next/link";
import { FavoriteStar } from "./FavoriteStar";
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
      {/* min-w-0 让 line-clamp 生效；pr-8 给右侧星标留位，避免长标题压到星标下面 */}
      <div className="min-w-0 flex-1 pr-8">
        <h3 className="text-lg font-medium mb-1 truncate">{title}</h3>
        <p className="text-sm text-muted-foreground line-clamp-1">{description}</p>
      </div>
    </div>
  );

  return (
    <div className="group/card relative h-full">
      {isIframe ? (
        <IframeLauncher href={href} width={width} height={height} title={title}>
          {content}
        </IframeLauncher>
      ) : (
        <Link href={href}>{content}</Link>
      )}
      <FavoriteStar href={href} title={title} />
    </div>
  );
};

export default AppItem;
