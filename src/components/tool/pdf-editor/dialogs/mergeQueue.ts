// 拖到页面网格占位卡上的多个文件，交给合并对话框接手。
let queued: File[] = [];

export const queueMergeFiles = (files: File[]) => {
  queued = files;
};

export function takeMergeFiles() {
  const files = queued;
  queued = [];
  return files;
}
