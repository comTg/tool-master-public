import { addLink, eraseInk, flattenAnnots, updateLink } from "../annots";
import { flattenForms, removeHiddenLayers } from "../flatten";
import { setPhoto, updateWidget } from "../forms";
import { provideFonts } from "../textlayout";
import type { Handlers, OpHost } from "./host";

export function annotOps(
  e: OpHost,
): Handlers<"annotErase" | "linkAdd" | "linkUpdate" | "flatten" | "widgetUpdate" | "widgetPhoto"> {
  provideFonts((store) => (store === e.store ? { lib: e.lib, embeds: e.embeds } : undefined));
  return {
    annotErase: async (a) => (await e.commit("擦除笔迹", () => eraseInk(e.store, a.page, a.path, a.radius))).state,
    linkAdd: async (a) => {
      const { state, value } = await e.commit("添加链接", () => addLink(e.store, a.page, a.rect, a.target));
      return { ...state, id: value };
    },
    linkUpdate: async (a) => (await e.commit("编辑链接", () => updateLink(e.store, a.page, a.id, a.target))).state,
    flatten: async (a) =>
      (
        await e.commit("拼合", async () => {
          const all = e.store.pageRefs.map((_, i) => i);
          const pages = a.pages?.filter((p) => all.includes(p)) ?? all;
          // 先固化图层：隐藏层里的批注和控件不应该被印进页面
          if (a.layers) removeHiddenLayers(e.store, e.fonts);
          if (a.annots) for (const p of pages) await flattenAnnots(e.store, e.fonts, p);
          if (a.forms) await flattenForms(e.store, e.fonts, pages);
        })
      ).state,
    widgetUpdate: async (a) => (await e.commit("表单属性", () => updateWidget(e.store, a.page, a.id, a.patch))).state,
    widgetPhoto: async (a) =>
      (await e.commit("放入照片", () => setPhoto(e.store, a.page, a.id, a.bytes, a.mime))).state,
  };
}
