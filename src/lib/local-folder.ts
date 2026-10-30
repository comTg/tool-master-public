// 读取用户打开的本地文件夹。浏览器只把用户选中的文件交给页面，拿不到它在磁盘上的位置，
// 也读不到旁边的文件；要按相对路径读文件（如 Markdown 里的 ./head.jpg），得让用户把整个文件夹交给页面。
// 三种来源统一成 LocalFolder：
//   1. showDirectoryPicker 选的文件夹（Chromium 桌面版）：按路径逐级取句柄，用到哪个文件才读哪个；
//   2. 拖进来的文件夹（DataTransferItem.webkitGetAsEntry，各浏览器都支持）：同样按路径读；
//   3. <input webkitdirectory> 选的文件夹（不支持 1 的浏览器）：浏览器先列出全部文件，这里按相对路径建索引。
// 文件都只在浏览器里读取，不会上传。

export interface LocalFolder {
  /** 文件夹名 */
  name: string;
  /** 读取文件，path 相对文件夹根目录、以 / 分隔；不存在或读不了返回 null */
  readFile(path: string): Promise<File | null>;
  /**
   * 找出文件名匹配 pattern 的文件，返回相对路径，浅层的在前。
   * 跳过 node_modules 和 . 开头的目录，最多往下找 MAX_DEPTH 层，最多看 MAX_DIRS 个目录。
   */
  findFiles(pattern: RegExp): Promise<string[]>;
}

/** 找文件时最多找几层目录，根目录算第 1 层 */
const MAX_DEPTH = 4;
/** 找文件时最多看多少个目录，免得选中整个磁盘时一直卡着 */
const MAX_DIRS = 500;

function skipDir(name: string): boolean {
  return name === "node_modules" || name.startsWith(".");
}

const stripExtension = (path: string) => path.replace(/\.[^./]*$/, "");

/** 浅层的在前；同层按去掉扩展名的路径排，resume.md 在 resume_v2.md 前面，数字按大小、中文按拼音 */
function compareFolderPaths(a: string, b: string): number {
  const depth = a.split("/").length - b.split("/").length;
  return depth || stripExtension(a).localeCompare(stripExtension(b), "zh-CN", { numeric: true });
}

/** 目录里的一项，子目录带上 dir，文件没有 */
interface FolderEntry<D> {
  name: string;
  dir?: D;
}

/** 逐层往下找文件，句柄和 Entry 两种来源共用；list 列出一个目录下的条目 */
async function walk<D>(root: D, list: (dir: D) => Promise<FolderEntry<D>[]>, pattern: RegExp): Promise<string[]> {
  const found: string[] = [];
  let level = [{ dir: root, path: "" }];
  let visited = 0;
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0 && visited < MAX_DIRS; depth++) {
    const next: typeof level = [];
    for (const { dir, path } of level.slice(0, MAX_DIRS - visited)) {
      visited++;
      let entries: FolderEntry<D>[];
      try {
        entries = await list(dir);
      } catch {
        // 没有权限的目录跳过
        continue;
      }
      for (const entry of entries) {
        const entryPath = path ? `${path}/${entry.name}` : entry.name;
        if (entry.dir) {
          if (!skipDir(entry.name)) next.push({ dir: entry.dir, path: entryPath });
        } else if (pattern.test(entry.name)) {
          found.push(entryPath);
        }
      }
    }
    level = next;
  }
  return found.sort(compareFolderPaths);
}

// tsconfig 没带 dom.asynciterable，补上目录句柄的遍历方法
type IterableDirectoryHandle = FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> };

function folderFromHandle(root: FileSystemDirectoryHandle): LocalFolder {
  return {
    name: root.name,
    async readFile(path) {
      const parts = path.split("/");
      const fileName = parts.pop() ?? "";
      try {
        let dir = root;
        for (const part of parts) dir = await dir.getDirectoryHandle(part);
        return await (await dir.getFileHandle(fileName)).getFile();
      } catch {
        return null;
      }
    },
    findFiles: (pattern) =>
      walk(
        root,
        async (dir) => {
          const entries: FolderEntry<FileSystemDirectoryHandle>[] = [];
          for await (const handle of (dir as IterableDirectoryHandle).values()) {
            entries.push(
              handle.kind === "directory"
                ? { name: handle.name, dir: handle as FileSystemDirectoryHandle }
                : { name: handle.name },
            );
          }
          return entries;
        },
        pattern,
      ),
  };
}

/** readEntries 一次只给一批（Chrome 每批 100 个），要读到返回空数组为止 */
async function readAllEntries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const all: FileSystemEntry[] = [];
  let batch: FileSystemEntry[];
  do {
    batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    all.push(...batch);
  } while (batch.length > 0);
  return all;
}

function folderFromEntry(root: FileSystemDirectoryEntry): LocalFolder {
  return {
    name: root.name,
    readFile: (path) =>
      new Promise((resolve) => {
        root.getFile(
          path,
          {},
          (entry) => (entry as FileSystemFileEntry).file(resolve, () => resolve(null)),
          () => resolve(null),
        );
      }),
    findFiles: (pattern) =>
      walk(
        root,
        async (dir) =>
          (await readAllEntries(dir)).map((entry) =>
            entry.isDirectory ? { name: entry.name, dir: entry as FileSystemDirectoryEntry } : { name: entry.name },
          ),
        pattern,
      ),
  };
}

/**
 * <input webkitdirectory> 选出的文件。webkitRelativePath 形如「my-resume/assets/head.jpg」，第一段是文件夹本身；
 * 浏览器不支持选文件夹时选出来的是普通文件，没有这个字段，返回 null。
 */
export function folderFromFiles(files: File[]): LocalFolder | null {
  const first = files[0]?.webkitRelativePath;
  if (!first) return null;
  const paths = files.map((file) => file.webkitRelativePath.split("/").slice(1).join("/"));
  // Windows 和 macOS 的文件名不分大小写，按小写建索引
  const byPath = new Map(paths.map((path, index) => [path.toLowerCase(), files[index]]));
  return {
    name: first.split("/")[0],
    readFile: async (path) => byPath.get(path.toLowerCase()) ?? null,
    findFiles: async (pattern) =>
      paths
        .filter((path) => {
          const parts = path.split("/");
          const name = parts.pop() ?? "";
          return parts.length < MAX_DEPTH && !parts.some(skipDir) && pattern.test(name);
        })
        .sort(compareFolderPaths),
  };
}

type DirectoryPicker = (options: { id: string; mode: "read" }) => Promise<FileSystemDirectoryHandle>;

/** 能否用 showDirectoryPicker 选文件夹（Chromium 桌面版）；不能时退回 <input webkitdirectory> */
export function canPickFolder(): boolean {
  return "showDirectoryPicker" in window;
}

/** 弹出系统的选择文件夹对话框，只要读权限；用户取消时返回 null。id 让浏览器记住上次打开的位置 */
export async function pickFolder(id: string): Promise<LocalFolder | null> {
  try {
    const picker = window as unknown as { showDirectoryPicker: DirectoryPicker };
    return folderFromHandle(await picker.showDirectoryPicker({ id, mode: "read" }));
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

/** 拖进来的第一个文件夹，没有返回 null。要在 drop 事件里同步调用，事件结束后就取不到了 */
export function droppedFolder(transfer: DataTransfer): LocalFolder | null {
  for (const item of Array.from(transfer.items)) {
    const entry = item.kind === "file" ? item.webkitGetAsEntry() : null;
    if (entry?.isDirectory) return folderFromEntry(entry as FileSystemDirectoryEntry);
  }
  return null;
}
