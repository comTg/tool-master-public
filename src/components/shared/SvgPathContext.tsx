import { createContext, ReactNode, useContext, useState } from 'react'
import { PathItem } from './SvgPathGenTypes'

// 创建上下文类型
export type SvgPathContextType = {
  // 路径和点相关
  paths: PathItem[];
  setPaths: (paths: PathItem[]) => void;
  activePointIndex: [number, number];
  setActivePointIndex: (index: [number, number]) => void;
  activePathItem: PathItem | null;
  activePointItem: any; // 更具体的类型
  
  // 画布相关
  canvasSize: { width: number; height: number };
  setCanvasSize: (size: { width: number; height: number }) => void;
  gridSize: number;
  setGridSize: (size: number) => void;
  gridEnabled: boolean;
  setGridEnabled: (enabled: boolean) => void;
  scale: number;
  setScale: (scale: number) => void;
  canvasPosition: [number, number];
  setCanvasPosition: (position: [number, number]) => void;
  
  // 样式相关
  strokeColor: string;
  setStrokeColor: (color: string) => void;
  strokeWidth: number;
  setStrokeWidth: (width: number) => void;
  fill: string;
  setFill: (fill: string) => void;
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
  // 路径相关状态
  const [paths, setPaths] = useState<PathItem[]>([{
    points: [{
      x: 0,
      y: 0,
    }],
    closePath: false,
  }]);
  
  const [activePointIndex, setActivePointIndex] = useState<[number, number]>([0, 0]);
  
  // 画布相关状态
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 800 });
  const [gridSize, setGridSize] = useState(20);
  const [gridEnabled, setGridEnabled] = useState(true);
  const [scale, setScale] = useState(1);
  const [canvasPosition, setCanvasPosition] = useState<[number, number]>([0, 0]);
  
  // 样式相关状态
  const [strokeColor, setStrokeColor] = useState('#555');
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [fill, setFill] = useState('none');
  
  // 计算派生状态
  const activePathItem = paths[activePointIndex[0]] || null;
  const activePointItem = activePathItem?.points[activePointIndex[1]] || null;

  // 上下文值
  const contextValue: SvgPathContextType = {
    // 路径相关状态
    paths,
    setPaths,
    activePointIndex,
    setActivePointIndex,
    activePathItem,
    activePointItem,
    
    // 画布相关状态
    canvasSize,
    setCanvasSize,
    gridSize,
    setGridSize,
    gridEnabled,
    setGridEnabled,
    scale,
    setScale,
    canvasPosition,
    setCanvasPosition,
    
    // 样式相关状态
    strokeColor,
    setStrokeColor,
    strokeWidth,
    setStrokeWidth,
    fill,
    setFill
  };

  return (
    <SvgPathContext.Provider value={contextValue}>
      {children}
    </SvgPathContext.Provider>
  );
} 