"use client";

import dynamic from "next/dynamic";

// 编辑器一挂载就要起 Worker、量画布，没有可以在服务端渲染的内容
const PdfEditor = dynamic(() => import("@/components/tool/pdf-editor/PdfEditor").then((m) => m.PdfEditor), {
  ssr: false,
});

export default function PdfEditorPage() {
  return <PdfEditor />;
}
