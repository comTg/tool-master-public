// 界面用例共用的小文件。
import { PDFDocument, PDFHexString, PDFName, StandardFonts } from "@cantoo/pdf-lib";

/** n 页带文字的小文件；outline 给一个两层目录 */
export async function simplePdf(n: number, outline = false, text = "Page") {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) doc.addPage([400, 300]).drawText(`${text} ${i + 1}`, { x: 40, y: 220, size: 20, font });
  if (outline) {
    const { context: ctx } = doc,
      refs = doc.getPages().map((p) => p.ref);
    const root = ctx.nextRef(),
      a = ctx.nextRef(),
      b = ctx.nextRef(),
      c = ctx.nextRef();
    const node = (title: string, page: number, extra: object) =>
      ctx.obj({
        Title: PDFHexString.fromText(title),
        Dest: [refs[page], PDFName.of("XYZ"), null, 280, null],
        ...extra,
      });
    ctx.assign(a, node("第一章", 0, { Parent: root, Next: b, First: c, Last: c, Count: 1 }));
    ctx.assign(c, node("第一节", 1, { Parent: a }));
    ctx.assign(b, node("第二章", 2, { Parent: root, Prev: a }));
    ctx.assign(root, ctx.obj({ Type: "Outlines", First: a, Last: b, Count: 2 }));
    doc.catalog.set(PDFName.of("Outlines"), root);
  }
  return doc.save();
}
