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
      setSaveStatus("Saving");
      try {
        await updateNote(note.id, note.title, jsonContent);
        setCharsCount(wordsCount);
        if (onContentChange) {
          onContentChange();
        }
        setSaveStatus("Saved");
      } catch (error) {
        // 自动保存失败时给出可见状态(FUNC-08/FUNC-09),避免静默丢失
        console.error("Failed to save note:", error);
        setSaveStatus("Error");
      }
    }
  }

  return (
    <div className="relative w-full h-full">
      <div className="flex absolute right-5 top-5 z-10 mb-5 gap-2">
        <div
          className={`rounded-lg px-2 py-1 text-sm ${
            saveStatus === "Error"
              ? "bg-destructive/15 text-destructive"
              : "bg-accent text-muted-foreground"
          }`}
        >
          {saveStatus === "Saving" ? "保存中…" : saveStatus === "Error" ? "保存失败" : "已保存"}
        </div>
        <div className={charsCount ? "rounded-lg bg-accent px-2 py-1 text-sm text-muted-foreground" : "hidden"}>
          {charsCount} Words
        </div>
      </div>
      <NovelEditor content={note?.content} onContentChange={handleContentChange} />
    </div>
  )
}
