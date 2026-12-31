export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.hidden = true;
    input.onchange = () => {
      resolve(input.files?.[0] ?? null);
      input.remove();
    };
    input.oncancel = () => {
      resolve(null);
      input.remove();
    };
    document.body.append(input);
    input.click();
  });
}

/** 任何下载（含各对话框的）都会经过这里，控制器借此做事后提示 */
let downloaded: (bytes: Uint8Array, type: string) => void = () => {};
export const onDownload = (fn: typeof downloaded) => {
  downloaded = fn;
};

export function download(bytes: Uint8Array, name: string, type = "application/pdf") {
  downloaded(bytes, type);
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

/** 引擎只收 PNG/JPEG，其余格式先转成 PNG；返回像素尺寸用于定初始大小 */
export async function readImage(
  file: Blob,
): Promise<{ bytes: Uint8Array; mime: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  let blob = file;
  if (file.type !== "image/png" && file.type !== "image/jpeg") {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    blob = await canvas.convertToBlob({ type: "image/png" });
  }
  bitmap.close();
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type, width, height };
}

export async function bitmapToPng(b: { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }) {
  const canvas = new OffscreenCanvas(b.width, b.height);
  canvas.getContext("2d")!.putImageData(new ImageData(b.data, b.width, b.height), 0, 0);
  return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
}
