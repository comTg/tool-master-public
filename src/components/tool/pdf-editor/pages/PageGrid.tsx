import type { PageInfo } from "@/lib/pdf-editor/protocol";
// 「页面」分类下替换连续画布的网格视图：选择、框选、拖动排序和页面级操作。
import { Check, Copy, FileInput, FileOutput, FilePlus, RotateCcw, RotateCw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PageCanvas } from "../components/PageCanvas";
import { queueMergeFiles } from "../dialogs/mergeQueue";
import { type Editor, useEditor, useEditorState } from "../editor";
import { isPdf } from "../files";
import "./pages.css";

const MIN_SIZE = 110;
const MAX_SIZE = 380;
/** 切换分类会卸载网格，缩略图大小记在模块里 */
let lastSize = 240;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 回到连续视图并停在这一页 */
function openPage(editor: Editor, page: number) {
  editor.setTab("home");
  editor.goToPage(page);
}

function Card({
  page,
  size,
  selected,
  dragging,
  onPointerDown,
  onOpen,
}: {
  page: PageInfo;
  size: number;
  selected: boolean;
  dragging: boolean;
  onPointerDown: (e: React.PointerEvent) => void;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    // rootMargin 只对 root 生效，root 必须是滚动容器本身
    const observer = new IntersectionObserver((list) => setNear(list[list.length - 1].isIntersecting), {
      root: ref.current!.closest(".pg-root"),
      rootMargin: "600px",
    });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  const k = size / Math.max(page.w, page.h);
  return (
    <div
      ref={ref}
      className={dragging ? "pg-card pg-moving" : "pg-card"}
      role="option"
      aria-selected={selected}
      aria-label={`第 ${page.index + 1} 页`}
      data-page={page.index}
      tabIndex={-1}
      onPointerDown={onPointerDown}
      onDoubleClick={onOpen}
    >
      <div className="pg-box">
        <div className="pg-paper" style={{ width: page.w * k, height: page.h * k }}>
          {near && <PageCanvas pageKey={page.key} scale={k * (window.devicePixelRatio || 1)} priority={1} />}
          {selected && (
            <span className="pg-check">
              <Check size={13} strokeWidth={3} />
            </span>
          )}
        </div>
      </div>
      <span className="pg-num">{page.index + 1}</span>
    </div>
  );
}

function AddCard({ last, size }: { last: PageInfo | undefined; size: number }) {
  const editor = useEditor();
  const [over, setOver] = useState(false);
  const k = last ? size / Math.max(last.w, last.h) : 1;
  const count = useEditorState((s) => s.doc?.pages.length ?? 0);

  const blank = async () => {
    const r = await editor.act("pageInsert", { at: count, w: last?.w, h: last?.h });
    if (r) editor.store.set({ pageSel: [r.pages[count].key], current: count });
  };
  // 拖放事件全部截在卡片上，否则 App 会把拖进来的 PDF 当成新文档打开
  const drag = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragover") {
      e.dataTransfer.dropEffect = "copy";
      setOver(true);
    } else if (e.type === "dragleave" && !e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
    else if (e.type === "drop") {
      setOver(false);
      void add([...e.dataTransfer.files].filter(isPdf));
    }
  };
  const add = async (files: File[]) => {
    if (!files.length) return editor.toast("这里只能添加 PDF", "warn");
    if (files.length === 1) return void editor.mergePdf(new Uint8Array(await files[0].arrayBuffer()), files[0].name);
    queueMergeFiles(files);
    editor.openDialog({ type: "merge" });
  };

  return (
    <div className="pg-card pg-add">
      <div className="pg-box">
        <div
          className={over ? "pg-drop pg-over" : "pg-drop"}
          style={{ width: last ? last.w * k : size * 0.7, height: last ? last.h * k : size }}
          onDragEnter={drag}
          onDragOver={drag}
          onDragLeave={drag}
          onDrop={drag}
        >
          <button type="button" onClick={() => void blank()}>
            <FilePlus size={15} />
            空白页
          </button>
          <button type="button" onClick={() => editor.openDialog({ type: "merge" })}>
            <FileInput size={15} />
            合并文件
          </button>
        </div>
      </div>
    </div>
  );
}

export function PageGrid() {
  const editor = useEditor();
  const doc = useEditorState((s) => s.doc);
  const picked = useEditorState((s) => s.pageSel);
  const [size, setSize] = useState(lastSize);
  const [annotated, setAnnotated] = useState<number[]>([]);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [drag, setDrag] = useState<{ keys: string[]; x: number; y: number; line: Box | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  /** 拖动或框选进行中，这时键盘只认 Esc */
  const tracking = useRef(false);
  const pages = doc?.pages ?? [];
  const count = pages.filter((p) => picked.includes(p.key)).length;
  const none = count === 0;

  const setPicked = (keys: string[]) => editor.store.set({ pageSel: keys });
  const pickWhere = (test: (p: PageInfo) => boolean) => setPicked(pages.filter(test).map((p) => p.key));

  useEffect(() => {
    let live = true;
    void editor.ask("comments", {}).then((list) => {
      if (live && list) setAnnotated(list.filter((p) => p.annots.some((a) => a.type !== "link")).map((p) => p.page));
    });
    return () => {
      live = false;
    };
  }, [doc?.version]);

  const card = (i: number) => root.current?.querySelector<HTMLElement>(`[data-page="${i}"]`);
  const cards = () => [...root.current!.querySelectorAll<HTMLElement>("[data-page]")];

  // 刚进来时让当前页可见
  useEffect(() => {
    card(editor.s.current)?.scrollIntoView({ block: "nearest" });
  }, []);

  /** 视口坐标 → 网格内容坐标 */
  const local = (x: number, y: number): [number, number] => {
    const r = root.current!.getBoundingClientRect();
    return [x - r.left + root.current!.scrollLeft, y - r.top + root.current!.scrollTop];
  };
  const paperBox = (el: HTMLElement): Box => {
    const r = el.querySelector(".pg-paper")!.getBoundingClientRect();
    const [left, top] = local(r.left, r.top);
    return { left, top, width: r.width, height: r.height };
  };

  /** 按下后跟踪指针，靠近上下边缘时自动滚动；Esc 取消 */
  const track = (move: (x: number, y: number) => void, up: (cancelled: boolean) => void) => {
    let last: [number, number] | null = null;
    let raf = 0;
    const tick = () => {
      const el = root.current;
      if (el && last) {
        const r = el.getBoundingClientRect();
        const d = last[1] < r.top + 40 ? -14 : last[1] > r.bottom - 40 ? 14 : 0;
        const before = el.scrollTop;
        el.scrollTop += d;
        if (el.scrollTop !== before) move(...last);
      }
      raf = requestAnimationFrame(tick);
    };
    const onMove = (e: PointerEvent) => {
      last = [e.clientX, e.clientY];
      move(...last);
    };
    const finish = (cancelled: boolean) => {
      cancelAnimationFrame(raf);
      tracking.current = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      up(cancelled);
    };
    const onUp = () => finish(false);
    const onCancel = () => finish(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        finish(true);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    tracking.current = true;
    raf = requestAnimationFrame(tick);
  };

  /** 拖动时的插入点：先定行，再按左右半边定前后 */
  const insertionAt = (x: number, y: number): { index: number; line: Box } | null => {
    const list = cards().map((el) => ({ i: Number(el.dataset.page), r: el.getBoundingClientRect() }));
    if (!list.length) return null;
    const gapY = (r: DOMRect) => (y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0);
    const best = Math.min(...list.map((c) => gapY(c.r)));
    const row = list.filter((c) => gapY(c.r) <= best + 1);
    const hit = row.find((c) => x < c.r.left + c.r.width / 2);
    const ref = hit ?? row[row.length - 1];
    const [left, top] = local(hit ? ref.r.left - 5 : ref.r.right + 3, ref.r.top + 4);
    return { index: hit ? hit.i : ref.i + 1, line: { left, top, width: 2, height: ref.r.height - 8 } };
  };

  /** 手指按下可能是要滚动网格：抬起来没挪动才算点按，逐页开关选中 */
  const tapCard = (page: PageInfo, e: React.PointerEvent) => {
    const { clientX, clientY } = e;
    const done = (ev: PointerEvent) => {
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", done);
      if (ev.type !== "pointerup" || Math.hypot(ev.clientX - clientX, ev.clientY - clientY) > 8) return;
      const sel = editor.s.pageSel;
      anchor.current = page.key;
      editor.store.set({
        pageSel: sel.includes(page.key) ? sel.filter((k) => k !== page.key) : [...sel, page.key],
        current: page.index,
      });
    };
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", done);
  };

  const downOnCard = (page: PageInfo) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (e.pointerType === "touch") return tapCard(page, e);
    e.preventDefault();
    root.current!.focus({ preventScroll: true });
    const sel = editor.s.pageSel;
    let next: string[];
    if (e.shiftKey) {
      const from = pages.findIndex((p) => p.key === anchor.current);
      const [a, b] = [from < 0 ? page.index : from, page.index].sort((m, n) => m - n);
      const span = pages.slice(a, b + 1).map((p) => p.key);
      next = e.ctrlKey || e.metaKey ? [...new Set([...sel, ...span])] : span;
    } else if (e.ctrlKey || e.metaKey) {
      next = sel.includes(page.key) ? sel.filter((k) => k !== page.key) : [...sel, page.key];
      anchor.current = page.key;
    } else {
      // 按在已选项上时先保留多选，方便整组拖走
      next = sel.includes(page.key) ? sel : [page.key];
      anchor.current = page.key;
    }
    editor.store.set({ pageSel: next, current: page.index });
    const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey;
    if (!next.includes(page.key)) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    let at: number | null = null;
    track(
      (x, y) => {
        moved ||= Math.hypot(x - sx, y - sy) > 5;
        if (!moved) return;
        const hit = insertionAt(x, y);
        at = hit?.index ?? null;
        setDrag({ keys: next, x, y, line: hit?.line ?? null });
      },
      (cancelled) => {
        setDrag(null);
        if (cancelled) return;
        if (moved && at !== null)
          editor.movePages(
            next
              .map((k) => editor.indexOf(k))
              .filter((i) => i >= 0)
              .sort((a, b) => a - b),
            at,
          );
        else if (!moved && plain) setPicked([page.key]);
      },
    );
  };

  const downOnBlank = (e: React.PointerEvent) => {
    // 手指在空白处是滚动，不框选
    if (e.button !== 0 || e.pointerType === "touch") return;
    if ((e.target as Element).closest(".pg-bar, .pg-add, [data-page]")) return;
    const el = root.current!;
    const bounds = el.getBoundingClientRect();
    // 点在滚动条上
    if (e.clientX - bounds.left > el.clientWidth) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    const keep = e.ctrlKey || e.metaKey || e.shiftKey ? editor.s.pageSel : [];
    setPicked(keep);
    const start = local(e.clientX, e.clientY);
    track(
      (x, y) => {
        const [cx, cy] = local(x, y);
        const box = {
          left: Math.min(start[0], cx),
          top: Math.min(start[1], cy),
          width: Math.abs(cx - start[0]),
          height: Math.abs(cy - start[1]),
        };
        setMarquee(box);
        const hit = cards()
          .filter((c) => {
            const p = paperBox(c);
            return (
              p.left < box.left + box.width &&
              p.left + p.width > box.left &&
              p.top < box.top + box.height &&
              p.top + p.height > box.top
            );
          })
          .map((c) => pages[Number(c.dataset.page)].key);
        setPicked([...new Set([...keep, ...hit])]);
      },
      () => setMarquee(null),
    );
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        tracking.current ||
        editor.s.dialog ||
        target.matches?.("input:not([type=range]):not([type=checkbox]), textarea, select")
      )
        return;
      const all = editor.s.doc?.pages ?? [];
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Delete" || e.key === "Backspace") {
        if (editor.s.pageSel.length && !e.repeat) void editor.deletePages();
      } else if (mod && e.key.toLowerCase() === "a") setPicked(all.map((p) => p.key));
      else if (e.key === "Escape" && editor.s.pageSel.length) setPicked([]);
      else if (e.key === "Enter" && !mod && target === root.current && all.length) openPage(editor, editor.s.current);
      else if (e.key.startsWith("Arrow") && !mod && !e.altKey && target.tagName !== "INPUT") {
        const list = cards();
        const cols = list.filter((c) => c.offsetTop === list[0]?.offsetTop).length || 1;
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key as "ArrowUp"];
        const next = all[editor.s.current + step];
        if (next) {
          editor.store.set({ current: next.index, pageSel: [next.key] });
          anchor.current = next.key;
          card(next.index)?.scrollIntoView({ block: "nearest" });
        }
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    // 捕获阶段接管，免得全局快捷键把 Ctrl+A / Delete 用到页面里的对象上
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [editor]);

  return (
    <div className="pg-root" ref={root} tabIndex={-1} onPointerDown={downOnBlank}>
      {doc && (
        <div className="pg-bar" role="toolbar" aria-label="页面选择与操作">
          <span className="pg-count">
            已选 {count} / {pages.length} 页
          </span>
          <button type="button" onClick={() => pickWhere(() => true)}>
            全选
          </button>
          <button type="button" disabled={none} onClick={() => setPicked([])}>
            取消
          </button>
          <button type="button" onClick={() => pickWhere((p) => !picked.includes(p.key))}>
            反选
          </button>
          <button type="button" onClick={() => pickWhere((p) => p.index % 2 === 0)}>
            奇数页
          </button>
          <button type="button" disabled={pages.length < 2} onClick={() => pickWhere((p) => p.index % 2 === 1)}>
            偶数页
          </button>
          <button type="button" disabled={!pages.some((p) => p.h >= p.w)} onClick={() => pickWhere((p) => p.h >= p.w)}>
            纵向页
          </button>
          <button type="button" disabled={!pages.some((p) => p.w > p.h)} onClick={() => pickWhere((p) => p.w > p.h)}>
            横向页
          </button>
          <button
            type="button"
            disabled={!annotated.length}
            onClick={() => pickWhere((p) => annotated.includes(p.index))}
          >
            含批注
          </button>
          <span className="divider" />
          <button type="button" disabled={none} onClick={() => void editor.rotatePages(-90)}>
            <RotateCcw size={14} />
            左旋
          </button>
          <button type="button" disabled={none} onClick={() => void editor.rotatePages(90)}>
            <RotateCw size={14} />
            右旋
          </button>
          <button type="button" disabled={none} onClick={() => void editor.duplicatePages()}>
            <Copy size={14} />
            复制
          </button>
          <button type="button" disabled={none} onClick={() => void editor.extractPages()}>
            <FileOutput size={14} />
            提取
          </button>
          <button
            type="button"
            className="pg-delete"
            disabled={none || count >= pages.length}
            title={none ? undefined : count >= pages.length ? "至少要保留一页" : `删除 ${count} 页 (Delete)`}
            onClick={() => void editor.deletePages()}
          >
            <Trash2 size={14} />
            删除
          </button>
          <input
            type="range"
            className="pg-size"
            aria-label="缩略图大小"
            title="缩略图大小"
            min={MIN_SIZE}
            max={MAX_SIZE}
            value={size}
            onChange={(e) => {
              lastSize = Number(e.target.value);
              setSize(lastSize);
            }}
          />
        </div>
      )}

      <div
        className="pg-grid"
        role="listbox"
        aria-label="页面"
        aria-multiselectable
        style={{ "--pg-cell": `${size + 20}px`, "--pg-size": `${size}px` } as React.CSSProperties}
      >
        {pages.map((p) => (
          <Card
            key={p.key}
            page={p}
            size={size}
            selected={picked.includes(p.key)}
            dragging={!!drag && drag.keys.includes(p.key)}
            onPointerDown={downOnCard(p)}
            onOpen={() => openPage(editor, p.index)}
          />
        ))}
        {doc && <AddCard last={pages[pages.length - 1]} size={size} />}
      </div>

      {marquee && <div className="pg-marquee" style={marquee} />}
      {drag?.line && <div className="pg-insert" style={drag.line} />}
      {drag && (
        <div className="pg-ghost" style={{ left: drag.x + 12, top: drag.y + 12 }}>
          {drag.keys.length} 页
        </div>
      )}
    </div>
  );
}
