'use client';

import React, { useState, useCallback } from 'react';
import { NoteListSidebar } from '@/components/tool/note-list/note-list-sidebar';
import { NoteEditor } from '@/components/tool/note-list/note-editor';
import { Note } from '@/lib/db';

export default function NoteListPage() {
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  const handleSelectNote = useCallback((note: Note) => {
    setSelectedNote(note);
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarCollapsed(prev => !prev);
  }, []);

  // Callback for when editor content changes, potentially to update UI or state if needed
  const handleEditorContentChange = useCallback(() => {
    // console.log('Editor content changed in page:', content);
    // If you need to update the selectedNote in real-time in the parent for some reason,
    // you could do it here, but be cautious of performance and re-renders.
    // setSelectedNote(prev => prev ? { ...prev, content: JSON.stringify(content) } : null);
  }, []);

  return (
    <div className="flex max-h-full overflow-hidden h-screen">
      <div
        className={`border-r border-border bg-muted/40 flex flex-col transition-all duration-300 ease-in-out ${
          isSidebarCollapsed ? 'w-16' : 'w-1/4'
        }`}
      >
        <NoteListSidebar
          onSelectNote={handleSelectNote}
          currentNoteId={selectedNote?.id}
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={handleToggleSidebar}
        />
      </div>

      <div className={`p-4 flex flex-col max-h-full transition-all duration-300 ease-in-out ${isSidebarCollapsed ? 'w-[calc(100%-4rem)]' : 'w-3/4' }`}>
        {selectedNote ? (
          <NoteEditor key={selectedNote.id} note={selectedNote} onContentChange={handleEditorContentChange} />
        ) : (
          <div className="flex-grow flex items-center justify-center text-muted-foreground">
            <p className="text-xl">请从左侧选择一篇笔记进行编辑，或创建一篇新笔记。</p>
          </div>
        )}
      </div>
    </div>
  );
}
