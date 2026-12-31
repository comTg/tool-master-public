import { DonorEmbeds, DonorLib } from "../../src/lib/pdf-editor/engine/donor";
import { type PageModel, interpret } from "../../src/lib/pdf-editor/engine/interp";
import { FontCache } from "../../src/lib/pdf-editor/engine/pdffont";
import { type Block, segment } from "../../src/lib/pdf-editor/engine/segment";
import type { Host } from "../../src/lib/pdf-editor/engine/session";
import type { Store } from "../../src/lib/pdf-editor/engine/store";
import { donorDeps, renderer } from "./util";

/** 不经过 kernel 的最小宿主，用来单测文本会话 */
export async function host(store: Store): Promise<Host & { blocks(p: number): Block[] }> {
  const r = await renderer();
  const fonts = new FontCache(store.ctx);
  let version = -1;
  const cache = new Map<number, PageModel>();
  const model = (p: number) => {
    if (version !== store.version) {
      cache.clear();
      version = store.version;
    }
    if (!cache.has(p)) cache.set(p, interpret(store, fonts, p));
    return cache.get(p)!;
  };
  return {
    store,
    fonts,
    lib: new DonorLib(donorDeps),
    embeds: new DonorEmbeds(store, (x) => fonts.drop(x)),
    model,
    open: (c) => r.open(c),
    blocks: (p) => segment(model(p)),
  };
}
