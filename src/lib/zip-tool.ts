import { decodeText } from "@/lib/text-encoding";
import JSZip from "jszip";

export interface ZipEntryInfo {
  path: string;
  isDirectory: boolean;
}

export interface ZipProgress {
  current: number;
  total: number;
  fileName: string;
}

export interface LoadedZipArchive {
  archive: JSZip;
  entries: ZipEntryInfo[];
}

function listEntries(archive: JSZip): ZipEntryInfo[] {
  return Object.values(archive.files)
    .map((entry) => ({
      path: entry.name,
      isDirectory: entry.dir,
    }))
    .sort((left, right) => left.path.localeCompare(right.path, "zh-CN"));
}

/** 将多个浏览器 File 打包为 ZIP，不读取或上传到服务端。 */
export async function createZipArchive(files: File[], onProgress?: (progress: ZipProgress) => void): Promise<Blob> {
  if (files.length === 0) throw new Error("请至少选择一个文件");
  const archive = new JSZip();
  const usedPaths = new Set<string>();
  for (const [index, file] of files.entries()) {
    onProgress?.({ current: index + 1, total: files.length, fileName: file.name });
    const sourcePath = file.webkitRelativePath || file.name;
    const extensionIndex = sourcePath.lastIndexOf(".");
    const baseName = extensionIndex > 0 ? sourcePath.slice(0, extensionIndex) : sourcePath;
    const extension = extensionIndex > 0 ? sourcePath.slice(extensionIndex) : "";
    let path = sourcePath;
    let suffix = 2;
    while (usedPaths.has(path)) {
      path = `${baseName} (${suffix})${extension}`;
      suffix += 1;
    }
    usedPaths.add(path);
    archive.file(path, file);
  }
  return archive.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

/** 读取 ZIP 的目录；不解压、不执行文件，也不支持带密码的压缩包。 */
export async function openZipArchive(file: File): Promise<LoadedZipArchive> {
  try {
    const archive = await JSZip.loadAsync(await file.arrayBuffer(), {
      createFolders: true,
      // 只有没打 UTF-8 标记的条目才会走到这里：Windows 自带压缩和不少国产软件写的是 GBK 文件名
      decodeFileName: (bytes) => decodeText(bytes as Uint8Array).text,
    });
    return { archive, entries: listEntries(archive) };
  } catch {
    throw new Error("无法读取 ZIP：文件可能损坏、使用了密码或并非标准 ZIP");
  }
}

/**
 * 将选中的 ZIP 条目重新打包为一个下载文件，避免浏览器逐个下载大量文件。
 * JSZip 会对路径做净化；仍保留文件在压缩包中的相对目录结构。
 */
export async function extractZipEntries(
  loaded: LoadedZipArchive,
  paths: string[],
  onProgress?: (progress: ZipProgress) => void,
): Promise<Blob> {
  const selected = paths
    .map((path) => loaded.archive.file(path))
    .filter((entry) => entry !== null)
    .filter((entry) => !entry.dir);
  if (selected.length === 0) throw new Error("请至少选择一个文件");
  const output = new JSZip();
  for (const [index, entry] of selected.entries()) {
    onProgress?.({ current: index + 1, total: selected.length, fileName: entry.name });
    output.file(entry.name, await entry.async("uint8array"));
  }
  return output.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
}
