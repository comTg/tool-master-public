"use client"

import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { KanbanTask } from "./store"
import { Card } from "@/components/ui/card"
import { Check, GripHorizontal } from "lucide-react"

interface TaskCardProps {
  task: KanbanTask
  onClick: (task: KanbanTask) => void
}

export function TaskCard({ task, onClick }: TaskCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: {
      task
    }
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 100 : 1,
    cursor: 'grab'
  }

  const isCompleted = task.status === 'done'

  return (
    <Card
      ref={setNodeRef}
      style={style}
      className={`mb-3 relative group touch-manipulation ${
        isDragging ? 'shadow-lg scale-105' : ''
      } ${isCompleted ? 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800' : ''}`}
      onClick={() => onClick(task)}
    >
      <div 
        className="absolute inset-0 cursor-grab"
        {...attributes} 
        {...listeners}
      ></div>
      <div className="p-3 pointer-events-none">
        <div className="flex items-start justify-between">
          <h3 className={`text-base font-medium ${isCompleted ? 'line-through text-green-700 dark:text-green-400' : ''}`}>
            {task.title}
          </h3>
          <div className="opacity-0 group-hover:opacity-100 transition-opacity">
            <GripHorizontal size={16} className="text-gray-400" />
          </div>
        </div>
        {isCompleted && (
          <div className="absolute top-2 right-2">
            <Check className="h-4 w-4 text-green-600" />
          </div>
        )}
        <div className="mt-2 text-sm text-gray-600 dark:text-gray-400 line-clamp-2">
          {task.description}
        </div>
        <div className="mt-2 text-xs text-gray-500 dark:text-gray-500">
          {new Date(task.updatedAt).toLocaleString('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
          })}
        </div>
      </div>
    </Card>
  )
} 