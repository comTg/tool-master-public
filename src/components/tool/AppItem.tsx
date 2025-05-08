"use client";
import Link from "next/link";
import { motion } from "framer-motion";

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
  onIframeOpen?: (href: string, width?: string | number, height?: string | number) => void;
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
  onIframeOpen,
}: AppItemProps) => {
  const content = (
    <div className="flex items-center p-4 rounded-lg shadow-md border border-gray-100 hover:shadow-lg transition-all duration-300 hover:border-gray-200 h-full cursor-pointer">
      <div className={`flex items-center justify-center w-12 h-12 rounded-full ${bgColor} mr-4 flex-shrink-0 relative overflow-hidden`}>
        <motion.div
          whileHover={{
            scale: 1.2,
            rotate: 10
          }}
          transition={{ duration: 0.3 }}
          className="flex items-center justify-center w-full h-full"
        >
          <Icon className={`w-6 h-6 ${iconColor}`} />
        </motion.div>
      </div>
      <div>
        <h3 className="text-lg font-medium mb-1">{title}</h3>
        <p className="text-sm text-gray-500 line-clamp-1">{description}</p>
      </div>
    </div>
  );

  if (isIframe && onIframeOpen) {
    return (
      <div onClick={() => onIframeOpen(href, width, height)}>
        {content}
      </div>
    );
  }

  return (
    <Link href={href}>
      {content}
    </Link>
  );
};

export default AppItem;