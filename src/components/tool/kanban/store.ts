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

  // PERF-10:拖拽过程中仅更新内存(不写库),由 dragEnd 一次性持久化;
  // 同时正确重排同列/跨列的 .order(原同列分支用 order 值当数组下标,存在潜在 bug)。
  moveTask: async (taskId, status, newOrder) => {
    const tasks = [...get().tasks]
    const task = tasks.find(t => t.id === taskId)
    if (!task) return
    const oldStatus = task.status

    // 目标列(去掉被移动任务)按 order 排序,插入到 newOrder 位置
    const targetList = tasks
      .filter(t => t.status === status && t.id !== taskId)
      .sort((a, b) => a.order - b.order)
    const clamped = Math.max(0, Math.min(newOrder, targetList.length))
    const movedTask: KanbanTask = { ...task, status, updatedAt: new Date().toISOString() }
    targetList.splice(clamped, 0, movedTask)

    // 目标列重排 order
    const orderById = new Map<string, number>()
    targetList.forEach((t, i) => orderById.set(t.id, i))

    // 跨列时,旧列也重排 order
    if (oldStatus !== status) {
      tasks
        .filter(t => t.status === oldStatus && t.id !== taskId)
        .sort((a, b) => a.order - b.order)
        .forEach((t, i) => orderById.set(t.id, i))
    }

    const next = tasks.map(t => {
      if (t.id === taskId) return { ...movedTask, order: orderById.get(taskId) ?? 0 }
      if (orderById.has(t.id)) return { ...t, order: orderById.get(t.id)! }
      return t
    })

    set({ tasks: next })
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
      // FUNC-21:导入前校验结构与 id 唯一性,给出具体错误而非通用"导入失败"
      let parsed: unknown
      try {
        parsed = JSON.parse(jsonData)
      } catch {
        throw new Error('文件不是有效的 JSON')
      }
      if (!Array.isArray(parsed)) {
        throw new Error('导入数据格式错误:应为任务数组')
      }
      const validStatuses: TaskStatus[] = ['todo', 'doing', 'done']
      const seenIds = new Set<string>()
      const importedTasks: KanbanTask[] = parsed.map((item, i) => {
        if (!item || typeof item !== 'object') {
          throw new Error(`第 ${i + 1} 条数据无效`)
        }
        const t = item as Record<string, unknown>
        if (typeof t.id !== 'string' || !t.id) {
          throw new Error(`第 ${i + 1} 条缺少有效的 id`)
        }
        if (seenIds.has(t.id)) {
          throw new Error(`存在重复的任务 id:${t.id}`)
        }
        seenIds.add(t.id)
        if (typeof t.title !== 'string') {
          throw new Error(`第 ${i + 1} 条缺少 title`)
        }
        if (typeof t.status !== 'string' || !validStatuses.includes(t.status as TaskStatus)) {
          throw new Error(`第 ${i + 1} 条 status 非法(应为 todo/doing/done)`)
        }
        return {
          id: t.id,
          title: t.title,
          description: typeof t.description === 'string' ? t.description : '',
          status: t.status as TaskStatus,
          createdAt: typeof t.createdAt === 'string' ? t.createdAt : new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          order: typeof t.order === 'number' ? t.order : 0,
        }
      })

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