"use client"

import { create } from 'zustand'
import { openDB } from 'idb'

export type TaskStatus = 'todo' | 'doing' | 'done'

export interface KanbanTask {
  id: string
  title: string
  description: string
  status: TaskStatus
  createdAt: string
  updatedAt: string
  order: number
}

interface KanbanState {
  tasks: KanbanTask[]
  isLoading: boolean
  initialize: () => Promise<void>
  addTask: (task: Omit<KanbanTask, 'id' | 'createdAt' | 'updatedAt' | 'order'>) => Promise<KanbanTask>
  updateTask: (taskId: string, updates: Partial<Omit<KanbanTask, 'id' | 'createdAt' | 'updatedAt'>>) => Promise<KanbanTask>
  deleteTask: (taskId: string) => Promise<void>
  moveTask: (taskId: string, status: TaskStatus, newOrder: number) => Promise<void>
  reorderTasks: (tasks: KanbanTask[]) => Promise<void>
  exportData: () => Promise<string>
  importData: (jsonData: string) => Promise<void>
}

const DB_NAME = 'kanban-db'
const DB_VERSION = 1
const STORE_NAME = 'tasks'

const openKanbanDB = async () => {
  return openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
        store.createIndex('status', 'status', { unique: false })
        store.createIndex('createdAt', 'createdAt', { unique: false })
      }
    }
  })
}

export const useKanbanStore = create<KanbanState>((set, get) => ({
  tasks: [],
  isLoading: true,

  initialize: async () => {
    try {
      const db = await openKanbanDB()
      const tasks = await db.getAll(STORE_NAME)
      set({ tasks, isLoading: false })
    } catch (error) {
      console.error('Failed to initialize kanban store:', error)
      set({ isLoading: false })
    }
  },

  addTask: async (task) => {
    const newTask: KanbanTask = {
      ...task,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      order: get().tasks.filter(t => t.status === task.status).length
    }

    try {
      const db = await openKanbanDB()
      await db.add(STORE_NAME, newTask)
      set({ tasks: [...get().tasks, newTask] })
      return newTask
    } catch (error) {
      console.error('Failed to add task:', error)
      throw error
    }
  },

  updateTask: async (taskId, updates) => {
    const task = get().tasks.find(t => t.id === taskId)
    if (!task) throw new Error(`Task with ID ${taskId} not found`)

    const updatedTask: KanbanTask = {
      ...task,
      ...updates,
      updatedAt: new Date().toISOString()
    }

    try {
      const db = await openKanbanDB()
      await db.put(STORE_NAME, updatedTask)
      set({ tasks: get().tasks.map(t => t.id === taskId ? updatedTask : t) })
      return updatedTask
    } catch (error) {
      console.error('Failed to update task:', error)
      throw error
    }
  },

  deleteTask: async (taskId) => {
    try {
      const db = await openKanbanDB()
      await db.delete(STORE_NAME, taskId)
      set({ tasks: get().tasks.filter(t => t.id !== taskId) })
    } catch (error) {
      console.error('Failed to delete task:', error)
      throw error
    }
  },

  moveTask: async (taskId, status, newOrder) => {
    const tasks = [...get().tasks]
    const taskIndex = tasks.findIndex(t => t.id === taskId)
    if (taskIndex === -1) return

    const task = tasks[taskIndex]
    const oldStatus = task.status

    // 更新任务状态
    tasks[taskIndex] = {
      ...task,
      status,
      updatedAt: new Date().toISOString()
    }

    // 重新排序同列中的任务
    const statusTasks = tasks.filter(t => t.status === status)
    statusTasks.sort((a, b) => a.order - b.order)

    // 将任务从当前位置移除
    if (oldStatus === status) {
      const movedTask = statusTasks.splice(task.order, 1)[0]
      statusTasks.splice(newOrder, 0, movedTask)
    } else {
      // 添加到新状态列中
      const tasksInOldStatus = tasks.filter(t => t.status === oldStatus && t.id !== taskId)
      const tasksInNewStatus = [...statusTasks.filter(t => t.id !== taskId)]
      tasksInNewStatus.splice(newOrder, 0, tasks[taskIndex])

      // 更新旧列的排序
      tasksInOldStatus.forEach((t, i) => {
        const index = tasks.findIndex(task => task.id === t.id)
        if (index !== -1) tasks[index] = { ...tasks[index], order: i }
      })

      // 更新新列的排序
      tasksInNewStatus.forEach((t, i) => {
        const index = tasks.findIndex(task => task.id === t.id)
        if (index !== -1) tasks[index] = { ...tasks[index], order: i }
      })
    }

    // 保存到数据库并更新状态
    try {
      const db = await openKanbanDB()
      const tx = db.transaction(STORE_NAME, 'readwrite')
      
      for (const t of tasks) {
        await tx.store.put(t)
      }
      
      await tx.done
      set({ tasks })
    } catch (error) {
      console.error('Failed to move task:', error)
    }
  },

  reorderTasks: async (updatedTasks) => {
    try {
      const db = await openKanbanDB()
      const tx = db.transaction(STORE_NAME, 'readwrite')
      
      for (const task of updatedTasks) {
        await tx.store.put(task)
      }
      
      await tx.done
      set({ tasks: updatedTasks })
    } catch (error) {
      console.error('Failed to reorder tasks:', error)
    }
  },

  exportData: async () => {
    try {
      return JSON.stringify(get().tasks)
    } catch (error) {
      console.error('Failed to export data:', error)
      throw error
    }
  },

  importData: async (jsonData) => {
    try {
      const importedTasks = JSON.parse(jsonData) as KanbanTask[]
      const currentTasks = [...get().tasks]
      
      // 合并现有任务和新导入的任务
      const mergedTasks: KanbanTask[] = [...currentTasks]
      
      for (const importedTask of importedTasks) {
        const existingTaskIndex = currentTasks.findIndex(t => t.id === importedTask.id)
        
        if (existingTaskIndex !== -1) {
          // 更新现有任务，但保留其状态和排序
          mergedTasks[existingTaskIndex] = {
            ...importedTask,
            updatedAt: new Date().toISOString()
          }
        } else {
          // 添加新任务，确保order正确
          const tasksInSameStatus = mergedTasks.filter(t => t.status === importedTask.status)
          const newOrder = tasksInSameStatus.length
          
          mergedTasks.push({
            ...importedTask,
            order: newOrder,
            updatedAt: new Date().toISOString()
          })
        }
      }
      
      const db = await openKanbanDB()
      const tx = db.transaction(STORE_NAME, 'readwrite')
      
      // 先清空数据库
      await tx.store.clear()
      
      // 然后添加合并后的数据
      for (const task of mergedTasks) {
        await tx.store.add(task)
      }
      
      await tx.done
      set({ tasks: mergedTasks })
    } catch (error) {
      console.error('Failed to import data:', error)
      throw error
    }
  }
})) 