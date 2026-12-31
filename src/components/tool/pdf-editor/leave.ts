// 站内跳转的离开保护：站点外壳里的链接、「返回工具首页」、Logo、命令面板、浏览器后退都会直接卸载编辑器，
// beforeunload 管不到。点击在捕获阶段拦下；后退靠多压一条同地址的历史记录接住。
import { useRouter } from "next/navigation";
import { type RefObject, useEffect } from "react";
import type { Editor } from "./editor";

/** history.state 里的标记：为接住后退而多压的那条记录 */
const GUARD = "pdfEditorGuard";
const guarded = () => !!window.history.state?.[GUARD];

function confirmLeave(editor: Editor, run: () => void) {
  editor.store.set({
    dialog: {
      type: "discard",
      label: "放弃修改并离开",
      run: () => {
        editor.store.set({ dialog: null });
        run();
      },
    },
  });
}

const TRIGGERS = [
  "a[href]",
  'button[aria-label="返回工具首页"]',
  '[data-sidebar="header"] svg',
  "[cmdk-item][data-value]",
].join(",");

/** 这一下会跳到站内哪里；不会离开当前页面返回 null */
function destination(el: Element, event: Event): string | null {
  if (el instanceof HTMLAnchorElement) {
    const e = event as MouseEvent;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || el.target === "_blank" || el.hasAttribute("download"))
      return null;
    // 站外链接会整页卸载，beforeunload 会拦
    if (el.origin !== location.origin) return null;
    return el.pathname === location.pathname && el.search === location.search
      ? null
      : el.pathname + el.search + el.hash;
  }
  const value = el.getAttribute("data-value");
  if (value === null) return el.tagName === "BUTTON" ? "/tool" : "/";
  // 命令面板：「分组:路径」是工具，nav: 是固定页面，theme: 只换主题
  const [group, rest = ""] = value.split(/:(.*)/);
  if (group === "theme" || el.getAttribute("aria-disabled") === "true") return null;
  const href = rest.startsWith("/") ? rest : ({ home: "/", workspace: "/workspace" }[rest] ?? "/tool");
  return href === location.pathname ? null : href;
}

export function useLeaveGuard(editor: Editor | null, root: RefObject<HTMLElement | null>) {
  const router = useRouter();
  useEffect(() => {
    if (!editor) return;
    const guard = (event: Event) => {
      const target = event.target as Element;
      const el = target.closest?.(TRIGGERS);
      if (!el || root.current?.contains(el) || !editor.unsaved()) return;
      const href = destination(el, event);
      if (href === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // 当前停在多压的记录上就替换掉它，免得以后后退要多按一次
      confirmLeave(editor, () => (guarded() ? router.replace(href) : router.push(href)));
      // 命令面板、移动端侧栏都是模态浮层，会盖住确认框：先让它们收起
      if (el.closest('[role="dialog"]'))
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    };
    // cmdk 用回车选中时只派发自己的事件，不产生 click
    const events = ["click", "cmdk-item-select"];
    for (const name of events) window.addEventListener(name, guard, true);
    return () => {
      for (const name of events) window.removeEventListener(name, guard, true);
    };
  }, [editor, router]);
}

/** 浏览器后退：有未导出的修改时后退先落回本页并询问；没有修改时不多占一次后退 */
export function useBackGuard(editor: Editor | null) {
  useEffect(() => {
    // 内嵌时历史记录和外层页面混在一起，动它会把外层带着走
    if (!editor || window.self !== window.top) return;
    const path = location.pathname;
    /** 是否停在多压的记录上 */
    let armed = false;
    /** 下一个 popstate 是这里自己调 back / forward 引出的 */
    let expected = false;
    let leaving = false;
    let timer = 0;

    // 前一页不是同源页面时（canGoBack 为 false）后退会整页卸载，beforeunload 会拦
    const canGoBack = () =>
      (window as { navigation?: { canGoBack: boolean } }).navigation?.canGoBack ?? window.history.length > 1;

    const sync = () => {
      timer = 0;
      if (expected || leaving || location.pathname !== path) return;
      armed = guarded();
      const dirty = editor.unsaved();
      if (dirty === armed) return;
      if (!dirty) {
        expected = true;
        window.history.back();
      } else if (canGoBack()) {
        window.history.pushState({ ...window.history.state, [GUARD]: true }, "");
        armed = true;
      }
    };
    // 晚一拍：不在状态更新的半中间动历史记录，连续的更新也只算一次
    const schedule = () => {
      timer ||= window.setTimeout(sync, 0);
    };

    const pop = (event: PopStateEvent) => {
      if (leaving || location.pathname !== path) return;
      const onto = !!event.state?.[GUARD];
      if (!expected && !armed && !onto) return;
      // 两条记录是同一页，不让路由器处理
      event.stopImmediatePropagation();
      const back = !expected && armed && !onto;
      expected = false;
      armed = onto;
      if (!back) return schedule();
      if (!editor.unsaved()) return window.history.back();
      // 回到多压的那条，停在原地询问
      expected = true;
      window.history.forward();
      confirmLeave(editor, () => {
        leaving = true;
        editor.leaving = true;
        window.history.go(-2);
      });
    };

    window.addEventListener("popstate", pop, true);
    // 表单域里正在输入的内容还没进状态
    window.addEventListener("input", schedule, true);
    const unsubscribe = editor.store.subscribe(schedule);
    return () => {
      window.removeEventListener("popstate", pop, true);
      window.removeEventListener("input", schedule, true);
      unsubscribe();
      clearTimeout(timer);
    };
  }, [editor]);
}
