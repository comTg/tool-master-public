"use client";

import { useState } from "react";
import TextConversionPanel from "@/components/tool/text-converter/TextConversionPanel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function TextConverter() {
  const [inputText, setInputText] = useState("");
  const [outputText, setOutputText] = useState("");

  return (
    <div className="container mx-auto p-6 py-8">
      <h1 className="text-3xl font-bold mb-6">文本编码转换工具</h1>
      
      <Card className="w-full">
        <CardHeader>
          <CardTitle>编码转换</CardTitle>
          <CardDescription>
            支持Base64编解码、URL编解码等多种文本转换功能
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="base64" className="w-full">
            <TabsList className="mb-4">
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
  );
}
