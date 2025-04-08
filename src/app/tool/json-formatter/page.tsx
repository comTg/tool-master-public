"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import JsonFormatter from "@/components/tool/json-formatter/JsonFormatter";
import { Button } from "@/components/ui/button";
import { JSON_EXAMPLES } from "@/data/examples";

export default function JsonFormatterPage() {
  const [jsonInput, setJsonInput] = useState<string>('');

  const loadExample = (exampleKey: keyof typeof JSON_EXAMPLES) => {
    setJsonInput(JSON_EXAMPLES[exampleKey]);
  };

  return (
    <div className="mx-auto p-4 md:p-6 py-4 md:py-8 max-w-full overflow-hidden">
      <h1 className="text-2xl md:text-3xl font-bold mb-4 md:mb-6">JSON格式化工具</h1>
      
      <Card className="w-full">
        <CardHeader className="p-3 md:p-5">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 md:gap-4">
            <div>
              <CardTitle className="text-lg md:text-xl">JSON格式化</CardTitle>
              <CardDescription className="text-sm">
                支持JSON美化、压缩、行号显示、复制、下载等功能
              </CardDescription>
            </div>
            
            <div className="flex flex-row flex-wrap gap-2 w-full sm:w-auto justify-start">
              <Button 
                variant="outline" 
                size="sm" 
                onClick={() => loadExample('basic')}
                className="text-xs h-8"
              >
                基础示例
              </Button>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={() => loadExample('complex')}
                className="text-xs h-8"
              >
                复杂示例
              </Button>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={() => loadExample('array')}
                className="text-xs h-8"
              >
                数组示例
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-3 md:p-4 overflow-hidden">
          <JsonFormatter 
            inputText={jsonInput}
            setInputText={setJsonInput}
          />
        </CardContent>
      </Card>
    </div>
  );
}
