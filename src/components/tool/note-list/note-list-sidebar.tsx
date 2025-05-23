'use client';

import React, { useState, useCallback } from 'react';
import { Note, getAllNotes, addNote, deleteNote } from '@/lib/db';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { saveAs } from 'file-saver';
import { Download, PanelLeftClose, PanelRightOpen } from 'lucide-react';

interface NoteListSidebarProps {
  onSelectNote: (note: Note) => void;
  currentNoteId?: number;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

export function NoteListSidebar({
  onSelectNote,
  currentNoteId,
  isCollapsed,
  onToggleCollapse,
}: NoteListSidebarProps) {
  const notes = useLiveQuery(getAllNotes, [], [] as Note[]);
  const [newNoteTitle, setNewNoteTitle] = useState('');

  const handleAddNote = useCallback(async () => {
    if (!newNoteTitle.trim()) {
      alert('笔记标题不能为空');
      return;
    }
    const newId = await addNote(newNoteTitle, JSON.stringify({ type: 'doc', content: [] }));
    if (newId) {
      const allNotes = await getAllNotes();
      const addedNote = allNotes.find((note) => note.id === newId);
      if (addedNote) {
        onSelectNote(addedNote);
      }
      setNewNoteTitle('');
    }
  }, [newNoteTitle, onSelectNote]);

  const handleDeleteNote = useCallback(async (id: number, event: React.MouseEvent) => {
    event.stopPropagation();
    if (confirm('确定要删除这个笔记吗？')) {
      await deleteNote(id);
    }
  }, []);

  const handleExportNotes = useCallback(async () => {
    if (!notes || notes.length === 0) {
      alert('没有笔记可以导出。');
      return;
    }
    try {
      const dataStr = JSON.stringify(notes, null, 2);
      const blob = new Blob([dataStr], { type: 'application/json' });
      saveAs(blob, 'notes_export.json');
    } catch (error) {
      console.error('Failed to export notes:', error);
      alert('导出笔记失败。');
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
                className={`p-3 cursor-pointer hover:bg-gray-100 ${
                  note.id === currentNoteId ? 'bg-blue-100 hover:bg-blue-200' : ''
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
                <p className="text-xs text-gray-500 mt-1">
                  {new Date(note.updatedAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-4 text-center text-gray-500">没有笔记，快来创建吧！</p>
        )}
      </div>
    </div>
  );
} 