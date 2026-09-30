// 桌面版覆盖 src/components/novel-editor/image-upload.ts（原文件哈希登记在 desktop/stage.config.mjs）。
//
// web 版会先把图片上传到 Vercel Blob；桌面版没有服务端，图片直接以本地数据（data URL）插入。
// 这和 web 版在没配置 Blob（/api/upload 返回 401）时的效果一样。校验规则与 web 版保持一致。
//
// 时序要注意：novel 调 onUpload 之前，先用 FileReader 读出预览并插入占位符；onUpload 兑现后，
// 再把占位符换成图片。如果这里立即 resolve，then 回调会赶在占位符插入之前执行，找不到占位符就
// 直接放弃，图片插不进去（web 版要等网络请求返回才 resolve，碰不到这个问题）。所以这里同样读一遍文件
// （排在 novel 的那次读取之后完成），再让出一个宏任务，确保占位符已经插进去了。
import { createImageUpload } from "novel";
import { toast } from "sonner";

const onUpload = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => setTimeout(() => resolve(reader.result as string), 0);
    reader.onerror = () => reject(reader.error ?? new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });

export const uploadFn = createImageUpload({
  onUpload,
  validateFn: (file) => {
    if (!file.type.includes("image/")) {
      toast.error("File type not supported.");
      return false;
    }
    if (file.size / 1024 / 1024 > 4) {
      toast.error("File size too big (max 4MB).");
      return false;
    }
    return true;
  },
});
