import type { RGB } from "@/lib/pdf-editor/protocol";
import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { css } from "./Overlay";

export function IconButton({
  icon: Icon,
  label,
  active,
  disabled,
  onClick,
  fill,
  keep,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  disabled?: boolean;
  fill?: boolean;
  onClick: (e: React.MouseEvent) => void;
  /** 不从 textarea 抢焦点 */
  keep?: boolean;
}) {
  return (
    <button
      type="button"
      className={active ? "icon active" : "icon"}
      title={label}
      aria-label={label.replace(/\s*\(.*\)$/, "")}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      onPointerDown={keep ? (e) => e.preventDefault() : undefined}
      onMouseDown={keep ? (e) => e.preventDefault() : undefined}
    >
      <Icon size={16} strokeWidth={1.75} fill={fill ? "currentColor" : "none"} />
    </button>
  );
}

/** 数字框：回车或失焦时提交，上下键步进 */
export function NumberField({
  label,
  value,
  step = 1,
  min,
  max,
  onCommit,
  suffix,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = Math.round(value * 100) / 100;
  const commit = (raw: string) => {
    setDraft(null);
    let v = Number(raw);
    if (!raw.trim() || !Number.isFinite(v)) return;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    if (v !== shown) onCommit(v);
  };
  return (
    <label className="number">
      <span>{label}</span>
      <input
        inputMode="decimal"
        value={draft ?? String(shown)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => draft !== null && commit(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          // 提交后焦点会回到正文，不拦默认行为的话同一个回车会打进去
          if (e.key === "Enter") {
            e.preventDefault();
            commit(e.currentTarget.value);
          } else if (e.key === "Escape") {
            e.preventDefault();
            setDraft(null);
            e.currentTarget.blur();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            commit(String(Math.round((shown + (e.key === "ArrowUp" ? step : -step)) * 100) / 100));
          }
        }}
      />
      {suffix && <em>{suffix}</em>}
    </label>
  );
}

const toHex = (c: RGB) =>
  "#" +
  c
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
const fromHex = (h: string): RGB => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as RGB;

const PALETTE: RGB[] = [
  [0.08, 0.09, 0.11],
  [1, 1, 1],
  [0.86, 0.18, 0.16],
  [1, 0.85, 0.2],
  [0.1, 0.55, 0.3],
  [0.1, 0.25, 0.85],
];

export function Swatches({
  label,
  value,
  onChange,
  none,
}: {
  label: string;
  value: RGB | undefined;
  onChange: (c: RGB | undefined) => void;
  /** 允许“无” */
  none?: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const change = useRef(onChange);
  change.current = onChange;
  // React 的 onChange 在取色器里逐帧触发，这里只要最终值
  useEffect(() => {
    const el = picker.current!;
    const commit = () => change.current(fromHex(el.value));
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  }, []);
  useEffect(() => {
    picker.current!.value = value ? toHex(value) : "#000000";
  }, [value && toHex(value)]);
  const current = value && toHex(value);
  return (
    <div className="row">
      <span className="row-label">{label}</span>
      <div className="swatches" role="group" aria-label={label}>
        {none && (
          <button
            type="button"
            className={!value ? "swatch none active" : "swatch none"}
            aria-label={`${label}：无`}
            title="无"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(undefined)}
          />
        )}
        {PALETTE.map((c) => (
          <button
            key={toHex(c)}
            type="button"
            className={toHex(c) === current ? "swatch active" : "swatch"}
            style={{ background: css(c) }}
            aria-label={`${label} ${toHex(c)}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(c)}
          />
        ))}
        <input
          ref={picker}
          type="color"
          className={current && !PALETTE.some((c) => toHex(c) === current) ? "swatch custom active" : "swatch custom"}
          aria-label={`${label}：自定义`}
          title="自定义"
        />
      </div>
    </div>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  // 新值从引擎绕一圈才回来：这期间滑块停在松手的位置，接着按也从这里算起
  const timer = useRef(0);
  const commit = () => {
    if (draft === null) return;
    if (draft !== value) onCommit(draft);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDraft(null), 600);
  };
  useEffect(() => {
    if (draft !== null && Math.abs(value - draft) < step / 2) setDraft(null);
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <label className="row">
      <span className="row-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onChange={(e) => {
          clearTimeout(timer.current);
          setDraft(Number(e.target.value));
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <output>{format(draft ?? value)}</output>
    </label>
  );
}
