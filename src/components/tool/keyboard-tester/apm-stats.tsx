"use client";

import { useEffect, useState, useRef } from "react";

interface APMStatsProps {
  keyPressCount: number;
}

export function APMStats({ keyPressCount }: APMStatsProps) {
  const [apm, setApm] = useState(0);
  // const [apmHistory, setApmHistory] = useState<number[]>(Array(30).fill(0));
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const lastKeyCountRef = useRef(0);

  useEffect(() => {
    // 清除之前的计时器
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
    }

    // 每秒计算APM
    intervalRef.current = setInterval(() => {
      const keyCountDiff = keyPressCount - lastKeyCountRef.current;
      lastKeyCountRef.current = keyPressCount;
      
      // 计算每分钟按键数 (每秒按键数 * 60)
      const currentApm = keyCountDiff * 60;
      setApm(currentApm);
      
      // // 更新历史数据
      // setApmHistory(prev => {
      //   const newHistory = [...prev.slice(1), currentApm];
      //   return newHistory;
      // });
    }, 1000);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, [keyPressCount]);

  // 计算图表的最大值，用于缩放
  // const maxApm = Math.max(...apmHistory, 1);

  return (
      <div className="p-4 border-b border-gray-700 text-white">
        <div className="flex justify-between items-center">
          <h3 className="text-lg font-semibold mr-5">APM</h3>
          <div className="text-2xl font-bold mr-2">{apm}</div>
          <div className="text-xs text-gray-400">实时每分钟按键次数</div>
        </div>

        {/* 简单图表 */}
        {/* <div className="p-4 flex-1 flex items-end">
          <div className="relative h-full w-full">
            <div className="absolute bottom-0 left-0 right-0 flex items-end h-full">
              {apmHistory.map((value, index) => {
                const height = value > 0 ? Math.max((value / maxApm) * 100, 5) : 0;
                return (
                  <div
                    key={index}
                    className={`flex-1 mx-px transition-all duration-300 ${value > 0 ? 'bg-blue-500' : 'bg-gray-700'}`}
                    style={{ height: `${height}%` }}
                  ></div>
                );
              })}
            </div>
          </div>
        </div> */}
      </div>
      

  );
} 