"use client";

// 桌面端专用的前端行为统一放这里。web 版没有这个文件：stage.config.mjs 的补丁把它挂进 layout.tsx，
// 顶替 web 版的 <SpeedInsights />。组件本身渲染为 null，逻辑都在模块加载时执行——
// fetch 守卫必须赶在任何业务代码发请求之前装好，monaco 的加载地址也必须在编辑器初始化之前配好。
import loader from "@monaco-editor/loader";

/** 暂存区自带的 monaco AMD 包目录，build-web.mjs 按实际安装的版本注入。 */
const MONACO_VS = process.env.NEXT_PUBLIC_DESKTOP_MONACO_VS;

if (typeof window !== "undefined") {
  installApiGuard();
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

export default function DesktopBridge() {
  return null;
}
