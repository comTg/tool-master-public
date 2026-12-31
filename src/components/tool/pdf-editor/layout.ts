// 按编辑器自身的宽度分档（样式在 styles.css 末尾）：它会被站点侧边栏挤窄，视口宽度说明不了问题。
import { type RefObject, useLayoutEffect } from "react";
import type { Editor } from "./editor";

const STEPS = [1180, 1080, 1020, 640];
/** 再窄就放不下并排的侧栏、画布和属性面板 */
const NARROW = 760;

export function useWidthClasses(ref: RefObject<HTMLElement | null>, editor: Editor | null) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !editor) return;
    let narrow = false;
    /** 是这里收起的侧栏，变宽后还给用户 */
    let reopen = false;
    const apply = () => {
      const width = root.clientWidth;
      if (!width) return;
      for (const step of STEPS) root.toggleAttribute(`data-le${step}`, width <= step);
      const next = width < NARROW;
      root.toggleAttribute("data-narrow", next);
      if (next === narrow) return;
      narrow = next;
      const { sidebar } = editor.s;
      if (next) reopen = sidebar.open;
      const open = next ? false : sidebar.open || reopen;
      editor.store.set({ narrow: next, sidebar: { ...sidebar, open } });
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(root);
    return () => observer.disconnect();
  }, [editor]);
}
