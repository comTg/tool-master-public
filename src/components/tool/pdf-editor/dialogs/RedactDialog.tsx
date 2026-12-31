import type { FindHit } from "@/lib/pdf-editor/protocol";
// 搜索涂黑：按词或预设格式查找，勾选后生成 redact 标记；真正删除由工具条的「应用涂黑」完成。
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useEditor, useEditorState } from "../editor";
import { Check, Problem, Shell, useTask } from "./common";

const PRESETS = [
  ["phone", "手机号", String.raw`(?<!\d)1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)`],
  [
    "id",
    "身份证号",
    String.raw`(?<!\d)\d{6}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)`,
  ],
  ["mail", "邮箱", String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+`],
  ["card", "银行卡号", String.raw`(?<![\dXx])(?:\d{4}[ -]?){3}\d{4}(?:[ -]?\d{1,3})?(?![\dXx])`],
] as const;

export function RedactDialog() {
  const editor = useEditor();
  const task = useTask();
  const search = useTask();
  const version = useEditorState((s) => s.doc?.version);
  const [text, setText] = useState("");
  const [preset, setPreset] = useState<string | null>(null);
  const [hits, setHits] = useState<FindHit[] | null>(null);
  const [off, setOff] = useState<Set<number>>(new Set());
  const pattern = PRESETS.find((p) => p[0] === preset)?.[2];
  const query = pattern ?? text.trim();

  useEffect(() => {
    setHits(null);
    setOff(new Set());
    if (!query) return;
    let live = true;
    const timer = setTimeout(
      () => {
        void search
          .run(() => editor.ask("find", { query, regex: !!pattern }))
          .then((r) => {
            if (live && r) setHits(r);
          });
      },
      pattern ? 0 : 250,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, version]);

  const picked = hits?.filter((_, i) => !off.has(i)) ?? [];

  const mark = async () => {
    // 同一页合成一个批注，少调几次引擎
    const byPage = new Map<number, FindHit["rects"]>();
    for (const h of picked) byPage.set(h.page, [...(byPage.get(h.page) ?? []), ...h.rects]);
    for (const [page, rects] of byPage) {
      const r = await task.run(() => editor.act("annotAdd", { page, init: { type: "redact", rects } }));
      if (!r) return;
    }
    // 重新数一遍各页的标记，「应用涂黑」按钮靠它出现
    for (const page of byPage.keys()) await editor.ensureContent(editor.s.doc!.pages[page].key);
    editor.closeDialog();
    editor.goToPage(picked[0].page, picked[0].rects[0]);
    editor.toast(`已标记 ${picked.length} 处`);
  };

  return (
    <Shell
      title="搜索涂黑"
      foot={
        <>
          <Problem text={task.error ?? search.error} />
          <button type="button" onClick={() => editor.closeDialog()}>
            取消
          </button>
          <button type="button" className="primary" disabled={task.busy || !picked.length} onClick={() => void mark()}>
            标记 {picked.length} 处
          </button>
        </>
      }
    >
      <div className="dlg-search">
        <Search size={14} />
        <input
          autoFocus
          aria-label="要涂黑的内容"
          placeholder="输入要涂黑的词"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPreset(null);
          }}
        />
      </div>
      <div className="dlg-chips" role="group" aria-label="预设格式">
        {PRESETS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={preset === id}
            onClick={() => {
              setPreset(preset === id ? null : id);
              setText("");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="dlg-results">
        {!query ? null : !hits ? (
          !search.error && <span className="spinner" aria-label="正在查找" />
        ) : !hits.length ? (
          <p className="dlg-empty">{pattern ? "没有找到这种格式的内容" : "没有找到"}。图片里没做过 OCR 的字搜不到。</p>
        ) : (
          <>
            <div className="dlg-all">
              <Check
                label={`全部 ${hits.length} 处`}
                checked={!off.size}
                onChange={(v) => setOff(v ? new Set() : new Set(hits.map((_, i) => i)))}
              />
            </div>
            <ul>
              {hits.map((h, i) => (
                <li key={i}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!off.has(i)}
                      onChange={() =>
                        setOff((s) => {
                          const n = new Set(s);
                          n.delete(i) || n.add(i);
                          return n;
                        })
                      }
                    />
                    <span className="dlg-page">{h.page + 1}</span>
                    <span className="dlg-context">
                      {h.before.slice(-16)}
                      <mark>{h.match}</mark>
                      {h.after}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Shell>
  );
}
