"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { QRScanner } from "@/components/qr-scanner";
import { QRGenerator } from "@/components/qr-generator";
import { Separator } from "@/components/ui/separator";

export default function QRCodePage() {
  return (
    <div className="mx-auto p-6 py-6 space-y-6 max-w-full box-sizing-border-box">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">二维码工具</h1>
        <p className="text-muted-foreground">
          扫描识别二维码内容或生成自定义二维码
        </p>
        <Separator />
      </div>
      
      <Tabs defaultValue="scanner" className="w-full">
        <TabsList className="grid grid-cols-2 w-[400px] mb-4">
          <TabsTrigger value="scanner" className="cursor-pointer">二维码识别</TabsTrigger>
          <TabsTrigger value="generator" className="cursor-pointer">二维码生成</TabsTrigger>
        </TabsList>
        
        <TabsContent value="scanner">
          <div className="max-w-2xl mx-auto">
            <QRScanner />
          </div>
        </TabsContent>
        
        <TabsContent value="generator">
          <div className="max-w-2xl mx-auto">
            <QRGenerator />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}