// 笔记里的图片不上传，直接以本地数据（data URL）存进笔记内容，跟着笔记一起留在本机的 IndexedDB 里。
//
// 时序要注意：novel 调 onUpload 之前，先用 FileReader 读出预览并插入占位符；onUpload 兑现后，
// 再把占位符换成图片。如果这里立即 resolve，then 回调会赶在占位符插入之前执行，找不到占位符就
// 直接放弃，图片插不进去。所以这里同样读一遍文件（排在 novel 的那次读取之后完成），再让出一个宏任务，
// 确保占位符已经插进去了。
import { createImageUpload } from "novel";
import { toast } from "sonner";

/** 图片会随笔记一起自动保存，太大的图会拖慢编辑 */
const MAX_IMAGE_MB = 4;

const onUpload = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => setTimeout(() => resolve(reader.result as string), 0);
    reader.onerror = () => {
      toast.error("读取图片失败，请重试");
      reject(reader.error ?? new Error("读取图片失败"));
    };
    reader.readAsDataURL(file);
  });

export const uploadFn = createImageUpload({
  onUpload,
  validateFn: (file) => {
    if (!file.type.includes("image/")) {
      toast.error("只能插入图片文件");
      return false;
    }
    if (file.size / 1024 / 1024 > MAX_IMAGE_MB) {
      toast.error(`图片过大，最大 ${MAX_IMAGE_MB}MB`);
      return false;
    }
    return true;
  },
});
