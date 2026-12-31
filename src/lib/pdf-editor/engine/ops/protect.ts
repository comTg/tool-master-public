import { removeHiddenLayers } from "../flatten";
import { exportEncrypted } from "../protect/encrypt";
import { type Held, createIdentity, importIdentity } from "../protect/identity";
import { cleanMeta, hiddenLayers, inspectMeta } from "../protect/meta";
import { exportSigned } from "../protect/sign";
import { signatures } from "../protect/verify";
import type { Handlers, OpHost } from "./host";

export function protectOps(
  e: OpHost,
): Handlers<
  | "metaInspect"
  | "metaClean"
  | "exportEncrypted"
  | "identities"
  | "identityCreate"
  | "identityImport"
  | "exportSigned"
  | "signatures"
> {
  /** 身份跨文档保留，只在本 Worker 内存里 */
  const held = new Map<string, Held>();
  let seq = 0;
  const keep = (h: Held) => {
    held.set(h.info.id, h);
    return h.info;
  };
  const store = () => {
    if (!e.store) throw new Error("还没有打开文档");
    return e.store;
  };

  return {
    metaInspect: () => inspectMeta(store()),
    metaClean: async (a) => {
      store();
      return (
        await e.commit("清理元数据", () => {
          // 隐藏图层的内容同样是看不见的数据
          if (a.info && hiddenLayers(e.store)) removeHiddenLayers(e.store, e.fonts);
          cleanMeta(e.store, a);
        })
      ).state;
    },
    exportEncrypted: (a) => exportEncrypted(store(), a),
    identities: () => [...held.values()].map((h) => h.info),
    identityCreate: async (a) => keep(await createIdentity(`id${++seq}`, a)),
    identityImport: async (a) => keep(await importIdentity(`id${++seq}`, a.p12, a.password)),
    exportSigned: (a) => {
      store();
      const who = held.get(a.identity);
      if (!who) throw new Error("请先选择签名身份");
      return exportSigned(e, who, a);
    },
    signatures: () => (e.store ? signatures(e) : []),
  };
}
