"use client";

import { QRGenerator } from "@/components/qr-generator";
import { QRScanner } from "@/components/qr-scanner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function QRCodePage() {
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl space-y-3 p-2 sm:space-y-4 sm:p-4 md:p-6">
        <div className="space-y-1">
          <h1 className="text-lg font-bold sm:text-2xl">二维码美化与批量生成</h1>
          <p className="hidden text-sm text-muted-foreground md:block">
            识别、生成、Logo 嵌入与 CSV 批量打包均在浏览器本地完成，不上传内容或文件。
          </p>
        </div>

        <Tabs defaultValue="generator" className="w-full">
          <TabsList className="grid h-auto w-full max-w-md grid-cols-2">
            <TabsTrigger value="generator" className="min-h-9 cursor-pointer">
              美化与批量生成
            </TabsTrigger>
            <TabsTrigger value="scanner" className="min-h-9 cursor-pointer">
              二维码识别
            </TabsTrigger>
          </TabsList>
          <TabsContent value="generator" className="mt-4">
            <QRGenerator />
          </TabsContent>
          <TabsContent value="scanner" className="mt-4">
            <div className="mx-auto max-w-2xl">
              <QRScanner />
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
