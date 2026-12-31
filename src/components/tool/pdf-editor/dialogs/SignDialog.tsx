import type { Identity, Point, Rect } from "@/lib/pdf-editor/protocol";
// 数字签章：选或建签名身份，可附手写笔迹，签名后直接下载。
import { FileKey, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useEditor, useEditorState } from "../editor";
import { download, pickFile } from "../files";
import { Problem, Row, Shell, baseName, useTask } from "./common";

const PAD_W = 480;
const PAD_H = 160;

function Pad({ strokes, onChange }: { strokes: Point[][]; onChange: React.Dispatch<React.SetStateAction<Point[][]>> }) {
  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const svg = e.currentTarget;
    svg.setPointerCapture(e.pointerId);
    const at = (ev: { clientX: number; clientY: number }): Point => {
      const r = svg.getBoundingClientRect();
      return [
        Math.max(0, Math.min(PAD_W, ((ev.clientX - r.left) / r.width) * PAD_W)),
        Math.max(0, Math.min(PAD_H, ((ev.clientY - r.top) / r.height) * PAD_H)),
      ];
    };
    let stroke = [at(e)];
    onChange((s) => [...s, stroke]);
    const move = (ev: PointerEvent) => {
      const next = [...stroke, at(ev)];
      const old = stroke;
      stroke = next;
      onChange((s) => s.map((x) => (x === old ? next : x)));
    };
    const up = () => {
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerup", up);
      svg.removeEventListener("pointercancel", up);
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
  };
  return (
    <div className="dlg-pad">
      <svg className="pad" viewBox={`0 0 ${PAD_W} ${PAD_H}`} onPointerDown={down} aria-label="手写笔迹画板">
        <line x1={32} x2={PAD_W - 32} y1={PAD_H - 36} y2={PAD_H - 36} />
        {strokes.map((s, i) => (
          <polyline key={i} points={(s.length === 1 ? [s[0], s[0]] : s).map((p) => p.join(",")).join(" ")} />
        ))}
      </svg>
      {strokes.length > 0 && (
        <button type="button" onClick={() => onChange([])}>
          清除
        </button>
      )}
    </div>
  );
}

export function SignDialog({ page, rect, field }: { page?: number; rect?: Rect; field?: string }) {
  const editor = useEditor();
  const name = useEditorState((s) => s.fileName);
  const task = useTask();
  const protectedSource = useEditorState((s) => !!s.doc?.security);
  const [list, setList] = useState<Identity[] | null>(null);
  const [picked, setPicked] = useState("");
  const [adding, setAdding] = useState<"create" | "import" | null>(null);
  const [person, setPerson] = useState({ name: "", org: "", email: "" });
  const [p12, setP12] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [password, setPassword] = useState("");
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [reason, setReason] = useState("");

  useEffect(() => {
    void task
      .run(() => editor.ask("identities", {}))
      .then((ids) => {
        setList(ids ?? []);
        if (ids?.length) setPicked(ids[0].id);
        else setAdding("create");
      });
  }, []);

  const add = (id: Identity) => {
    setList((l) => [...(l ?? []).filter((x) => x.id !== id.id), id]);
    setPicked(id.id);
    setAdding(null);
    setPassword("");
    setP12(null);
  };
  const create = async () => {
    const id = await task.run(() =>
      editor.ask("identityCreate", {
        name: person.name.trim(),
        org: person.org.trim() || undefined,
        email: person.email.trim() || undefined,
      }),
    );
    if (id) add(id);
  };
  const importFile = async () => {
    const id = await task.run(() => editor.ask("identityImport", { p12: p12!.bytes, password }));
    if (id) add(id);
  };
  const chooseP12 = () =>
    void pickFile(".p12,.pfx,application/x-pkcs12").then(async (f) => {
      if (!f) return;
      setP12({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
      setAdding("import");
      task.setError(null);
    });

  const sign = async () => {
    // 两个方向用同一个比例归一化，宽高比才不会丢
    const scale = Math.max(PAD_W, PAD_H);
    const ink = strokes.map((s) => s.map(([x, y]): Point => [x / scale, y / scale]));
    let where: { field: string } | { page: number; rect: Rect };
    if (field) where = { field };
    else if (page !== undefined && rect) where = { page, rect };
    else {
      const at = page ?? editor.s.current;
      const p = editor.s.doc!.pages[at];
      const w = Math.min(190, p.w - 40);
      const h = 70;
      where = { page: at, rect: { x: p.w - w - 36, y: p.h - h - 36, w, h } };
    }
    const bytes = await task.run(() =>
      editor.ask("exportSigned", {
        identity: picked,
        ...where,
        reason: reason.trim() || undefined,
        strokes: ink.length ? ink : undefined,
      }),
    );
    if (!bytes) return;
    download(bytes, `${baseName(name)}-signed.pdf`);
    editor.closeDialog();
    editor.toast("已下载签名后的文件");
  };

  const identity = list?.find((i) => i.id === picked);

  return (
    <Shell
      title="数字签章"
      foot={
        <>
          <Problem text={task.error} />
          <button type="button" onClick={() => editor.closeDialog()}>
            取消
          </button>
          <button
            type="button"
            className="primary"
            disabled={task.busy || !identity || !!adding}
            onClick={() => void sign()}
          >
            签名并下载
          </button>
        </>
      }
    >
      {list && list.length > 0 && (
        <div className="dlg-list" role="radiogroup" aria-label="签名身份">
          {list.map((i) => (
            <label key={i.id} className="dlg-item">
              <input
                type="radio"
                name="dlg-identity"
                checked={picked === i.id && !adding}
                onChange={() => {
                  setPicked(i.id);
                  setAdding(null);
                }}
              />
              <strong>{i.name}</strong>
              <span>{[i.org, i.email].filter(Boolean).join(" · ")}</span>
              <time title="证书到期日">{i.expires.slice(0, 10)}</time>
            </label>
          ))}
        </div>
      )}
      <div className="dlg-inline">
        <button
          type="button"
          aria-pressed={adding === "create"}
          onClick={() => {
            setAdding("create");
            task.setError(null);
          }}
        >
          <Plus size={14} />
          新建身份
        </button>
        <button type="button" aria-pressed={adding === "import"} onClick={chooseP12}>
          <FileKey size={14} />
          导入 .p12
        </button>
      </div>
      {adding === "create" && (
        <form
          className="dlg-form dlg-sub"
          onSubmit={(e) => {
            e.preventDefault();
            if (person.name.trim()) void create();
          }}
        >
          <Row label="姓名">
            <input
              autoFocus
              aria-label="姓名"
              value={person.name}
              onChange={(e) => setPerson({ ...person, name: e.target.value })}
            />
          </Row>
          <Row label="单位">
            <input
              aria-label="单位"
              value={person.org}
              onChange={(e) => setPerson({ ...person, org: e.target.value })}
            />
          </Row>
          <Row label="邮箱">
            <input
              type="email"
              aria-label="邮箱"
              value={person.email}
              onChange={(e) => setPerson({ ...person, email: e.target.value })}
            />
          </Row>
          <Row>
            <button type="submit" disabled={task.busy || !person.name.trim()}>
              {task.busy ? "生成中…" : "生成自签名证书"}
            </button>
          </Row>
        </form>
      )}
      {adding === "import" && p12 && (
        <form
          className="dlg-form dlg-sub"
          onSubmit={(e) => {
            e.preventDefault();
            void importFile();
          }}
        >
          <Row label="文件">
            <span className="dlg-value">{p12.name}</span>
          </Row>
          <Row label="密码">
            <input
              type="password"
              autoFocus
              autoComplete="off"
              aria-label="证书密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Row>
          <Row>
            <button type="submit" disabled={task.busy}>
              {task.busy ? "导入中…" : "导入"}
            </button>
          </Row>
        </form>
      )}
      <Pad strokes={strokes} onChange={setStrokes} />
      <Row label="理由">
        <input aria-label="签名理由" list="dlg-reasons" value={reason} onChange={(e) => setReason(e.target.value)} />
        <datalist id="dlg-reasons">
          <option value="我是本文件的作者" />
          <option value="我同意本文件内容" />
          <option value="审核通过" />
        </datalist>
      </Row>
      {identity?.selfSigned && !adding && (
        <p className="dlg-warn">自签名证书在其他阅读器里会显示为「未经验证的身份」。</p>
      )}
      {protectedSource && <p className="dlg-warn">签名后的文件不带加密。</p>}
    </Shell>
  );
}
