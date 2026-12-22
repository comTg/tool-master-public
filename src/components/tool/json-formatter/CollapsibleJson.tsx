"use client";

import { memo, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

interface CollapsibleJsonProps {
  data: unknown;
  initialCollapsed?: boolean;
  level?: number;
}

/** 展开时一批渲染多少个子节点。几千项的数组一次全渲染会让页面卡住好几秒 */
const BATCH_SIZE = 100;

/** 列表末尾的「继续显示」：滚动到附近时自动加载下一批，也可以点击 */
function LoadMore({ remaining, onLoad }: { remaining: number; onLoad: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;

  // 每加载一批 remaining 都会变，重新观察一次：如果按钮仍在可视区内就接着加载
  useEffect(() => {
    const button = ref.current;
    if (!button) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) onLoadRef.current();
    });
    observer.observe(button);
    return () => observer.disconnect();
  }, [remaining]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={onLoad}
      className="my-1 min-h-9 cursor-pointer rounded px-2 text-xs text-muted-foreground hover:bg-muted"
    >
      继续显示（剩余 {remaining} 项）
    </button>
  );
}

function CollapsibleJsonNode({ data, initialCollapsed = false, level = 0 }: CollapsibleJsonProps) {
  // 折叠逻辑：
  // 1. 0级和1级默认展开
  // 2. 2级及以上默认折叠
  // 3. 如果initialCollapsed=true，则覆盖上述规则，全部折叠
  const shouldCollapse = initialCollapsed || (level >= 2);
  const [collapsed, setCollapsed] = useState(shouldCollapse);
  // 已展开的数量跟着数据走，换了一份 JSON 就从第一批重新开始
  const [shown, setShown] = useState({ data, count: BATCH_SIZE });
  const shownCount = shown.data === data ? shown.count : BATCH_SIZE;
  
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

  const entries = Object.entries(data as Record<string, unknown>);
  const isEmpty = entries.length === 0;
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
      : entries.slice(0, 3).map(([key]) => key).join(", ") + (entries.length > 3 ? "..." : "");
    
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
        {entries.slice(0, shownCount).map(([key, value], index) => (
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
            {index < entries.length - 1 && (
              <span className="text-muted-foreground">,</span>
            )}
          </div>
        ))}
        {entries.length > shownCount && (
          <LoadMore
            remaining={entries.length - shownCount}
            onLoad={() => setShown({ data, count: shownCount + BATCH_SIZE })}
          />
        )}
      </div>
      
      <span className="text-muted-foreground">{suffix}</span>
    </span>
  );
}

// memo：加载下一批时，已经渲染出来的子节点不重复渲染
export const CollapsibleJson = memo(CollapsibleJsonNode);
