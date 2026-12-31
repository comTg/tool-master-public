// 提示条走站点统一的 sonner。编辑器照旧只维护 state.toast（替换、超时、撤下都在 editor.ts），这里同步过去。
import { X } from "lucide-react";
import { createElement } from "react";
import { toast as sonner } from "sonner";
import type { State, Toast } from "./model";
import type { Store } from "./store";

let serial = 0;

const CLOSE = createElement(
  "span",
  null,
  createElement(X, { size: 14, "aria-hidden": true }),
  createElement("span", { className: "sr-only" }, "关闭提示"),
);

export function bridgeToasts(store: Store<State>, dismiss: () => void) {
  let seen: number | undefined;
  let key: string | null = null;
  let timer = 0;

  const show = (t: Toast) => {
    key = `pdf-editor-${++serial}`;
    const fn = t.kind === "error" ? sonner.error : t.kind === "warn" ? sonner.warning : sonner.message;
    fn(t.text, {
      id: key,
      // 到点撤下由 editor 的计时器决定，这里不另起一套
      duration: Number.POSITIVE_INFINITY,
      className: `toast ${t.kind}`,
      classNames: { actionButton: "toast-action" },
      action: t.action && {
        label: t.action.label,
        onClick: () => {
          t.action!.run();
          dismiss();
        },
      },
      cancel: t.sticky ? { label: CLOSE, onClick: dismiss } : undefined,
    });
  };
  const hide = () => {
    clearTimeout(timer);
    if (key) sonner.dismiss(key);
    key = null;
  };

  const unsubscribe = store.subscribe(() => {
    const next = store.state.toast;
    if (next?.id === seen) return;
    seen = next?.id;
    hide();
    // 晚一拍再弹：对话框要接管的错误提示（useTask）会在这之前撤掉
    if (next) timer = window.setTimeout(() => show(next), 0);
  });

  return () => {
    unsubscribe();
    hide();
  };
}
