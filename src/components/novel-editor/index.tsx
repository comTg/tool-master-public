'use client';

import {
  EditorCommand,
  EditorCommandEmpty,
  EditorCommandItem,
  EditorCommandList,
  EditorContent,
  type EditorInstance,
  EditorRoot,
  ImageResizer,
  type JSONContent,
  handleCommandNavigation,
  handleImageDrop,
  handleImagePaste,
  DocumentTitle,
} from "novel";
import { defaultExtensions } from "./extensions";
import { useEffect, useState } from "react";
import 'katex/dist/katex.min.css';

import { ColorSelector } from "./selectors/color-selector";
import { LinkSelector } from "./selectors/link-selector";
import { MathSelector } from "./selectors/math-selector";
import { NodeSelector } from "./selectors/node-selector";
import { TextButtons } from "./selectors/text-buttons"
import { Separator } from "@/components/ui/separator";

import GenerativeMenuSwitch from "./generative/generative-menu-switch";
import { uploadFn } from "./image-upload";
import { slashCommand, suggestionItems } from "./slash-command";
import { useDebouncedCallback } from "use-debounce";

const defaultEditorContent = {
  type: 'doc',
  content: []
}

const hljs = require("highlight.js");

const extensions = [...defaultExtensions, slashCommand];

interface TiptapEditorProps {
  content: string | undefined;
  onContentChange?: (content: JSONContent, wordsCount: number) => void;
}

export function NovelEditor({ content, onContentChange }: TiptapEditorProps) {
  const [initialContent, setInitialContent] = useState<JSONContent | undefined>();

  const [openNode, setOpenNode] = useState(false);
  const [openColor, setOpenColor] = useState(false);
  const [openLink, setOpenLink] = useState(false);
  const [openAI, setOpenAI] = useState(false);

  const handleCreate = ({ editor }: { editor: EditorInstance }) => {
    console.log('yyyyy:', initialContent)
    const firstNode = editor.state.doc.firstChild;
    console.log('xxxxxxxx:', firstNode, firstNode?.type.name, DocumentTitle.name)
    if (!firstNode || firstNode.type.name !== DocumentTitle.name) {
      // editor.commands.setContent(`<h1></h1><p></p>`, true); // 强制设置初始内容
      // editor.commands.setNode(DocumentTitle.name); // 将第一个节点设置为标题类型
      // editor.commands.setTextSelection(0); // 将光标移到标题
    }
  }

  const handleUpdate = ({ editor }: { editor: EditorInstance }) => {
    // 也可以在这里检查和强制第一个节点是标题
    const firstNode = editor.state.doc.firstChild;
    console.log('handle update:', firstNode, firstNode?.type.name, DocumentTitle.name)
    if (firstNode && firstNode.type.name !== DocumentTitle.name) {
        // 这种强制修改可能比较粗暴，需要小心处理用户体验
        // 考虑是否允许用户短暂修改再自动纠正，或者直接阻止修改
    }
    debouncedUpdates(editor);
  }

  //Apply Codeblock Highlighting on the HTML from editor.getHTML()
  const highlightCodeblocks = (content: string) => {
    const doc = new DOMParser().parseFromString(content, "text/html");
    doc.querySelectorAll("pre code").forEach((el) => {
      // @ts-ignore
      // https://highlightjs.readthedocs.io/en/latest/api.html?highlight=highlightElement#highlightelement
      hljs.highlightElement(el);
    });
    return new XMLSerializer().serializeToString(doc);
  };

  const debouncedUpdates = useDebouncedCallback(async (editor: EditorInstance) => {
    const json = editor.getJSON();
    const wordsCount = editor.storage.characterCount.words();
    onContentChange?.(json, wordsCount);
    // window.localStorage.setItem("html-content", highlightCodeblocks(editor.getHTML()));
    // window.localStorage.setItem("novel-content", JSON.stringify(json));
    // window.localStorage.setItem("markdown", editor.storage.markdown.getMarkdown());
  }, 1000);

  useEffect(() => {
    if (content) setInitialContent(JSON.parse(content));
    else setInitialContent(defaultEditorContent);
  }, [])

  if (!initialContent) return null;

  return (
    <EditorRoot>
      <EditorContent
        initialContent={initialContent}
        extensions={extensions}
        className="relative min-h-[500px] h-full w-full overflow-y-auto border-muted bg-background sm:mb-[calc(20vh)] sm:rounded-lg"
        onCreate={handleCreate}
        onUpdate={handleUpdate}
        editorProps={{
          handleDOMEvents: {
            keydown: (_view, event) => handleCommandNavigation(event),
          },
          handlePaste: (view, event) => handleImagePaste(view, event, uploadFn),
          handleDrop: (view, event, _slice, moved) => handleImageDrop(view, event, moved, uploadFn),
          attributes: {
            class:
              "prose prose-lg dark:prose-invert prose-headings:font-title font-default focus:outline-none max-w-full",
          },
        }}
        slotAfter={<ImageResizer />}
      >
        <EditorCommand className="z-50 h-auto max-h-[330px] overflow-y-auto rounded-md border border-muted bg-background px-1 py-2 transition-all">
          <EditorCommandEmpty className="px-2 text-muted-foreground">No results</EditorCommandEmpty>
          <EditorCommandList>
            {suggestionItems.map((item) => (
              <EditorCommandItem
                value={item.title}
                onCommand={(val) => item && item.command && item.command(val)}
                className="flex w-full items-center space-x-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent aria-selected:bg-accent"
                key={item.title}
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-md border border-muted bg-background">
                  {item.icon}
                </div>
                <div>
                  <p className="font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">{item.description}</p>
                </div>
              </EditorCommandItem>
            ))}
          </EditorCommandList>
        </EditorCommand>
        <GenerativeMenuSwitch open={openAI} onOpenChange={setOpenAI}>
          <Separator orientation="vertical" />
          <NodeSelector open={openNode} onOpenChange={setOpenNode} />
          <Separator orientation="vertical" />

          <LinkSelector open={openLink} onOpenChange={setOpenLink} />
          <Separator orientation="vertical" />
          <MathSelector />
          <Separator orientation="vertical" />
          <TextButtons />
          <Separator orientation="vertical" />
          <ColorSelector open={openColor} onOpenChange={setOpenColor} />
        </GenerativeMenuSwitch>
      </EditorContent>
    </EditorRoot>
  )




}
