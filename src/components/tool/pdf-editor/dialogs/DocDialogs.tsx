import type { CompressReport, MetaReport, Permissions } from "@/lib/pdf-editor/protocol";
// 拼合、压缩、清理元数据、加密导出。
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { NumberField } from "../components/controls";
import { useEditor, useEditorState } from "../editor";
import { download } from "../files";
import { Check, Problem, Range, Row, Segmented, Shell, baseName, fileSize, usePageRange, useTask } from "./common";

const Cancel = ({ text = "取消" }: { text?: string }) => {
  const editor = useEditor();
  return (
    <button type="button" onClick={() => editor.closeDialog()}>
      {text}
    </button>
  );
};

// ---------------------------------------------------------------- 拼合

export function FlattenDialog() {
  const editor = useEditor();
  const range = usePageRange();
  const task = useTask();
  const [what, setWhat] = useState({ annots: true, forms: true, layers: true });
  const run = async () => {
    const r = await task.run(() => editor.act("flatten", { pages: range.all ? undefined : range.pages!, ...what }));
    if (r) {
      editor.closeDialog();
      editor.toast("已拼合");
    }
  };
  return (
    <Shell
      title="拼合图层"
      size="sm"
      foot={
        <>
          <Problem text={task.error} />
          <Cancel />
          <button
            type="button"
            className="primary"
            disabled={task.busy || !range.pages || !Object.values(what).some(Boolean)}
            onClick={() => void run()}
          >
            拼合 {range.pages?.length ?? 0} 页
          </button>
        </>
      }
    >
      <div className="dlg-inline">
        <Check label="批注" checked={what.annots} onChange={(annots) => setWhat({ ...what, annots })} />
        <Check label="表单" checked={what.forms} onChange={(forms) => setWhat({ ...what, forms })} />
        <Check label="图层" checked={what.layers} onChange={(layers) => setWhat({ ...what, layers })} />
      </div>
      {range.node}
    </Shell>
  );
}

// ---------------------------------------------------------------- 压缩

const PRESETS = {
  high: { dpi: 200, quality: 0.85 },
  medium: { dpi: 150, quality: 0.72 },
  small: { dpi: 96, quality: 0.55 },
};
type Level = keyof typeof PRESETS | "custom";

export function CompressDialog() {
  const editor = useEditor();
  const task = useTask();
  const [level, setLevel] = useState<Level>("medium");
  const [custom, setCustom] = useState(PRESETS.medium);
  const [result, setResult] = useState<{ bytes: Uint8Array; report: CompressReport } | null>(null);
  const name = useEditorState((s) => s.fileName);
  const options = level === "custom" ? custom : PRESETS[level];
  const run = async () => setResult((await task.run(() => editor.ask("compress", options))) ?? null);

  if (result) {
    const { before, after, images, recoded, merged } = result.report;
    const saved = before > 0 ? Math.round((1 - after / before) * 100) : 0;
    return (
      <Shell
        title="压缩优化"
        size="sm"
        foot={
          <>
            <Problem text={null} />
            <button type="button" onClick={() => setResult(null)}>
              重新设置
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                download(result.bytes, `${baseName(name)}-compressed.pdf`);
                editor.closeDialog();
              }}
            >
              下载 {fileSize(after)}
            </button>
          </>
        }
      >
        <div className="dlg-sizes">
          <span>{fileSize(before)}</span>
          <ArrowRight size={16} />
          <strong>{fileSize(after)}</strong>
          <em className={saved > 0 ? "dlg-good" : "dlg-bad"}>{saved > 0 ? `−${saved}%` : "没有变小"}</em>
        </div>
        <dl className="dlg-facts">
          <dt>图片</dt>
          <dd>
            {images} 张，重新编码 {recoded} 张
          </dd>
          {merged > 0 && (
            <>
              <dt>重复对象</dt>
              <dd>合并 {merged} 个</dd>
            </>
          )}
        </dl>
      </Shell>
    );
  }

  return (
    <Shell
      title="压缩优化"
      size="sm"
      foot={
        <>
          <Problem text={task.error} />
          <Cancel />
          <button type="button" className="primary" disabled={task.busy} onClick={() => void run()}>
            {task.busy ? "压缩中…" : "压缩"}
          </button>
        </>
      }
    >
      <Segmented
        label="压缩档位"
        value={level}
        options={[
          ["high", "高清"],
          ["medium", "均衡"],
          ["small", "最小"],
          ["custom", "自定义"],
        ]}
        onChange={setLevel}
      />
      <Row label="分辨率">
        {level === "custom" ? (
          <NumberField
            label=""
            value={custom.dpi}
            min={36}
            max={600}
            step={10}
            suffix="dpi"
            onCommit={(dpi) => setCustom({ ...custom, dpi })}
          />
        ) : (
          <span className="dlg-value">{options.dpi} dpi</span>
        )}
      </Row>
      <Row label="图片质量">
        {level === "custom" ? (
          <Range
            label="图片质量"
            value={custom.quality}
            min={0.1}
            max={1}
            step={0.05}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(quality) => setCustom({ ...custom, quality })}
          />
        ) : (
          <span className="dlg-value">{Math.round(options.quality * 100)}%</span>
        )}
      </Row>
    </Shell>
  );
}

// ---------------------------------------------------------------- 清理元数据

type Flag = "info" | "attachments" | "scripts" | "comments";

const INFO_NAMES: Record<string, string> = {
  Title: "标题",
  Author: "作者",
  Subject: "主题",
  Keywords: "关键词",
  Creator: "创建工具",
  Producer: "生成器",
  CreationDate: "创建时间",
  ModDate: "修改时间",
};
/** D:YYYYMMDDHHmm… → 2026-01-15 09:30 */
const readable = (v: string) =>
  v.replace(
    /^D:(\d{4})(\d\d)(\d\d)(?:(\d\d)(\d\d))?.*$/,
    (_, y, m, d, h, min) => `${y}-${m}-${d}${h ? ` ${h}:${min}` : ""}`,
  );

export function MetaDialog() {
  const editor = useEditor();
  const task = useTask();
  const load = useTask();
  const [report, setReport] = useState<MetaReport | null>(null);
  const [off, setOff] = useState<Flag[]>([]);
  useEffect(() => {
    void load.run(() => editor.ask("metaInspect", {})).then((r) => r && setReport(r));
  }, []);

  const rows: { flag: Flag; label: string; detail: [string, string][] }[] = [];
  if (report) {
    const info = Object.entries(report.info)
      .filter(([, v]) => v)
      .map(([k, v]): [string, string] => [INFO_NAMES[k] ?? k, readable(v)]);
    if (report.xmp) info.push(["XMP", "元数据"]);
    if (report.thumbnails) info.push(["缩略图", `${report.thumbnails} 个`]);
    if (report.privateData) info.push(["私有数据", `${report.privateData} 处`]);
    if (report.hiddenLayers) info.push(["隐藏图层", `${report.hiddenLayers} 个`]);
    if (info.length) rows.push({ flag: "info", label: "文档信息与隐藏数据", detail: info });
    if (report.attachments) rows.push({ flag: "attachments", label: `附件 ${report.attachments} 个`, detail: [] });
    if (report.scripts) rows.push({ flag: "scripts", label: `脚本 ${report.scripts} 处`, detail: [] });
    if (report.comments) rows.push({ flag: "comments", label: `批注 ${report.comments} 条`, detail: [] });
  }
  const picked = rows.filter((r) => !off.includes(r.flag));

  const run = async () => {
    const on = (f: Flag) => picked.some((r) => r.flag === f);
    const r = await task.run(() =>
      editor.act("metaClean", {
        info: on("info"),
        attachments: on("attachments"),
        scripts: on("scripts"),
        comments: on("comments"),
      }),
    );
    if (r) {
      editor.closeDialog();
      editor.toast("已清理，导出后的文件不再包含这些内容");
    }
  };

  return (
    <Shell
      title="清理元数据"
      size="sm"
      foot={
        <>
          <Problem text={task.error ?? load.error} />
          <Cancel text={report && !rows.length ? "关闭" : "取消"} />
          {rows.length > 0 && (
            <button type="button" className="danger" disabled={task.busy || !picked.length} onClick={() => void run()}>
              清理 {picked.length} 项
            </button>
          )}
        </>
      }
    >
      {!report ? (
        !load.error && <span className="spinner" aria-label="正在检查" />
      ) : !rows.length ? (
        <p className="dlg-empty">没有可清理的内容</p>
      ) : (
        rows.map((row) => (
          <div key={row.flag} className="dlg-meta">
            <Check
              label={row.label}
              checked={!off.includes(row.flag)}
              onChange={(v) => setOff(v ? off.filter((f) => f !== row.flag) : [...off, row.flag])}
            />
            {row.detail.length > 0 && (
              <dl className="dlg-facts">
                {row.detail.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd title={v}>{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        ))
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------- 加密

const PERMISSIONS: [keyof Permissions, string][] = [
  ["print", "打印"],
  ["copy", "复制内容"],
  ["modify", "修改内容"],
  ["annotate", "批注"],
  ["fillForms", "填写表单"],
  ["assemble", "组装页面"],
];

/** 0–4：按长度和字符种类粗估 */
function strength(p: string) {
  if (!p) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  if (p.length < 6 || /^(.)\1*$/.test(p) || /^(123456|password|qwerty)/i.test(p)) return 1;
  if (p.length >= 12 && kinds >= 3) return 4;
  if (p.length >= 10 && kinds >= 2) return 3;
  return 2;
}

function Secret({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="dlg-secret">
      <input
        type={shown ? "text" : "password"}
        autoComplete="new-password"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="icon"
        aria-label={shown ? "隐藏密码" : "显示密码"}
        title={shown ? "隐藏" : "显示"}
        onClick={() => setShown(!shown)}
      >
        {shown ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  );
}

const randomSecret = () =>
  [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

export function EncryptDialog() {
  const editor = useEditor();
  const task = useTask();
  const name = useEditorState((s) => s.fileName);
  const [open, setOpen] = useState("");
  const [owner, setOwner] = useState("");
  const [permissions, setPermissions] = useState<Permissions>({
    print: true,
    copy: true,
    modify: true,
    annotate: true,
    fillForms: true,
    assemble: true,
  });
  const level = strength(open);
  const restricted = Object.values(permissions).some((v) => !v);
  const run = async () => {
    // 不设权限密码时用随机串，否则打开密码会同时拥有全部权限
    const bytes = await task.run(() =>
      editor.ask("exportEncrypted", { open: open || undefined, owner: owner || randomSecret(), permissions }),
    );
    if (!bytes) return;
    download(bytes, `${baseName(name)}-encrypted.pdf`);
    editor.closeDialog();
  };
  return (
    <Shell
      title="加密锁"
      size="sm"
      foot={
        <>
          <Problem text={task.error} />
          <Cancel />
          <button
            type="button"
            className="primary"
            disabled={task.busy || (!open && !owner && !restricted)}
            onClick={() => void run()}
          >
            导出加密 PDF
          </button>
        </>
      }
    >
      <form className="dlg-form" onSubmit={(e) => e.preventDefault()}>
        <Row label="打开密码">
          <Secret label="打开密码" value={open} onChange={setOpen} />
        </Row>
        {open && (
          <Row>
            <div className="dlg-strength" data-level={level}>
              <i />
              <i />
              <i />
              <i />
              <span>{["", "弱", "一般", "较强", "强"][level]}</span>
            </div>
          </Row>
        )}
        <Row label="权限密码">
          <Secret label="权限密码" value={owner} onChange={setOwner} />
        </Row>
        <Row label="允许">
          <div className="dlg-grid">
            {PERMISSIONS.map(([k, label]) => (
              <Check
                key={k}
                label={label}
                checked={permissions[k]}
                onChange={(v) => setPermissions({ ...permissions, [k]: v })}
              />
            ))}
          </div>
        </Row>
      </form>
      <p className="dlg-warn">密码丢失后无法找回。</p>
    </Shell>
  );
}
