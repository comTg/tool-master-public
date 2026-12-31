// 引擎首次用到中文字体要下载几 MB：超过一小会儿还没下完就显示进度。
import type { Kernel } from "@/lib/pdf-editor/client";
import type { AssetProgress } from "@/lib/pdf-editor/protocol";
import { toast as sonner } from "sonner";

const DELAY = 400;
let serial = 0;

export function watchAssets(kernel: Kernel) {
  const pending = new Map<string, AssetProgress>();
  let timer = 0;
  let key: string | null = null;
  let shown = "";

  const render = () => {
    let loaded = 0;
    let total = 0;
    let unknown = false;
    for (const a of pending.values()) {
      loaded += a.loaded;
      total += a.total;
      unknown ||= !a.total;
    }
    const percent = unknown ? "" : ` ${Math.min(99, Math.floor((loaded / total) * 100))}%`;
    const text = `正在加载字体${percent}`;
    // 一个字体要上报几百次：文字没变就不刷新，否则排队中的更新会在撤下之后把提示又加回来
    if (text === shown) return;
    shown = text;
    sonner.loading(text, { id: key!, duration: Number.POSITIVE_INFINITY, className: "toast asset" });
  };
  const clear = () => {
    clearTimeout(timer);
    timer = 0;
    // 撤下排在最后一次刷新之后
    const last = key;
    if (last) window.setTimeout(() => sonner.dismiss(last), 50);
    key = null;
    shown = "";
  };

  const off = kernel.onAsset((a) => {
    if (a.done) pending.delete(a.name);
    else pending.set(a.name, a);
    if (!pending.size) return clear();
    if (key) return render();
    timer ||= window.setTimeout(() => {
      // 撤掉过的 id 不能复用
      key = `pdf-editor-font-${++serial}`;
      render();
    }, DELAY);
  });

  return () => {
    off();
    clear();
  };
}
