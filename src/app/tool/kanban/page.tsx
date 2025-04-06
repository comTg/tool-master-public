import { KanbanBoard } from "@/components/tool/kanban/KanbanBoard"

export default function KanbanPage() {
  return (
    <div className="mx-auto p-6 py-6 px-4">
      <h1 className="text-3xl font-bold mb-6">任务看板</h1>
      <KanbanBoard />
    </div>
  )
}
