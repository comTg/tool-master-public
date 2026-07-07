'use client';

import React, { useState, useCallback } from 'react';
import { Note, getAllNotes, addNote, deleteNote } from '@/lib/db';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { saveAs } from 'file-saver';
import { Download, PanelLeftClose, PanelRightOpen } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface NoteListSidebarProps {
  onSelectNote: (note: Note) => void;
  currentNoteId?: number;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  onNoteDeleted?: (id: number) => void;
}

export function NoteListSidebar({
  onSelectNote,
  currentNoteId,
  isCollapsed,
  onToggleCollapse,
  onNoteDeleted,
}: NoteListSidebarProps) {
  const notes = useLiveQuery(getAllNotes, [], [] as Note[]);
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);

  const handleAddNote = useCallback(async () => {
    if (!newNoteTitle.trim()) {
      toast.error('笔记标题不能为空');
      return;
    }
    try {
      const newId = await addNote(newNoteTitle, JSON.stringify({ type: 'doc', content: [] }));
      const allNotes = await getAllNotes();
      const addedNote = allNotes.find((note) => note.id === newId);
      if (addedNote) {
        onSelectNote(addedNote);
      }
      setNewNoteTitle('');
    } catch (error) {
      console.error('Failed to add note:', error);
      toast.error('新建笔记失败，请重试');
    }
  }, [newNoteTitle, onSelectNote]);

  const handleDeleteNote = useCallback((id: number, event: React.MouseEvent) => {
    event.stopPropagation();
    setPendingDeleteId(id);
  }, []);

  const confirmDeleteNote = useCallback(async () => {
    if (pendingDeleteId == null) return;
    const idToDelete = pendingDeleteId;
    try {
      await deleteNote(idToDelete);
      // 通知父组件:若删除的是当前打开的笔记,需清空编辑器(FUNC-08)
      onNoteDeleted?.(idToDelete);
    } catch (error) {
      console.error('Failed to delete note:', error);
      toast.error('删除笔记失败');
    } finally {
      setPendingDeleteId(null);
    }
  }, [pendingDeleteId, onNoteDeleted]);

  const handleExportNotes = useCallback(async () => {
    if (!notes || notes.length === 0) {
      toast.error('没有笔记可以导出');
      return;
    }
    try {
      const dataStr = JSON.stringify(notes, null, 2);
      const blob = new Blob([dataStr], { type: 'application/json' });
      saveAs(blob, 'notes_export.json');
    } catch (error) {
      console.error('Failed to export notes:', error);
      toast.error('导出笔记失败');
    }
  }, [notes]);

  if (isCollapsed) {
    return (
      <div className="p-2 flex justify-center items-start">
        <Button variant="ghost" size="icon" onClick={onToggleCollapse} title="展开侧边栏">
          <PanelRightOpen className="h-5 w-5" />
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b">
        <div className="flex justify-between items-center mb-2">
          <h2 className="text-lg font-semibold">笔记列表</h2>
          <Button variant="ghost" size="icon" onClick={onToggleCollapse} title="折叠侧边栏">
            <PanelLeftClose className="h-5 w-5" />
          </Button>
        </div>
        <Input
          type="text"
          placeholder="新笔记标题..."
          value={newNoteTitle}
          onChange={(e) => setNewNoteTitle(e.target.value)}
          className="mb-2"
        />
        <Button onClick={handleAddNote} className="w-full mb-2">
          创建新笔记
        </Button>
        <Button onClick={handleExportNotes} variant="outline" className="w-full">
          <Download className="mr-2 h-4 w-4" />
          导出所有笔记
        </Button>
      </div>
      <div className="flex-grow overflow-y-auto">
        {notes && notes.length > 0 ? (
          <ul>
            {notes.map((note) => (
              <li
                key={note.id}
                className={`p-3 cursor-pointer hover:bg-muted ${
                  note.id === currentNoteId ? 'bg-accent hover:bg-accent' : ''
                }`}
                onClick={() => onSelectNote(note)}
              >
                <div className="flex justify-between items-center">
                  <span className="font-medium truncate w-3/4" title={note.title}>
                    {note.title}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => handleDeleteNote(note.id!, e)}
                    className="text-red-500 hover:text-red-700 p-1"
                  >
                    删除
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {new Date(note.updatedAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-4 text-center text-muted-foreground">没有笔记，快来创建吧！</p>
        )}
      </div>

      <AlertDialog
        open={pendingDeleteId !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteId(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除笔记</AlertDialogTitle>
            <AlertDialogDescription>确定要删除这个笔记吗？此操作无法撤销。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteNote}>删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
} 