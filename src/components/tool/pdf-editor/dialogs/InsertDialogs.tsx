import { type LinkTarget, PASSWORD_REQUIRED, type RGB, type Rect } from "@/lib/pdf-editor/protocol";
// 链接、图章、合并文档。
import { FilePlus, GripVertical, ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditor, useEditorState } from "../editor";
import { isPdf, pickFile, readImage } from "../files";
import { Check, Colors, Problem, Row, Segmented, Shell, fileSize, hex, useTask } from "./common";
import { takeMergeFiles } from "./mergeQueue";

// ---------------------------------------------------------------- 链接

/** 没写协议的补 https；脚本类协议不收 */
function toUri(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s) || /^(javascript|data|vbscript|file):/i.test(s)) return null;
  if (/^(https?|mailto|tel|ftp):/i.test(s)) return s;
  if (/^[^/@:]+@[^/@]+\.[^/@]+$/.test(s)) return `mailto:${s}`;
  return `https://${s}`;
}

export function LinkDialog({ page, rect, id }: { page: number; rect: Rect; id?: string }) {
  const editor = useEditor();
  const task = useTask();
  const total = useEditorState((s) => s.doc?.pages.length ?? 0);
  const [type, setType] = useState<"uri" | "page">("uri");
  const [uri, setUri] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    if (!id) return;
    const key = editor.s.doc?.pages[page]?.key;
    if (key)
      void editor.ensureContent(key).then((content) => {
        const link = content?.annots.find((a) => a.id === id)?.link;
        if (!link) return;
        if ("uri" in link) setUri(link.uri);
        else {
          setType("page");
          setTo(String(link.page + 1));
        }
      });
  }, []);

  const n = Number(to);
  const target: LinkTarget | null =
    type === "uri"
      ? toUri(uri)
        ? { uri: toUri(uri)! }
        : null
      : Number.isInteger(n) && n >= 1 && n <= total
        ? { page: n - 1 }
        : null;

  const save = async () => {
    if (!target) return;
    const r = await task.run<unknown>(() =>
      id ? editor.act("linkUpdate", { page, id, target }) : editor.act("linkAdd", { page, rect, target }),
    );
    if (r) editor.closeDialog();
  };
  const remove = async () => {
    if (await task.run(() => editor.act("remove", { page, annots: [id!] }))) editor.closeDialog();
  };

  return (
    <Shell
      title={id ? "编辑链接" : "添加链接"}
      size="sm"
      foot={
        <>
          {id && (
            <button type="button" className="dlg-remove" disabled={task.busy} onClick={() => void remove()}>
              删除链接
            </button>
          )}
          <Problem text={task.error} />
          <button type="button" onClick={() => editor.closeDialog()}>
            取消
          </button>
          <button type="submit" form="dlg-link" className="primary" disabled={!target || task.busy}>
            {id ? "保存" : "添加链接"}
          </button>
        </>
      }
    >
      <Segmented
        label="链接类型"
        value={type}
        options={[
          ["uri", "网址"],
          ["page", "页面"],
        ]}
        onChange={setType}
      />
      <form
        id="dlg-link"
        className="dlg-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {type === "uri" ? (
          <input
            key="uri"
            autoFocus
            aria-label="网址"
            placeholder="https://"
            value={uri}
            onChange={(e) => setUri(e.target.value)}
          />
        ) : (
          <div className="dlg-inline">
            第{" "}
            <input
              key="page"
              autoFocus
              className="dlg-num"
              inputMode="numeric"
              aria-label="目标页码"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />{" "}
            页<span className="dlg-muted">/ {total}</span>
          </div>
        )}
      </form>
    </Shell>
  );
}

// ---------------------------------------------------------------- 图章

const RED: RGB = [0.78, 0.12, 0.1];
const GREEN: RGB = [0.08, 0.5, 0.27];
const BLUE: RGB = [0.1, 0.3, 0.72];
const GRAY: RGB = [0.4, 0.43, 0.48];
const AMBER: RGB = [0.7, 0.42, 0];
const STAMPS: [string, RGB][] = [
  ["已审核", GREEN],
  ["已批准", GREEN],
  ["已付款", GREEN],
  ["草稿", GRAY],
  ["机密", RED],
  ["作废", RED],
  ["待审核", AMBER],
  ["已归档", BLUE],
  ["副本", BLUE],
];

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function Seal({ text, date, color, onClick }: { text: string; date?: string; color: RGB; onClick: () => void }) {
  return (
    <button type="button" className="dlg-seal" style={{ color: hex(color) }} onClick={onClick}>
      <b>{text}</b>
      {date && <small>{date}</small>}
    </button>
  );
}

export function StampDialog() {
  const editor = useEditor();
  const [dated, setDated] = useState(false);
  const [date, setDate] = useState(today);
  const [text, setText] = useState("");
  const [color, setColor] = useState<RGB>(RED);
  const stampDate = dated && date ? date : undefined;

  const choose = (spec: Parameters<typeof editor.setStamp>[0]) => {
    editor.closeDialog();
    editor.setStamp(spec);
  };
  const image = () =>
    void pickFile("image/*").then(async (f) => {
      if (!f) return;
      try {
        const { bytes, mime } = await readImage(f);
        choose({ image: { bytes, mime } });
      } catch {
        editor.toast("读不了这张图片", "warn");
      }
    });

  return (
    <Shell title="图章" size="sm">
      <div className="dlg-seals">
        {STAMPS.map(([label, c]) => (
          <Seal
            key={label}
            text={label}
            date={stampDate}
            color={c}
            onClick={() => choose({ text: label, date: stampDate, color: c })}
          />
        ))}
      </div>
      <div className="dlg-inline">
        <Check label="带日期" checked={dated} onChange={setDated} />
        {dated && <input type="date" aria-label="图章日期" value={date} onChange={(e) => setDate(e.target.value)} />}
      </div>
      <form
        className="dlg-form dlg-sub"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) choose({ text: text.trim(), date: stampDate, color });
        }}
      >
        <div className="dlg-inline">
          <input
            className="dlg-grow"
            aria-label="自定义图章文字"
            placeholder="自定义文字"
            maxLength={24}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" disabled={!text.trim()}>
            使用
          </button>
        </div>
        <Colors label="图章颜色" value={color} presets={[RED, GREEN, BLUE, AMBER, GRAY]} onChange={setColor} />
      </form>
      <button type="button" className="dlg-file" onClick={image}>
        <ImagePlus size={14} />
        <span>图片图章</span>
      </button>
    </Shell>
  );
}

// ---------------------------------------------------------------- 合并

interface Source {
  id: number;
  name: string;
  bytes: Uint8Array;
  locked: boolean;
  password: string;
  wrong: boolean;
}

/** trailer 与交叉引用流字典都是明文，有 /Encrypt 就先要密码 */
const looksEncrypted = (bytes: Uint8Array) => /\/Encrypt[\s\d<]/.test(new TextDecoder("latin1").decode(bytes));

let serial = 0;

export function MergeDialog() {
  const editor = useEditor();
  const task = useTask();
  const total = useEditorState((s) => s.doc?.pages.length ?? 0);
  const [files, setFiles] = useState<Source[]>([]);
  /** 插在第几页之前 */
  const [at, setAt] = useState(total);
  const [moving, setMoving] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const add = async (picked: File[]) => {
    const pdfs = picked.filter(isPdf);
    if (pdfs.length < picked.length) task.setError("只能合并 PDF");
    const loaded = await Promise.all(
      pdfs.map(async (f) => {
        const bytes = new Uint8Array(await f.arrayBuffer());
        return { id: ++serial, name: f.name, bytes, locked: looksEncrypted(bytes), password: "", wrong: false };
      }),
    );
    setFiles((old) => [...old, ...loaded]);
  };
  const choose = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/pdf,.pdf";
    input.multiple = true;
    input.onchange = () => void add([...(input.files ?? [])]);
    input.click();
  };
  useEffect(() => {
    const queued = takeMergeFiles();
    if (queued.length) void add(queued);
  }, []);

  const reorder = (id: number) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setMoving(id);
    const move = (ev: PointerEvent) => {
      const rows = [...list.current!.children] as HTMLElement[];
      const to = rows.findIndex((el) => {
        const r = el.getBoundingClientRect();
        return ev.clientY < r.bottom;
      });
      setFiles((old) => {
        const from = old.findIndex((f) => f.id === id);
        const target = to < 0 ? old.length - 1 : to;
        if (from === target || from < 0) return old;
        const next = [...old];
        next.splice(target, 0, ...next.splice(from, 1));
        return next;
      });
    };
    const up = () => {
      setMoving(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const nudge = (i: number, by: number) =>
    setFiles((old) => {
      const next = [...old];
      const j = i + by;
      if (j < 0 || j >= next.length) return old;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const patch = (id: number, p: Partial<Source>) =>
    setFiles((old) => old.map((f) => (f.id === id ? { ...f, ...p } : f)));

  const merge = async () => {
    let index = at;
    const added: string[] = [];
    for (const f of files) {
      const before = editor.s.doc!.pages.length;
      let failure = "";
      const toast = editor.s.toast?.id;
      const doc = await task.run(async () => {
        const r = await editor.act("pageMerge", { bytes: f.bytes, at: index, password: f.password || undefined });
        const t = editor.s.toast;
        if (!r && t && t.id !== toast) failure = t.text;
        return r;
      });
      if (!doc) {
        // 前面成功的已经合进去了，从列表里拿掉，下次接着合剩下的
        setFiles((old) =>
          old
            .slice(old.findIndex((x) => x.id === f.id))
            .map((x) =>
              x.id === f.id && failure.includes(PASSWORD_REQUIRED) ? { ...x, locked: true, wrong: !!f.password } : x,
            ),
        );
        task.setError(
          failure.includes(PASSWORD_REQUIRED)
            ? f.password
              ? `「${f.name}」密码不正确`
              : `「${f.name}」需要密码`
            : `「${f.name}」${failure}`,
        );
        setAt(index);
        return;
      }
      const count = doc.pages.length - before;
      added.push(...doc.pages.slice(index, index + count).map((p) => p.key));
      index += count;
    }
    editor.store.set({ pageSel: added, current: at });
    editor.goToPage(at);
    editor.closeDialog();
    editor.toast(`已合并 ${added.length} 页`);
  };

  return (
    <Shell
      title="合并文档"
      onFiles={(f) => void add(f)}
      foot={
        <>
          <Problem text={task.error} />
          <button type="button" onClick={() => editor.closeDialog()}>
            取消
          </button>
          <button type="button" className="primary" disabled={task.busy || !files.length} onClick={() => void merge()}>
            {task.busy ? "合并中…" : files.length ? `合并 ${files.length} 个文件` : "合并"}
          </button>
        </>
      }
    >
      {files.length > 0 && (
        <ul className="dlg-list dlg-files" ref={list}>
          {files.map((f, i) => (
            <li key={f.id} className={moving === f.id ? "dlg-item dlg-moving" : "dlg-item"}>
              <button
                type="button"
                className="dlg-grip"
                aria-label={`移动 ${f.name}（上下键）`}
                title="拖动排序"
                onPointerDown={reorder(f.id)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    e.preventDefault();
                    nudge(i, e.key === "ArrowUp" ? -1 : 1);
                  }
                }}
              >
                <GripVertical size={14} />
              </button>
              <strong title={f.name}>{f.name}</strong>
              {f.locked && (
                <input
                  type="password"
                  autoComplete="off"
                  aria-label={`${f.name} 的密码`}
                  aria-invalid={f.wrong}
                  placeholder="密码"
                  value={f.password}
                  onChange={(e) => patch(f.id, { password: e.target.value, wrong: false })}
                />
              )}
              <span>{fileSize(f.bytes.length)}</span>
              <button
                type="button"
                className="icon"
                aria-label={`移除 ${f.name}`}
                title="移除"
                onClick={() => setFiles(files.filter((x) => x.id !== f.id))}
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className={files.length ? "dlg-file" : "dlg-file dlg-dropzone"} onClick={choose}>
        <FilePlus size={15} />
        <span>{files.length ? "添加文件" : "选择或拖入 PDF"}</span>
      </button>
      <Row label="插入到">
        <select aria-label="插入位置" value={at} onChange={(e) => setAt(Number(e.target.value))}>
          <option value={total}>末尾</option>
          <option value={0}>开头</option>
          {Array.from({ length: Math.max(0, total - 1) }, (_, i) => (
            <option key={i} value={i + 1}>
              第 {i + 1} 页之后
            </option>
          ))}
        </select>
      </Row>
    </Shell>
  );
}
