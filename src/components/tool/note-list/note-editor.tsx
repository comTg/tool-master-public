'use client';

import { Note, updateNote } from '@/lib/db';
import { JSONContent } from 'novel';
import { useEffect, useState } from "react";
import { NovelEditor } from '@/components/novel-editor';




interface TiptapEditorProps {
  note: Note | null;
  onContentChange?: () => void;
}

export function NoteEditor ({ note, onContentChange }: TiptapEditorProps) {
  const [saveStatus, setSaveStatus] = useState("Saved");
  const [charsCount, setCharsCount] = useState<number | undefined>(0);

  const handleContentChange = async (content: JSONContent, wordsCount: number) => {
    if (note && note.id) {
      const jsonContent = JSON.stringify(content);
      await updateNote(note.id, note.title, jsonContent);
      setCharsCount(wordsCount);
      if (onContentChange) {
        onContentChange();
      }
      setSaveStatus("Saved");
      console.log('Note updated automatically');
    }
  }

  return (
    <div className="relative w-full max-w-screen-lg h-full overflow-y-auto">
      <div className="flex absolute right-5 top-5 z-10 mb-5 gap-2">
        <div className="rounded-lg bg-accent px-2 py-1 text-sm text-muted-foreground">{saveStatus}</div>
        <div className={charsCount ? "rounded-lg bg-accent px-2 py-1 text-sm text-muted-foreground" : "hidden"}>
          {charsCount} Words
        </div>
      </div>
      <NovelEditor content={note?.content} onContentChange={handleContentChange} />
    </div>
  )
}
