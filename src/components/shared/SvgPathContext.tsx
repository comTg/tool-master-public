import { createContext, ReactNode, useContext, useState } from 'react'
import { PathItem } from './SvgPathGenTypes'

// 创建上下文类型
export type SvgPathContextType = {
  paths: PathItem[];
  setPaths: (paths: PathItem[]) => void;
  activePointIndex: [number, number];
  setActivePointIndex: (index: [number, number]) => void;
  activePathItem: PathItem | null;
  activePointItem: any; // 更具体的类型
}

// 创建上下文
const SvgPathContext = createContext<SvgPathContextType | null>(null);

// 自定义Hook以更方便地使用上下文
export function useSvgPathContext() {
  const context = useContext(SvgPathContext);
  if (!context) {
    throw new Error('useSvgPathContext must be used within a SvgPathProvider');
  }
  return context;
}

// 提供者组件
interface SvgPathProviderProps {
  children: ReactNode;
}

export function SvgPathProvider({ children }: SvgPathProviderProps) {
  // 状态
  const [paths, setPaths] = useState<PathItem[]>([{
    points: [{
      x: 0,
      y: 0,
    }],
    closePath: false,
  }]);
  
  const [activePointIndex, setActivePointIndex] = useState<[number, number]>([0, 0]);
  
  // 计算派生状态
  const activePathItem = paths[activePointIndex[0]] || null;
  const activePointItem = activePathItem?.points[activePointIndex[1]] || null;

  // 上下文值
  const contextValue: SvgPathContextType = {
    paths,
    setPaths,
    activePointIndex,
    setActivePointIndex,
    activePathItem,
    activePointItem
  };

  return (
    <SvgPathContext.Provider value={contextValue}>
      {children}
    </SvgPathContext.Provider>
  );
} 