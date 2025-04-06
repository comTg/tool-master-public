"use client"

import { useState, useEffect } from "react"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { KanbanTask, TaskStatus, useKanbanStore } from "./store"
import { Separator } from "@/components/ui/separator"
import { Check, Trash2, X } from "lucide-react"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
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

interface TaskDrawerProps {
  task: KanbanTask | null
  isOpen: boolean
  onClose: () => void
}

const statusOptions: { value: TaskStatus; label: string }[] = [
  { value: "todo", label: "待办项" },
  { value: "doing", label: "正在做" },
  { value: "done", label: "已完成" },
]

export function TaskDrawer({ task, isOpen, onClose }: TaskDrawerProps) {
  const [title, setTitle] = useState(task?.title || "")
  const [description, setDescription] = useState(task?.description || "")
  const [status, setStatus] = useState<TaskStatus>(task?.status || "todo")
  const [isEditing, setIsEditing] = useState(false)
  const [isAlertOpen, setIsAlertOpen] = useState(false)

  const { updateTask, deleteTask } = useKanbanStore()

  // 使用useEffect监听任务变化时更新表单状态
  useEffect(() => {
    if (task && !isEditing) {
      setTitle(task.title)
      setDescription(task.description)
      setStatus(task.status)
    }
  }, [task, isEditing])

  const handleSubmit = async () => {
    if (!task) return

    try {
      await updateTask(task.id, {
        title,
        description,
        status,
      })
      setIsEditing(false)
    } catch (error) {
      console.error("Failed to update task:", error)
    }
  }

  const handleDeleteConfirm = async () => {
    if (!task) return
    
    try {
      await deleteTask(task.id)
      onClose()
    } catch (error) {
      console.error("Failed to delete task:", error)
    }
  }

  return (
    <>
      <Sheet open={isOpen} onOpenChange={open => !open && onClose()}>
        <SheetContent className="sm:max-w-md">
          <SheetHeader>
            <SheetTitle>
              {isEditing ? "编辑任务" : "任务详情"}
            </SheetTitle>
            <SheetDescription>
              {isEditing 
                ? "编辑任务信息并保存您的更改。" 
                : "查看任务详情，点击编辑按钮可以修改。"
              }
            </SheetDescription>
          </SheetHeader>
          
          <div className="mt-6 p-4 space-y-6">
            {isEditing ? (
              <div className="space-y-4">
                <div>
                  <label htmlFor="title" className="text-sm font-medium">
                    标题
                  </label>
                  <Input
                    id="title"
                    value={title}
                    onChange={e => setTitle(e.target.value)}
                    className="mt-1"
                  />
                </div>
                
                <div>
                  <label htmlFor="description" className="text-sm font-medium">
                    描述
                  </label>
                  <textarea
                    id="description"
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                    className="w-full mt-1 min-h-32 p-2 rounded-md border border-input bg-background"
                  />
                </div>
                
                <div>
                  <label className="text-sm font-medium">状态</label>
                  <div className="mt-1">
                    <Tabs value={status} onValueChange={value => setStatus(value as TaskStatus)}>
                      <TabsList className="w-full">
                        {statusOptions.map(option => (
                          <TabsTrigger
                            key={option.value}
                            value={option.value}
                            className="flex-1"
                          >
                            {option.label}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                    </Tabs>
                  </div>
                </div>
                
                <div className="flex justify-end space-x-2 pt-4">
                  <Button
                    variant="outline"
                    onClick={() => setIsEditing(false)}
                    className="cursor-pointer"
                  >
                    <X className="h-4 w-4 mr-2" />
                    取消
                  </Button>
                  <Button onClick={handleSubmit} className="cursor-pointer">
                    <Check className="h-4 w-4 mr-2" />
                    保存
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div>
                  <h3 className="text-lg font-medium">{task?.title}</h3>
                  <div className="mt-2">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        task?.status === "todo"
                          ? "bg-gray-100 text-gray-800"
                          : task?.status === "doing"
                          ? "bg-blue-100 text-blue-800"
                          : "bg-green-100 text-green-800"
                      }`}
                    >
                      {statusOptions.find(s => s.value === task?.status)?.label}
                    </span>
                  </div>
                </div>
                
                <Separator />
                
                <div>
                  <h4 className="text-sm font-medium mb-2">描述</h4>
                  <div className="text-sm whitespace-pre-wrap">
                    {task?.description || <span className="text-gray-400 italic">无描述</span>}
                  </div>
                </div>
                
                <Separator />
                
                <div className="text-sm text-gray-500">
                  <div>创建时间: {task ? new Date(task.createdAt).toLocaleString() : ""}</div>
                  <div>最后更新: {task ? new Date(task.updatedAt).toLocaleString() : ""}</div>
                </div>
                
                <div className="flex justify-between pt-4">
                  <Button
                    variant="destructive"
                    onClick={() => setIsAlertOpen(true)}
                    className="cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    删除
                  </Button>
                  <Button
                    onClick={() => setIsEditing(true)}
                    className="cursor-pointer"
                  >
                    编辑
                  </Button>
                </div>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={isAlertOpen} onOpenChange={setIsAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确定要删除此任务吗？</AlertDialogTitle>
            <AlertDialogDescription>
              此操作无法撤销，任务将被永久删除。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">取消</AlertDialogCancel>
            <AlertDialogAction 
              onClick={handleDeleteConfirm} 
              className="bg-red-600 hover:bg-red-700 text-white cursor-pointer"
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
} 