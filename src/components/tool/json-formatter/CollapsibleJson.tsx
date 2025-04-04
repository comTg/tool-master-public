"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

interface CollapsibleJsonProps {
  data: unknown;
  initialCollapsed?: boolean;
  level?: number;
}

export const CollapsibleJson: React.FC<CollapsibleJsonProps> = ({
  data,
  initialCollapsed = false,
  level = 0,
}) => {
  // 折叠逻辑：
  // 1. 0级和1级默认展开
  // 2. 2级及以上默认折叠
  // 3. 如果initialCollapsed=true，则覆盖上述规则，全部折叠
  const shouldCollapse = initialCollapsed || (level >= 2);
  const [collapsed, setCollapsed] = useState(shouldCollapse);
  
  const isObject = data !== null && typeof data === "object";
  const isArray = Array.isArray(data);

  // 处理非对象类型
  if (!isObject) {
    let displayValue = "";
    if (typeof data === "string") {
      displayValue = `"${data}"`;
    } else if (typeof data === "undefined") {
      displayValue = "undefined";
    } else if (data === null) {
      displayValue = "null";
    } else {
      displayValue = String(data);
    }

    return (
      <span 
        className={
          typeof data === "string" 
            ? "text-green-600 dark:text-green-400" 
            : typeof data === "number" 
              ? "text-blue-600 dark:text-blue-400" 
              : data === null 
                ? "text-red-600 dark:text-red-400" 
                : ""
        }
        style={{ 
          wordBreak: 'break-word',
          overflowWrap: 'break-word',
          display: 'inline-block',
          maxWidth: '100%'
        }}
      >
        {displayValue}
      </span>
    );
  }

  const isEmpty = Object.keys(data as Record<string, unknown>).length === 0;
  const prefix = isArray ? "[" : "{";
  const suffix = isArray ? "]" : "}";

  if (isEmpty) {
    return <span>{prefix}{suffix}</span>;
  }

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsed(!collapsed);
  };

  // 折叠视图
  if (collapsed) {
    const preview = isArray
      ? `Array(${(data as unknown[]).length})`
      : Object.keys(data as Record<string, unknown>).slice(0, 3).join(", ") + 
        (Object.keys(data as Record<string, unknown>).length > 3 ? "..." : "");
    
    return (
      <span className="inline-flex items-center hover:bg-gray-100 dark:hover:bg-gray-800 rounded px-1 cursor-pointer max-w-full" onClick={handleToggle}>
        <ChevronRight className="h-3 w-3 mr-1 opacity-70 flex-shrink-0" />
        <span className="break-all truncate max-w-full">
          <span className="text-muted-foreground">{prefix}</span> 
          <span className="opacity-70 text-xs">{preview}</span> 
          <span className="text-muted-foreground">{suffix}</span>
        </span>
      </span>
    );
  }

  // 展开视图
  return (
    <span className="inline-block max-w-full break-words">
      <span className="inline-flex items-center hover:bg-gray-100 dark:hover:bg-gray-800 rounded px-1 cursor-pointer" onClick={handleToggle}>
        <ChevronDown className="h-3 w-3 mr-1 opacity-70 flex-shrink-0" />
        <span className="text-muted-foreground">{prefix}</span>
      </span>
      
      <div className="pl-2 md:pl-4 border-l border-gray-200 dark:border-gray-700 ml-1 max-w-full">
        {Object.entries(data as Record<string, unknown>).map(([key, value], index) => (
          <div key={key} className="my-1 break-words">
            {isArray ? (
              <span className="text-gray-500 dark:text-gray-400 text-xs mr-2">{index}:</span>
            ) : (
              <span className="text-purple-600 dark:text-purple-400 mr-1 break-all text-sm md:text-base">&quot;{key}&quot;: </span>
            )}
            <CollapsibleJson
              data={value}
              initialCollapsed={false}
              level={level + 1}
            />
            {index < Object.entries(data as Record<string, unknown>).length - 1 && (
              <span className="text-muted-foreground">,</span>
            )}
          </div>
        ))}
      </div>
      
      <span className="text-muted-foreground">{suffix}</span>
    </span>
  );
}; 