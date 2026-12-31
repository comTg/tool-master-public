import { type PageEdit, fmt6, rewriteShow } from "./edit";
import type { Mat } from "./geom";
import { apply, det, inv, mul, rectOf } from "./geom";
import type { TextItem } from "./interp";
import type { Block } from "./segment";
import { type Host, envOf, eraseBlock, writeBlock } from "./session";
import { type Cell, type Frame, type Layout, type Para, layout, mk } from "./text";

/** 块当前的排版（所有行都原封不动，等价于原文位置）。 */
export function blockLayout(host: Host, b: Block): Layout {
  return layout(b.cells, b.para, b.orig, envOf(host));
}
export const frameOf = (b: Block): Frame => ({ x: b.x, y: b.y, angle: b.angle });

/** 移动 / 旋转 / 等比缩放。非等比拉伸按面积折算成等比，文字不会被压扁。 */
export function transformBlock(host: Host, edit: PageEdit, b: Block, delta: Mat) {
  if (!b.editable) {
    moveLocked(edit, b, delta);
    return;
  }
  const k = Math.sqrt(Math.abs(det(delta)));
  const [x, y] = apply(delta, b.x, b.y);
  const frame: Frame = { x, y, angle: b.angle + Math.atan2(delta[1], delta[0]) };
  let { cells, orig } = b;
  let para: Para = b.para;
  if (Math.abs(k - 1) > 1e-6) {
    cells = cells.map(
      (c): Cell => ({
        ...c,
        adv: c.adv === undefined ? undefined : c.adv * k,
        st: mk({ ...c.st, size: c.st.size * k, ls: c.st.ls * k, rise: c.st.rise * k, lw: c.st.lw * k }),
      }),
    );
    orig = orig.map((l) => ({ ...l, x: l.x * k, pitch: l.pitch * k }));
    para = { ...para, width: para.width * k };
  }
  writeBlock(host, edit, b, cells, layout(cells, para, orig, envOf(host)), para, frame);
}

/** 竖排、镜像文字不重排，按原始编码整体搬运。 */
function moveLocked(edit: PageEdit, b: Block, delta: Mat) {
  const items = [...b.source.keys()].map((i) => edit.model.items[i] as TextItem);
  const to = rectOf(delta, b.x, b.y, b.width, b.height);
  eraseBlock(edit, b);
  const a = edit.anchor(b.ci, b.lastOp, to);
  if (a.ci !== b.ci) throw new Error("这段文字位于受限的表单对象中，无法移出");
  for (const it of items) {
    const { gs } = it;
    const base = inv([gs.fs * gs.tz, 0, 0, gs.fs, 0, gs.ts]);
    const tm = mul(mul(mul(base, it.m), delta), inv(a.ctm));
    const c = edit.container(it.ci);
    edit.put(
      a,
      `q BT /${gs.fontName} ${fmt6(gs.fs)} Tf ${fmt6(gs.tc)} Tc ${fmt6(gs.tw)} Tw ${fmt6(gs.tz * 100)} Tz ${fmt6(gs.ts)} Ts ${gs.tr} Tr ${gs.fill.raw ?? "0 g"} ${gs.stroke.raw ?? "0 G"} ${tm.map(fmt6).join(" ")} Tm ${rewriteShow(c, { ...it, prefix: "" }, new Set())} ET Q`,
    );
  }
}
