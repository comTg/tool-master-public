import { CaseSensitive, ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useEditor, useEditorState } from "../editor";
import { IconButton } from "./controls";

export function FindBar() {
  const editor = useEditor();
  const find = useEditorState((s) => s.find);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const locked = useEditorState((s) => !!s.doc?.security?.locked);
  const open = !!find;
  useEffect(() => {
    if (open) input.current?.select();
  }, [open]);
  useEffect(() => {
    list.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" });
  }, [find?.index]);
  if (!find) return null;
  const { query, replacement, matchCase, hits, index } = find;
  const count = hits?.length ?? 0;
  // block 为 -1 的命中（竖排、镜像、不可见文字、水印与页眉页脚）只能定位，不能改
  const current = hits?.[index];
  const canReplace = !locked && !!current && current.block >= 0;
  const canReplaceAll = !locked && !!hits?.some((h) => h.block >= 0);

  const keys = (submit: (e: React.KeyboardEvent) => void) => (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") editor.closeFind();
    else if (e.key === "Enter") submit(e);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      input.current?.select();
    }
  };

  return (
    <div className="findbar" role="search">
      <div className="find-row">
        <input
          ref={input}
          autoFocus
          aria-label="查找"
          placeholder="查找"
          value={query}
          onChange={(e) => editor.setFind({ query: e.target.value })}
          onKeyDown={keys((e) => editor.goToHit(index + (e.shiftKey ? -1 : 1)))}
        />
        <span className="count">{query && hits ? `${count ? index + 1 : 0}/${count}` : ""}</span>
        <IconButton
          icon={CaseSensitive}
          label="区分大小写"
          active={matchCase}
          onClick={() => editor.setFind({ matchCase: !matchCase })}
        />
        <IconButton
          icon={ChevronUp}
          label="上一个 (Shift+Enter)"
          disabled={!count}
          onClick={() => editor.goToHit(index - 1)}
        />
        <IconButton
          icon={ChevronDown}
          label="下一个 (Enter)"
          disabled={!count}
          onClick={() => editor.goToHit(index + 1)}
        />
        <IconButton icon={X} label="关闭" onClick={() => editor.closeFind()} />
      </div>
      <div className="find-row">
        <input
          aria-label="替换为"
          placeholder="替换为"
          value={replacement}
          onChange={(e) => editor.setFind({ replacement: e.target.value })}
          onKeyDown={keys(() => editor.replace(false))}
        />
        <button
          type="button"
          disabled={!canReplace}
          title={current?.block === -1 ? "竖排、镜像、不可见文字和水印页眉不能在这里替换" : undefined}
          onClick={() => editor.replace(false)}
        >
          替换
        </button>
        <button type="button" disabled={!canReplaceAll} onClick={() => editor.replace(true)}>
          全部
        </button>
      </div>
      {count > 0 && (
        <ol ref={list} className="hits">
          {hits!.map((h, i) => (
            <li key={i}>
              <button type="button" aria-current={i === index} onClick={() => editor.goToHit(i)}>
                <span className="hit-page">{h.page + 1}</span>
                <span className="hit-text">
                  {h.before}
                  <mark>{h.match}</mark>
                  {h.after}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
