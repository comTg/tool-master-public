// 画布底部的浮动条：翻页、版面、夜间、缩放、放大镜。
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  File,
  Files,
  GalleryVertical,
  Minus,
  Moon,
  MoveHorizontal,
  Plus,
  ScanSearch,
} from "lucide-react";
import { useState } from "react";
import { useEditor, useEditorState } from "../editor";
import { PX_PER_PT, type ViewMode } from "../model";
import { MAX_ZOOM, MIN_ZOOM } from "./Viewer";
import { IconButton } from "./controls";

const STEPS = [25, 50, 75, 100, 125, 150, 200, 300, 400];
const VIEWS: [ViewMode, typeof File, string][] = [
  ["continuous", GalleryVertical, "连续滚动"],
  ["single", File, "单页"],
  ["spread", Files, "双页"],
];

export function BottomBar() {
  const editor = useEditor();
  const count = useEditorState((s) => s.doc?.pages.length ?? 0);
  const current = useEditorState((s) => s.current);
  const zoom = useEditorState((s) => s.zoom);
  const fit = useEditorState((s) => s.fit);
  const view = useEditorState((s) => s.view);
  const night = useEditorState((s) => s.night);
  const loupe = useEditorState((s) => s.loupe);
  const [draft, setDraft] = useState<string | null>(null);
  if (!count) return null;

  const percent = Math.round((zoom / PX_PER_PT) * 100);
  const setZoom = (z: number) => editor.store.set({ zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z)), fit: false });
  const step = (dir: 1 | -1) => {
    const next = dir > 0 ? STEPS.find((s) => s > percent) : [...STEPS].reverse().find((s) => s < percent);
    setZoom(((next ?? (dir > 0 ? percent * 1.25 : percent / 1.25)) / 100) * PX_PER_PT);
  };
  const go = (i: number) => editor.goToPage(Math.max(0, Math.min(count - 1, i)));
  const submit = () => {
    const n = Number(draft);
    if (draft && Number.isInteger(n)) go(n - 1);
    setDraft(null);
  };

  return (
    <div className="bottombar" role="toolbar" aria-label="视图">
      <IconButton icon={ChevronFirst} label="首页" disabled={current === 0} onClick={() => go(0)} />
      <IconButton
        icon={ChevronLeft}
        label="上一页"
        disabled={current === 0}
        onClick={() => go(current - (view === "spread" ? 2 : 1))}
      />
      <input
        className="page-input"
        aria-label="页码"
        inputMode="numeric"
        value={draft ?? String(current + 1)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") setDraft(null);
        }}
      />
      <span className="page-total">/ {count}</span>
      <IconButton
        icon={ChevronRight}
        label="下一页"
        disabled={current >= count - 1}
        onClick={() => go(current + (view === "spread" ? 2 : 1))}
      />
      <IconButton icon={ChevronLast} label="末页" disabled={current >= count - 1} onClick={() => go(count - 1)} />
      <span className="divider" />
      {VIEWS.map(([id, icon, label]) => (
        <IconButton
          key={id}
          icon={icon}
          label={label}
          active={view === id}
          onClick={() => editor.store.set({ view: id })}
        />
      ))}
      <IconButton icon={Moon} label="夜间模式" active={night} onClick={() => editor.store.set({ night: !night })} />
      <span className="divider" />
      <IconButton keep icon={Minus} label="缩小" onClick={() => step(-1)} />
      <select
        className="zoom"
        aria-label="缩放"
        value="now"
        onChange={(e) => {
          if (e.target.value === "fit") editor.store.set({ fit: true });
          else setZoom((Number(e.target.value) / 100) * PX_PER_PT);
        }}
      >
        <option value="now" hidden>
          {percent}%
        </option>
        {STEPS.map((s) => (
          <option key={s} value={s}>
            {s}%
          </option>
        ))}
        <option value="fit">适合宽度</option>
      </select>
      <IconButton keep icon={Plus} label="放大" onClick={() => step(1)} />
      <IconButton
        keep
        icon={MoveHorizontal}
        label="适合宽度 (Ctrl+0)"
        active={fit}
        onClick={() => editor.store.set({ fit: true })}
      />
      <IconButton icon={ScanSearch} label="放大镜" active={loupe} onClick={() => editor.store.set({ loupe: !loupe })} />
    </div>
  );
}
