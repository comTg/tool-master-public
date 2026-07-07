import Dexie, { Table } from 'dexie';

export interface Note {
  id?: number; // 主键，自增
  title: string;
  content: string; // Tiptap 的 JSON 内容
  createdAt: Date;
  updatedAt: Date;
}

export class MySubClassedDexie extends Dexie {
  notes!: Table<Note>;

  constructor() {
    super('noteAppDB');
    this.version(1).stores({
      notes: '++id, title, createdAt, updatedAt' // 主键 id 自增，并为 title, createdAt, updatedAt 创建索引
    });
  }
}

export const db = new MySubClassedDexie();

// 添加笔记(写操作:记录日志后 rethrow,由调用处 toast 提示失败,不再静默吞错)FUNC-09
export async function addNote(title: string, content: string): Promise<number> {
  try {
    const newNote: Note = {
      title,
      content,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const id = await db.notes.add(newNote);
    return id as number;
  } catch (error) {
    console.error('Failed to add note: ', error);
    throw error;
  }
}

// 更新笔记(写操作:rethrow 交调用处处理)FUNC-09
export async function updateNote(id: number, title: string, content: string): Promise<number> {
  try {
    await db.notes.update(id, { title, content, updatedAt: new Date() });
    return id;
  } catch (error) {
    console.error(`Failed to update note ${id}: `, error);
    throw error;
  }
}

// 获取单个笔记
export async function getNoteById(id: number): Promise<Note | undefined> {
  try {
    const note = await db.notes.get(id);
    return note;
  } catch (error) {
    console.error(`Failed to get note ${id}: `, error);
    return undefined;
  }
}

// 获取所有笔记，按更新时间降序排列
export async function getAllNotes(): Promise<Note[]> {
  try {
    const notes = await db.notes.orderBy('updatedAt').reverse().toArray();
    return notes;
  } catch (error) {
    console.error('Failed to get all notes: ', error);
    return [];
  }
}

// 删除笔记(写操作:rethrow 交调用处处理)FUNC-09
export async function deleteNote(id: number): Promise<void> {
  try {
    await db.notes.delete(id);
  } catch (error) {
    console.error(`Failed to delete note ${id}: `, error);
    throw error;
  }
} 