"use client"

import { useEffect, useState } from "react"
import { KanbanTask, TaskStatus, useKanbanStore } from "./store"
import { KanbanColumn } from "./KanbanColumn"
import { TaskDrawer } from "./TaskDrawer"
import { AddTaskDialog } from "./AddTaskDialog"
import { Button } from "@/components/ui/button"
import { DndContext, DragEndEvent, DragOverEvent, DragOverlay, PointerSensor, useSensor, useSensors, DragStartEvent } from "@dnd-kit/core"
import { arrayMove } from "@dnd-kit/sortable"
import { restrictToWindowEdges } from "@dnd-kit/modifiers"
import { Download, MoveHorizontal, Plus, Upload, Check } from "lucide-react"
import { Card } from "@/components/ui/card"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

export function KanbanBoard() {
  const [selectedTask, setSelectedTask] = useState<KanbanTask | null>(null)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [addToStatus, setAddToStatus] = useState<TaskStatus>("todo")
  const [activeTask, setActiveTask] = useState<KanbanTask | null>(null)
  const [isImportAlertOpen, setIsImportAlertOpen] = useState(false)
  const [isSuccessAlertOpen, setIsSuccessAlertOpen] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  
  const { tasks, isLoading, initialize, moveTask, reorderTasks, exportData, importData } = useKanbanStore()
  
  // 使用指针传感器进行拖拽操作，减小激活距离以提高灵敏度
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5, // 减小最小拖拽距离，更容易触发拖拽
      },
    })
  )
  
  // 初始化数据
  useEffect(() => {
    initialize()
  }, [initialize])
  
  // 处理任务点击
  const handleTaskClick = (task: KanbanTask) => {
    setSelectedTask(task)
    setIsDrawerOpen(true)
  }
  
  // 处理抽屉关闭
  const handleDrawerClose = () => {
    setIsDrawerOpen(false)
    setTimeout(() => setSelectedTask(null), 300) // 等待抽屉关闭动画完成
  }
  
  // 处理添加任务按钮点击
  const handleAddClick = (status: TaskStatus) => {
    setAddToStatus(status)
    setAddDialogOpen(true)
  }
  
  // 处理拖拽开始
  const handleDragStart = (event: DragStartEvent) => {
    const { active } = event;
    const activeId = active.id;
    const activeTaskData = tasks.find(t => t.id === activeId);
    if (activeTaskData) {
      setActiveTask(activeTaskData);
    }
  }
  
  // 处理拖拽结束:PERF-10 —— 拖拽中 moveTask 只改内存,这里一次性持久化最终结果
  const handleDragEnd = (event: DragEndEvent) => {
    setActiveTask(null);
    const { active, over } = event
    // 用最新的 store 状态(dragOver 可能已更新内存)
    const current = useKanbanStore.getState().tasks

    if (over && active.id !== over.id) {
      const activeIndex = current.findIndex(t => t.id === active.id)
      const overIndex = current.findIndex(t => t.id === over.id)

      if (activeIndex !== -1 && overIndex !== -1) {
        const updatedTasks = arrayMove([...current], activeIndex, overIndex)
        // 按各自所在列重新计算 order
        updatedTasks.forEach((task) => {
          const tasksInSameStatus = updatedTasks.filter(t => t.status === task.status)
          task.order = tasksInSameStatus.findIndex(t => t.id === task.id)
        })
        reorderTasks(updatedTasks)
        return
      }
    }

    // 落在列上(over 是列 id)或无重排:持久化 dragOver 已更新的内存状态
    reorderTasks(current)
  }
  
  // 处理拖拽悬停
  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event
    
    if (!over) return
    
    const activeId = active.id as string
    const overId = over.id as string
    
    const activeTask = tasks.find(t => t.id === activeId)
    
    // 如果悬停在列上而不是任务上，移动到该列
    if (overId === "todo" || overId === "doing" || overId === "done") {
      if (activeTask && activeTask.status !== overId) {
        const newStatus = overId as TaskStatus
        const tasksInNewStatus = tasks.filter(t => t.status === newStatus)
        const newOrder = tasksInNewStatus.length
        
        moveTask(activeId, newStatus, newOrder)
      }
    }
  }
  
  // 处理数据导出
  const handleExport = async () => {
    try {
      const jsonData = await exportData()
      
      // 创建一个blob和下载链接
      const blob = new Blob([jsonData], { type: "application/json" })
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      
      link.href = url
      link.download = `kanban-data-${new Date().toISOString().split("T")[0]}.json`
      document.body.appendChild(link)
      link.click()
      
      // 清理
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
    } catch (error) {
      console.error("Failed to export data:", error)
      toast.error("导出数据失败")
    }
  }
  
  // 处理数据导入
  const handleImport = () => {
    const input = document.createElement("input")
    input.type = "file"
    input.accept = "application/json"
    
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (!file) return
      
      setImportFile(file)
      setIsImportAlertOpen(true)
    }
    
    input.click()
  }
  
  // 确认导入
  const handleImportConfirm = async () => {
    if (!importFile) return
    
    try {
      const jsonData = await importFile.text()
      await importData(jsonData)
      setIsSuccessAlertOpen(true)
    } catch (error) {
      console.error("Failed to import data:", error)
      toast.error(error instanceof Error ? error.message : "导入数据失败，请确保文件格式正确")
    } finally {
      setImportFile(null)
    }
  }
  
  // 获取每个状态的任务
  const todoTasks = tasks.filter(task => task.status === "todo")
  const doingTasks = tasks.filter(task => task.status === "doing")
  const doneTasks = tasks.filter(task => task.status === "done")
  
  if (isLoading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="text-lg">加载中...</div>
      </div>
    )
  }
  
  return (
    <>
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <div className="space-x-2">
            <Button variant="outline" size="sm" onClick={handleExport} className="cursor-pointer">
              <Download className="h-4 w-4 mr-2" />
              导出数据
            </Button>
            <Button variant="outline" size="sm" onClick={handleImport} className="cursor-pointer">
              <Upload className="h-4 w-4 mr-2" />
              导入数据
            </Button>
          </div>
          <div className="flex items-center space-x-4">
            <div className="hidden md:flex items-center text-sm text-gray-500">
              <MoveHorizontal className="h-4 w-4 mr-1" />
              <span>支持自由拖拽</span>
            </div>
            <Button 
              onClick={() => handleAddClick("todo")} 
              className="cursor-pointer"
              size="sm"
            >
              <Plus className="h-4 w-4 mr-1" />
              新建任务
            </Button>
          </div>
        </div>
        
        <DndContext
          sensors={sensors}
          modifiers={[restrictToWindowEdges]}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragOver={handleDragOver}
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="relative">
              <KanbanColumn
                status="todo"
                title="待办项"
                tasks={todoTasks}
                onTaskClick={handleTaskClick}
              />
              <Button
                size="sm"
                variant="ghost"
                className="absolute bottom-4 right-4 cursor-pointer"
                onClick={() => handleAddClick("todo")}
              >
                <Plus className="h-4 w-4 mr-2" />
                添加任务
              </Button>
            </div>
            
            <div className="relative">
              <KanbanColumn
                status="doing"
                title="正在做"
                tasks={doingTasks}
                onTaskClick={handleTaskClick}
              />
              <Button
                size="sm"
                variant="ghost"
                className="absolute bottom-4 right-4 cursor-pointer"
                onClick={() => handleAddClick("doing")}
              >
                <Plus className="h-4 w-4 mr-2" />
                添加任务
              </Button>
            </div>
            
            <div className="relative">
              <KanbanColumn
                status="done"
                title="已完成"
                tasks={doneTasks}
                onTaskClick={handleTaskClick}
              />
              <Button
                size="sm"
                variant="ghost"
                className="absolute bottom-4 right-4 cursor-pointer"
                onClick={() => handleAddClick("done")}
              >
                <Plus className="h-4 w-4 mr-2" />
                添加任务
              </Button>
            </div>
          </div>
          
          {/* 拖拽覆盖层 - 显示拖拽中的任务 */}
          <DragOverlay>
            {activeTask && (
              <Card 
                className={`p-3 w-64 shadow-xl ${
                  activeTask.status === 'done' ? 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800' : ''
                }`}
              >
                <h3 className={`text-base font-medium ${activeTask.status === 'done' ? 'line-through text-green-700 dark:text-green-400' : ''}`}>
                  {activeTask.title}
                </h3>
                <div className="mt-2 text-sm text-gray-600 dark:text-gray-400 line-clamp-2">
                  {activeTask.description}
                </div>
              </Card>
            )}
          </DragOverlay>
        </DndContext>
        
        <TaskDrawer 
          task={selectedTask} 
          isOpen={isDrawerOpen} 
          onClose={handleDrawerClose} 
        />
        
        <AddTaskDialog 
          isOpen={addDialogOpen}
          onClose={() => setAddDialogOpen(false)}
          initialStatus={addToStatus}
        />
      </div>
      
      {/* 导入确认对话框 */}
      <AlertDialog open={isImportAlertOpen} onOpenChange={setIsImportAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认导入数据</AlertDialogTitle>
            <AlertDialogDescription>
              导入的数据将与现有数据合并，相同ID的任务将被更新。确定要导入吗？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer" onClick={() => setImportFile(null)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction 
              onClick={handleImportConfirm} 
              className="cursor-pointer"
            >
              确认导入
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      
      {/* 导入成功对话框 */}
      <AlertDialog open={isSuccessAlertOpen} onOpenChange={setIsSuccessAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>导入成功</AlertDialogTitle>
            <AlertDialogDescription>
              数据导入成功，已与现有数据合并。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction className="cursor-pointer">
              <Check className="h-4 w-4 mr-2" />
              确定
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
} 