import { Whiteboard } from '@/components/tool/whiteboard/Whiteboard'

export default function WhiteboardPage() {
  return (
    <div className="mx-auto p-6 space-y-4 py-4">
      {/* <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">白板工具</h1>
        <div className="text-sm text-muted-foreground">
          使用工具栏来撤销/重做、清空画布、导出和全屏
        </div>
      </div> */}
      
      <Whiteboard />
    </div>
  );
}