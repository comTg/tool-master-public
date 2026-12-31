import type { Point } from "@/lib/pdf-editor/protocol";
import { useEffect, useRef, useState } from "react";
import { DialogHost } from "../dialogs/DialogHost";
import { useEditor, useEditorState } from "../editor";
import { boundsOf } from "../geom";
import type { Dialog } from "../model";

function Modal({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current!.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-label={label} onClose={onClose} onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </dialog>
  );
}

function OpenUrl({ url }: { url: string }) {
  const editor = useEditor();
  return (
    <Modal label="打开链接" onClose={() => editor.closeDialog()}>
      <h2>打开链接？</h2>
      <p className="link-target">{url}</p>
      <menu>
        <button type="button" onClick={() => editor.closeDialog()}>
          取消
        </button>
        <button
          type="button"
          className="primary"
          autoFocus
          onClick={() => {
            window.open(url, "_blank", "noopener,noreferrer");
            editor.closeDialog();
          }}
        >
          打开
        </button>
      </menu>
    </Modal>
  );
}

function Discard({ label, run }: { label: string; run: () => void }) {
  const editor = useEditor();
  return (
    <Modal label="有未导出的修改" onClose={() => editor.closeDialog()}>
      <h2>有未导出的修改</h2>
      <menu>
        <button type="button" autoFocus onClick={() => editor.closeDialog()}>
          取消
        </button>
        <button type="button" className="danger" onClick={run}>
          {label}
        </button>
      </menu>
    </Modal>
  );
}

function Unlock({ wrong }: { wrong: boolean }) {
  const editor = useEditor();
  const name = useEditorState((s) => s.fileName);
  const [value, setValue] = useState("");
  return (
    <Modal label="输入权限密码" onClose={() => editor.closeDialog()}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void editor.unlock(value);
        }}
      >
        <h2>{name}</h2>
        <input
          type="password"
          autoFocus
          aria-label="权限密码"
          placeholder="权限密码"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {wrong && (
          <p className="warn" role="alert">
            密码不正确
          </p>
        )}
        <menu>
          <button type="button" onClick={() => editor.closeDialog()}>
            取消
          </button>
          <button type="submit" className="primary" disabled={!value}>
            解除限制
          </button>
        </menu>
      </form>
    </Modal>
  );
}

function Password({ dialog }: { dialog: Extract<Dialog, { type: "password" }> }) {
  const editor = useEditor();
  const [value, setValue] = useState("");
  return (
    <Modal label="输入密码" onClose={() => editor.closeDialog()}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          // 走到密码框时已经确认过放弃修改
          if (dialog.merge === undefined) void editor.open(dialog.bytes, dialog.name, value, true);
          else void editor.mergePdf(dialog.bytes, dialog.name, value, dialog.merge);
        }}
      >
        <h2>{dialog.name}</h2>
        <input
          type="password"
          autoFocus
          aria-label="密码"
          placeholder="密码"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {dialog.wrong && (
          <p className="warn" role="alert">
            密码不正确
          </p>
        )}
        <menu>
          <button type="button" onClick={() => editor.closeDialog()}>
            取消
          </button>
          <button type="submit" className="primary" disabled={!value}>
            打开
          </button>
        </menu>
      </form>
    </Modal>
  );
}

const PAD_W = 520;
const PAD_H = 200;

function SignaturePad() {
  const editor = useEditor();
  const [strokes, setStrokes] = useState<Point[][]>([]);

  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const svg = e.currentTarget;
    svg.setPointerCapture(e.pointerId);
    const at = (ev: { clientX: number; clientY: number }): Point => {
      const r = svg.getBoundingClientRect();
      return [((ev.clientX - r.left) / r.width) * PAD_W, ((ev.clientY - r.top) / r.height) * PAD_H];
    };
    const stroke = [at(e)];
    setStrokes((s) => [...s, stroke]);
    const move = (ev: PointerEvent) => {
      stroke.push(at(ev));
      setStrokes((s) => [...s.slice(0, -1), stroke.slice()]);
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

  const insert = () => {
    const where = editor.viewCenter();
    editor.closeDialog();
    if (!where) return;
    const page = editor.page(where.key)!;
    const box = boundsOf(strokes.flat());
    // 默认 160pt 宽，窄页再缩
    const k = Math.min(160 / Math.max(box.w, 1), 80 / Math.max(box.h, 1), (page.w * 0.6) / Math.max(box.w, 1));
    const x = Math.max(4, Math.min(page.w - box.w * k - 4, where.point[0] - (box.w * k) / 2));
    const y = Math.max(4, Math.min(page.h - box.h * k - 4, where.point[1] - (box.h * k) / 2));
    const placed = strokes.map((s) => s.map(([px, py]): Point => [x + (px - box.x) * k, y + (py - box.y) * k]));
    editor.addAnnot(
      where.key,
      { type: "ink", strokes: placed, color: [0.05, 0.08, 0.35], width: 1.4, opacity: 1 },
      undefined,
      true,
    );
  };

  return (
    <Modal label="手写签名" onClose={() => editor.closeDialog()}>
      <svg
        className="pad"
        viewBox={`0 0 ${PAD_W} ${PAD_H}`}
        width={PAD_W}
        height={PAD_H}
        onPointerDown={down}
        aria-label="签名画板"
      >
        <line x1={40} x2={PAD_W - 40} y1={PAD_H - 44} y2={PAD_H - 44} />
        {strokes.map((s, i) => (
          <polyline key={i} points={(s.length === 1 ? [s[0], s[0]] : s).map((p) => p.join(",")).join(" ")} />
        ))}
      </svg>
      <menu>
        <button type="button" disabled={!strokes.length} onClick={() => setStrokes([])}>
          清除
        </button>
        <button type="button" onClick={() => editor.closeDialog()}>
          取消
        </button>
        <button type="button" className="primary" disabled={!strokes.length} onClick={insert}>
          插入
        </button>
      </menu>
    </Modal>
  );
}

export function Dialogs() {
  const dialog = useEditorState((s) => s.dialog);
  if (!dialog) return null;
  if (dialog.type === "password") return <Password key={dialog.name + dialog.wrong} dialog={dialog} />;
  if (dialog.type === "signature") return <SignaturePad />;
  if (dialog.type === "unlock") return <Unlock wrong={dialog.wrong} />;
  if (dialog.type === "discard") return <Discard label={dialog.label} run={dialog.run} />;
  if (dialog.type === "openUrl") return <OpenUrl url={dialog.url} />;
  return <DialogHost dialog={dialog} />;
}
