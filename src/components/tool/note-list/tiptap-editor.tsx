'use client';

import React, { useEffect, useRef } from 'react';
import { useEditor, EditorContent, JSONContent, Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import BoldExtension from '@tiptap/extension-bold';
import ItalicExtension from '@tiptap/extension-italic';
import StrikeExtension from '@tiptap/extension-strike';
import CodeExtension from '@tiptap/extension-code';
import HeadingExtension from '@tiptap/extension-heading';
import BulletListExtension from '@tiptap/extension-bullet-list';
import OrderedListExtension from '@tiptap/extension-ordered-list';
import CodeBlockExtension from '@tiptap/extension-code-block';
import BlockquoteExtension from '@tiptap/extension-blockquote';
import HistoryExtension from '@tiptap/extension-history';
import { Note, updateNote } from '@/lib/db';
import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  SquareCode,
  Quote,
  Undo,
  Redo,
} from 'lucide-react';

interface TiptapEditorProps {
  note: Note | null;
  onContentChange?: (content: JSONContent) => void;
}

const TipTapMenuBar = ({ editor }: { editor: Editor | null }) => {
  if (!editor) {
    return null;
  }

  const menuItems = [
    { name: 'Bold', icon: Bold, action: () => editor.chain().focus().toggleBold().run(), isActive: editor.isActive('bold') },
    { name: 'Italic', icon: Italic, action: () => editor.chain().focus().toggleItalic().run(), isActive: editor.isActive('italic') },
    { name: 'Strikethrough', icon: Strikethrough, action: () => editor.chain().focus().toggleStrike().run(), isActive: editor.isActive('strike') },
    { name: 'Code', icon: Code, action: () => editor.chain().focus().toggleCode().run(), isActive: editor.isActive('code') },
    { name: 'Heading 1', icon: Heading1, action: () => editor.chain().focus().toggleHeading({ level: 1 }).run(), isActive: editor.isActive('heading', { level: 1 }) },
    { name: 'Heading 2', icon: Heading2, action: () => editor.chain().focus().toggleHeading({ level: 2 }).run(), isActive: editor.isActive('heading', { level: 2 }) },
    { name: 'Heading 3', icon: Heading3, action: () => editor.chain().focus().toggleHeading({ level: 3 }).run(), isActive: editor.isActive('heading', { level: 3 }) },
    { name: 'Bullet List', icon: List, action: () => editor.chain().focus().toggleBulletList().run(), isActive: editor.isActive('bulletList') },
    { name: 'Ordered List', icon: ListOrdered, action: () => editor.chain().focus().toggleOrderedList().run(), isActive: editor.isActive('orderedList') },
    { name: 'Code Block', icon: SquareCode, action: () => editor.chain().focus().toggleCodeBlock().run(), isActive: editor.isActive('codeBlock') },
    { name: 'Blockquote', icon: Quote, action: () => editor.chain().focus().toggleBlockquote().run(), isActive: editor.isActive('blockquote') },
    { name: 'Undo', icon: Undo, action: () => editor.chain().focus().undo().run(), canBeDisabled: true, isDisabled: !editor.can().undo() },
    { name: 'Redo', icon: Redo, action: () => editor.chain().focus().redo().run(), canBeDisabled: true, isDisabled: !editor.can().redo() },
  ];

  return (
    <div className="tiptap-menubar flex flex-wrap gap-1 p-2 border-b border-gray-300 bg-gray-50 rounded-t-md">
      {menuItems.map((item) => (
        <button
          key={item.name}
          onClick={item.action}
          disabled={item.canBeDisabled && item.isDisabled}
          className={`p-2 rounded hover:bg-gray-200 ${
            item.isActive ? 'bg-gray-300' : ''
          } ${
            (item.canBeDisabled && item.isDisabled) ? 'opacity-50 cursor-not-allowed' : ''
          }`}
          title={item.name}
        >
          <item.icon size={18} />
        </button>
      ))}
    </div>
  );
};

export function TiptapEditor({ note, onContentChange }: TiptapEditorProps) {
  const debounceTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        bold: false,
        italic: false,
        strike: false,
        code: false,
        heading: false,
        bulletList: false,
        orderedList: false,
        codeBlock: false,
        blockquote: false,
        history: false,
      }),
      BoldExtension,
      ItalicExtension,
      StrikeExtension,
      CodeExtension,
      HeadingExtension.configure({
        levels: [1, 2, 3],
      }),
      BulletListExtension,
      OrderedListExtension,
      CodeBlockExtension,
      BlockquoteExtension,
      HistoryExtension,
    ] as any,
    content: '',
    editable: true,
    onUpdate: ({ editor: currentEditor }) => {
      if (debounceTimeoutRef.current) {
        clearTimeout(debounceTimeoutRef.current);
      }
      debounceTimeoutRef.current = setTimeout(async () => {
        if (note && note.id) {
          const jsonContent = currentEditor.getJSON();
          await updateNote(note.id, note.title, JSON.stringify(jsonContent));
          if (onContentChange) {
            onContentChange(jsonContent);
          }
          console.log('Note updated automatically');
        }
      }, 1000);
    },
  }, [note]);

  useEffect(() => {
    if (editor && note && note.content) {
      try {
        const parsedContent = JSON.parse(note.content);
        if (JSON.stringify(editor.getJSON()) !== JSON.stringify(parsedContent)) {
            editor.commands.setContent(parsedContent, false);
        }
      } catch (e) {
        console.error('Failed to parse note content:', e);
        editor.commands.setContent('<p>无法加载笔记内容。</p>', false);
      }
    } else if (editor && !note) {
      if (!editor.isEmpty) {
        editor.commands.clearContent(false);
      }
    }
  }, [note, editor]);

  useEffect(() => {
    return () => {
      if (debounceTimeoutRef.current) {
        clearTimeout(debounceTimeoutRef.current);
      }
    };
  }, []);

  if (!editor) {
    return <p>编辑器加载中...</p>;
  }

  return (
    <div className="tiptap-editor-wrapper border border-gray-300 rounded-md shadow-sm h-full flex flex-col">
      <TipTapMenuBar editor={editor} />
      <EditorContent editor={editor} className="flex-grow overflow-y-auto p-4 prose max-w-none" />
    </div>
  );
} 