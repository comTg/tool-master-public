export interface DuplicateGroup {
  /** SHA-256 摘要，仅用于区分本次本地扫描中的文件内容。 */
  hash: string;
  size: number;
  files: File[];
}

export interface DuplicateScanResult {
  groups: DuplicateGroup[];
  /** 文件大小唯一、无需读取内容的文件数。 */
  skippedBySize: number;
  /** 实际读取并计算 SHA-256 的候选文件数。 */
  hashedFiles: number;
}

export interface DuplicateScanProgress {
  current: number;
  total: number;
  fileName: string;
}

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  return bytesToHex(await crypto.subtle.digest("SHA-256", buffer));
}

/**
 * 先按文件大小分组，再只为可能重复的文件计算 SHA-256，减少无意义的磁盘读取。
 * Web Crypto 的 digest 需要完整 ArrayBuffer，因此超大文件在扫描时会占用相应内存。
 */
export async function findDuplicateFiles(
  files: File[],
  onProgress?: (progress: DuplicateScanProgress) => void,
): Promise<DuplicateScanResult> {
  const bySize = new Map<number, File[]>();
  for (const file of files) {
    const group = bySize.get(file.size) ?? [];
    group.push(file);
    bySize.set(file.size, group);
  }
  const candidates = [...bySize.values()].filter((group) => group.length > 1).flat();
  const byHash = new Map<string, File[]>();
  for (const [index, file] of candidates.entries()) {
    onProgress?.({ current: index + 1, total: candidates.length, fileName: file.name });
    const hash = await hashFile(file);
    const group = byHash.get(hash) ?? [];
    group.push(file);
    byHash.set(hash, group);
  }
  const groups = [...byHash.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([hash, group]) => ({ hash, size: group[0].size, files: group }))
    .sort((left, right) => right.size * right.files.length - left.size * left.files.length);
  return { groups, skippedBySize: files.length - candidates.length, hashedFiles: candidates.length };
}
