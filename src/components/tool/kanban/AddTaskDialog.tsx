"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TaskStatus, useKanbanStore } from "./store"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Plus, X } from "lucide-react"

interface AddTaskDialogProps {
  isOpen: boolean
  onClose: () => void
  initialStatus?: TaskStatus
}

const statusOptions: { value: TaskStatus; label: string }[] = [
  { value: "todo", label: "待办项" },
  { value: "doing", label: "正在做" },
  { value: "done", label: "已完成" },
]

export function AddTaskDialog({ isOpen, onClose, initialStatus = "todo" }: AddTaskDialogProps) {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [status, setStatus] = useState<TaskStatus>(initialStatus)
  
  const { addTask } = useKanbanStore()

  const handleSubmit = async () => {
    if (!title.trim()) return

    try {
      await addTask({
        title,
        description,
        status,
      })
      
      // 重置表单
      setTitle("")
      setDescription("")
      setStatus("todo")
      onClose()
    } catch (error) {
      console.error("Failed to add task:", error)
    }
  }

  return (
    <Sheet open={isOpen} onOpenChange={(open: boolean) => !open && onClose()}>
      <SheetContent className="sm:max-w-md">
        <SheetHeader>
          <SheetTitle>添加新任务</SheetTitle>
          <SheetDescription>
            创建一个新任务并将其添加到看板。
          </SheetDescription>
        </SheetHeader>
        
        <div className="mt-4 p-4 space-y-4">
          <div>
            <label htmlFor="new-title" className="text-sm font-medium">
              标题 <span className="text-red-500">*</span>
            </label>
            <Input
              id="new-title"
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="mt-1"
              placeholder="输入任务标题"
            />
          </div>
          
          <div>
            <label htmlFor="new-description" className="text-sm font-medium">
              描述
            </label>
            <textarea
              id="new-description"
              value={description}
              onChange={e => setDescription(e.target.value)}
              className="w-full mt-1 min-h-32 p-2 rounded-md border border-input bg-background"
              placeholder="输入任务描述（可选）"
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
        </div>
        
        <div className="mt-6 p-4 flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2">
          <Button
            variant="outline"
            onClick={onClose}
            className="cursor-pointer mt-2 sm:mt-0"
          >
            <X className="h-4 w-4 mr-2" />
            取消
          </Button>
          <Button 
            onClick={handleSubmit}
            disabled={!title.trim()}
            className="cursor-pointer"
          >
            <Plus className="h-4 w-4 mr-2" />
            添加
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
} 