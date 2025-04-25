"use client";

import { Separator } from "@/components/ui/separator";
import CodeExecutor from "@/components/code-runner/CodeExecutor";
import { useEffect } from "react";

export default function CodeRunnerPage() {
  // 添加全局溢出控制
  useEffect(() => {
    // 设置页面溢出控制
    document.body.style.overflowX = 'hidden';
    
    return () => {
      // 页面卸载时重置
      document.body.style.overflowX = '';
    };
  }, []);
  
  return (
    <div className="flex flex-col mx-auto p-6 pt-0 pb-0 py-6 space-y-6 w-full h-full max-w-full max-h-full overflow-hidden">
      <div className="space-y-2">
        <span className="text-3xl font-bold mr-2">JavaScript 代码运行器</span>
        <span className="text-muted-foreground">
          在浏览器中编写和运行 JavaScript 代码，实时查看执行结果，自动保存你的代码
        </span>
        <Separator />
      </div>
      
      <div className="w-full max-w-full flex-1 overflow-hidden">
        <CodeExecutor />
      </div>
      
      {/* <div className="bg-muted p-4 rounded-md text-sm hidden">
        <h3 className="font-medium mb-2">使用说明：</h3>
        <ul className="list-disc pl-5 space-y-1">
          <li>编辑器支持JavaScript语法高亮、代码补全和自动缩进</li>
          <li>所有代码在浏览器中安全执行，不会发送到服务器</li>
          <li>你的代码会自动保存到浏览器的localStorage中，下次访问时自动恢复</li>
          <li>点击&quot;加载示例&quot;按钮可插入示例代码，帮助快速开始</li>
          <li>可以使用<code className="bg-muted-foreground/20 px-1 rounded">console.log()</code>输出内容</li>
          <li>最后一个表达式的值会作为结果显示</li>
          <li>支持基本的DOM操作，可以创建和返回HTML元素</li>
          <li>顶部工具栏和左下角悬浮按钮都可以运行代码</li>
          <li>点击全屏按钮可以进入全屏模式</li>
          <li>点击右下角悬浮按钮可以展开或收起执行结果</li>
        </ul>
      </div> */}
    </div>
  );
}