"use client"

import { useDroppable } from "@dnd-kit/core"
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { TaskCard } from "./TaskCard"
import { KanbanTask, TaskStatus } from "./store"

interface KanbanColumnProps {
  status: TaskStatus
  title: string
  tasks: KanbanTask[]
  onTaskClick: (task: KanbanTask) => void
}

const columnColors = {
  todo: 'bg-gray-100 dark:bg-gray-800/50 border-gray-300 dark:border-gray-700',
  doing: 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-700',
  done: 'bg-green-50 dark:bg-green-950/50 border-green-300 dark:border-green-700'
}

const columnTitleColors = {
  todo: 'text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-700',
  doing: 'text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-700',
  done: 'text-green-700 dark:text-green-300 border-green-300 dark:border-green-700'
}

export function KanbanColumn({ status, title, tasks, onTaskClick }: KanbanColumnProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: status,
    data: {
      status,
      accepts: ['task']
    }
  })

  // 排序后的任务
  const sortedTasks = [...tasks].sort((a, b) => a.order - b.order)
  
  // 获取每个列的任务ID
  const taskIds = sortedTasks.map(task => task.id)

  return (
    <div
      ref={setNodeRef}
      className={`flex-1 flex flex-col min-h-[500px] rounded-lg p-4 border-2 transition-all duration-200 ${columnColors[status]} ${
        isOver ? 'ring-2 ring-blue-400 dark:ring-blue-500 scale-[1.02]' : ''
      }`}
    >
      <h2 className={`text-lg font-semibold pb-2 mb-4 border-b ${columnTitleColors[status]}`}>
        {title} 
        <span className="ml-2 text-sm font-normal text-gray-500 dark:text-gray-400">
          ({sortedTasks.length})
        </span>
      </h2>
      
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <SortableContext items={taskIds} strategy={verticalListSortingStrategy}>
          <div className="space-y-3">
            {sortedTasks.map(task => (
              <TaskCard 
                key={task.id} 
                task={task} 
                onClick={onTaskClick} 
              />
            ))}
          </div>
        </SortableContext>
        
        {tasks.length === 0 && (
          <div className="h-full flex items-center justify-center text-gray-400 dark:text-gray-600 text-sm italic">
            没有任务
          </div>
        )}
      </div>
    </div>
  )
} 