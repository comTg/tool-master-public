"use client";

import { useState } from "react";
import TextConversionPanel from "@/components/tool/text-converter/TextConversionPanel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function TextConverter() {
  const [inputText, setInputText] = useState("");
  const [outputText, setOutputText] = useState("");

  return (
    // 根容器按 AGENTS.md 的移动端规范：自身滚动，内层再居中限宽。
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl p-2 sm:p-4 md:p-6">
      <h1 className="text-xl sm:text-2xl md:text-3xl font-bold mb-4 sm:mb-6">文本编码转换工具</h1>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>编码转换</CardTitle>
          <CardDescription>
            支持Base64编解码、URL编解码等多种文本转换功能
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="base64" className="w-full">
            {/* 四个标签在 360px 下一行放不下，h-auto + flex-wrap 让它换行而不是撑破容器 */}
            <TabsList className="mb-4 h-auto flex-wrap">
              <TabsTrigger value="base64">Base64</TabsTrigger>
              <TabsTrigger value="url">URL编码</TabsTrigger>
              <TabsTrigger value="html">HTML转义</TabsTrigger>
              <TabsTrigger value="unicode">Unicode</TabsTrigger>
            </TabsList>
            
            <TabsContent value="base64">
              <TextConversionPanel 
                inputText={inputText}
                setInputText={setInputText}
                outputText={outputText}
                setOutputText={setOutputText}
                encodeFunction={(text: string) => Buffer.from(text).toString('base64')}
                decodeFunction={(text: string) => {
                  try {
                    return Buffer.from(text, 'base64').toString('utf-8');
                  // eslint-disable-next-line @typescript-eslint/no-unused-vars
                  } catch (_) {
                    return "解码失败：输入的不是有效的Base64字符串";
                  }
                }}
              />
            </TabsContent>
            
            <TabsContent value="url">
              <TextConversionPanel 
                inputText={inputText}
                setInputText={setInputText}
                outputText={outputText}
                setOutputText={setOutputText}
                encodeFunction={(text: string) => encodeURIComponent(text)}
                decodeFunction={(text: string) => {
                  try {
                    return decodeURIComponent(text);
                  // eslint-disable-next-line @typescript-eslint/no-unused-vars
                  } catch (_) {
                    return "解码失败：输入的不是有效的URL编码字符串";
                  }
                }}
              />
            </TabsContent>
            
            <TabsContent value="html">
              <TextConversionPanel 
                inputText={inputText}
                setInputText={setInputText}
                outputText={outputText}
                setOutputText={setOutputText}
                encodeFunction={(text: string) => text
                  .replace(/&/g, '&amp;')
                  .replace(/</g, '&lt;')
                  .replace(/>/g, '&gt;')
                  .replace(/"/g, '&quot;')
                  .replace(/'/g, '&#039;')}
                decodeFunction={(text: string) => text
                  .replace(/&amp;/g, '&')
                  .replace(/&lt;/g, '<')
                  .replace(/&gt;/g, '>')
                  .replace(/&quot;/g, '"')
                  .replace(/&#039;/g, "'")}
              />
            </TabsContent>
            
            <TabsContent value="unicode">
              <TextConversionPanel 
                inputText={inputText}
                setInputText={setInputText}
                outputText={outputText}
                setOutputText={setOutputText}
                encodeFunction={(text: string) => {
                  return Array.from(text)
                    .map(char => {
                      const code = char.charCodeAt(0);
                      return `\\u${code.toString(16).padStart(4, '0')}`;
                    })
                    .join('');
                }}
                decodeFunction={(text: string) => {
                  try {
                    // 将Unicode转义序列转换回字符
                    return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, code) => {
                      return String.fromCharCode(parseInt(code, 16));
                    });
                  // eslint-disable-next-line @typescript-eslint/no-unused-vars
                  } catch (_) {
                    return "解码失败：输入的不是有效的Unicode编码字符串";
                  }
                }}
              />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
