"use client";

import { useState } from 'react';
import BasicTest from './basic-test';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import MergeViewTest from './merge-view-test';

export default function TestCodeMirror() {
  const [activeTab, setActiveTab] = useState<string>("basic");
  
  return (
    <div className="p-4 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold mb-6">CodeMirror 测试页面</h1>
      
      <Tabs defaultValue="basic" onValueChange={setActiveTab} value={activeTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="basic">基础编辑器</TabsTrigger>
          <TabsTrigger value="merge">合并视图</TabsTrigger>
        </TabsList>
        
        <TabsContent value="basic" className="border rounded-lg p-4">
          <BasicTest />
        </TabsContent>
        
        <TabsContent value="merge" className="border rounded-lg p-4">
          <MergeViewTest />
        </TabsContent>
      </Tabs>
      
      <div className="mt-8">
        <h2 className="text-xl font-bold mb-4">调试记录</h2>
        <div className="space-y-2">
          <p>1. 检查控制台是否有任何错误消息</p>
          <p>2. 检查 CodeMirror 编辑器是否正确加载</p>
          <p>3. 如果 MergeView 无法加载，请尝试切换到基础编辑器检查 CodeMirror 是否能正常工作</p>
        </div>
        
        <div className="mt-4 p-4 bg-yellow-100 dark:bg-yellow-900/30 rounded-md">
          <p className="font-medium">注意事项:</p>
          <ul className="list-disc pl-5 mt-2 space-y-1">
            <li>CodeMirror 6 的 MergeView 仍处于开发阶段</li>
            <li>如果遇到问题，可能需要检查 CSS 样式或降级到 CodeMirror 5</li>
          </ul>
        </div>
      </div>
    </div>
  );
} 