"use client";

// 桌面端专用的前端行为统一放这里。web 版没有这个文件：stage.config.mjs 的补丁把它挂进 layout.tsx，
// 顶替 web 版的 <SpeedInsights />。组件本身渲染为 null，逻辑都在模块加载时执行——
// fetch 守卫必须赶在任何业务代码发请求之前装好，monaco 的加载地址也必须在编辑器初始化之前配好。
import loader from "@monaco-editor/loader";
import { toast } from "sonner";

/** 暂存区自带的 monaco AMD 包目录，build-web.mjs 按实际安装的版本注入。 */
const MONACO_VS = process.env.NEXT_PUBLIC_DESKTOP_MONACO_VS;

if (typeof window !== "undefined") {
  installApiGuard();
  installDropGuard();
  installDownloadNotice();
  hideUnusableTranslationApis();
  // @monaco-editor/react 没配 loader 时会去 jsdelivr 拉 monaco，断网后编辑器一直停在骨架屏。
  // 它和这里用的是同一个 @monaco-editor/loader 实例，所以在这里配一次就对所有编辑器生效。
  if (MONACO_VS) loader.config({ paths: { vs: MONACO_VS } });
}

/**
 * WebView2 暴露了 Translator / LanguageDetector 接口，但并不能用（150 实测：Translator.availability
 * 对 en→zh、en→ja 都是 unavailable；LanguageDetector 显示 downloadable，create() 却永远不返回）。
 * 本地翻译工具只按「接口在不在」判断支持与否，于是默认的自动检测会一直卡在「翻译中…」。
 * 把这两个接口藏起来，工具就会走它现成的「当前浏览器不支持内置翻译 API」提示。
 * 以后 WebView2 真的支持了（availability 不再是 unavailable），删掉这个函数即可。
 */
function hideUnusableTranslationApis() {
  for (const name of ["Translator", "LanguageDetector"]) {
    if (name in window) Reflect.deleteProperty(window, name);
  }
}

/**
 * 同源的 /api/* 请求一律立即返回 404，模拟「没有服务端」。
 *
 * Tauri 找不到资源时会回退到 index.html 并返回 200，而且不区分 HTTP 方法。不拦的话，
 * image-converter 请求 /api/webp-to-gif 会拿到一段「成功」的 HTML、当成 GIF 返回，
 * 它原有的客户端降级逻辑就不会触发。返回 404 之后，现有的降级逻辑照常接管。
 */
function installApiGuard() {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");
    if (url.origin === window.location.origin && isApi) {
      return Promise.resolve(
        new Response(JSON.stringify({ message: "桌面版没有服务端接口" }), {
          status: 404,
          headers: { "content-type": "application/json; charset=utf-8" },
        }),
      );
    }
    return nativeFetch(input, init);
  };
}

/** 壳在下载结束时注入的数据（src-tauri/src/lib.rs 的 notify_download） */
type DownloadNotice = { ok: true; id: number; name: string; folder: string; reveal: string } | { ok: false };

declare global {
  interface Window {
    __tmDesktopDownload?: (notice: DownloadNotice) => void;
  }
}

/**
 * 下载完成提示：桌面版没有浏览器的下载栏，壳接管下载后 WebView2 自带的下载浮窗也不再出现，
 * 用户导出完不知道文件去了哪里。壳在保存结束时调用这里，弹出文件名和所在文件夹。
 *
 * 「打开文件夹」用同源的 window.open 回到壳里（new-window 回调拦下、不会真开窗口），
 * 只带序号不带路径，壳只认本次运行里自己存下的文件。
 */
function installDownloadNotice() {
  window.__tmDesktopDownload = (notice) => {
    if (!notice.ok) {
      toast.error("文件没有保存成功", { description: "请检查「下载」文件夹是否可写、磁盘空间是否足够后重试" });
      return;
    }
    const revealUrl = `${notice.reveal}?id=${notice.id}`;
    toast.success(`已保存：${notice.name}`, {
      description: `保存位置：${notice.folder}`,
      duration: 10000,
      action: { label: "打开文件夹", onClick: () => window.open(revealUrl, "_blank", "noopener") },
    });
  };
}

/** 浏览器原生就能把拖进来的文字插进去的 <input> 类型 */
const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "tel", "email", "password", "number"]);

/**
 * 拖放守卫：拖到没有拖放区接手的地方时，取消浏览器的默认处理，光标显示为禁止。
 *
 * 壳把拖放交还给 WebView2 之后（方案第六节「拖放」），文件、链接、页面里的图片拖到没人接的地方，
 * WebView2 默认会把整个窗口导航过去：应用没有地址栏和后退按钮，用户就困在那里，手上的编辑也丢了；
 * 拖的是外部链接时，还会被导航策略转去系统浏览器打开。
 *
 * 拖放区接手时都会 preventDefault，守卫看到 defaultPrevented 就不动，所以它必须排在所有拖放监听之后。
 * React 的事件委托挂在 document 上，天然比 window 先执行；工具自己挂在 window 上的监听，靠拖动每进入
 * 一个元素（dragenter）就把守卫重新挂到队尾来保证——否则守卫先把 dropEffect 置成 none，那个工具就收不到 drop。
 */
function installDropGuard() {
  const guard = (event: DragEvent) => {
    if (event.defaultPrevented || acceptsNativeDrop(event)) return;
    event.preventDefault();
    if (event.type === "dragover" && event.dataTransfer) event.dataTransfer.dropEffect = "none";
  };
  window.addEventListener(
    "dragenter",
    () => {
      for (const type of ["dragover", "drop"] as const) {
        window.removeEventListener(type, guard);
        window.addEventListener(type, guard);
      }
    },
    true,
  );
}

/** 浏览器原生就接得住的拖放：文件拖到 <input type="file"> 上，文字、链接拖进文本框或可编辑区域 */
function acceptsNativeDrop(event: DragEvent): boolean {
  const { target } = event;
  const types: readonly string[] = event.dataTransfer?.types ?? [];
  if (target instanceof HTMLInputElement && target.type === "file") return types.includes("Files");
  const editable =
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(target.type)) ||
    (target instanceof HTMLElement && target.isContentEditable);
  return editable && (types.includes("text/plain") || types.includes("text/uri-list"));
}

export default function DesktopBridge() {
  return null;
}
