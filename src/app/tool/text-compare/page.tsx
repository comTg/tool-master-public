import { Metadata } from "next";
import CodeCompareContainer from "@/components/code-compare/CodeCompareContainer";

export const metadata: Metadata = {
  title: "文本比对工具 - Tool Master",
  description:
    "在线文本比对工具，参考 IDEA 版本对比效果，左右并排展示差异、行内高亮，支持向左/向右逐块替换差异内容",
};

export default function CodeCompare() {
  return (
    <div className="container mx-auto py-6 px-4">
      <div className="flex flex-col space-y-4">
        <div className="flex flex-col space-y-2">
          <h1 className="text-3xl font-bold tracking-tight">文本比对</h1>
          <p className="text-muted-foreground">
            左右并排查看文本差异，行内精确高亮，支持通过中间的 ← / → 按钮把差异逐块替换到左侧或右侧
          </p>
        </div>

        <CodeCompareContainer />
      </div>
    </div>
  );
}