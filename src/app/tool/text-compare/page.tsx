import { Metadata } from "next";
import CodeCompareContainer from "@/components/code-compare/CodeCompareContainer";

export const metadata: Metadata = {
  title: "文本比对工具 - Tool Master",
  description: "在线文本比对工具，支持多种语言，可视化展示文本差异，轻松进行文本合并操作",
};

export default function CodeCompare() {
  return (
    <div className="container mx-auto py-6 px-4">
      <div className="flex flex-col space-y-4">
        <div className="flex flex-col space-y-2">
          <h1 className="text-3xl font-bold tracking-tight">文本比对</h1>
          <p className="text-muted-foreground">
            对比两段文本的差异，可以通过箭头按钮直接合并不同之处
          </p>
        </div>

        <CodeCompareContainer />
      </div>
    </div>
  );
}