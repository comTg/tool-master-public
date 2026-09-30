// 白板（tldraw）的图标、字体、翻译默认都从 cdn.tldraw.com 取，断网后工具栏图标全部空白。
// 桌面版改读暂存区自带的一份：build-web.mjs 把 @tldraw/assets 复制到 NEXT_PUBLIC_DESKTOP_TLDRAW_BASE，
// 再由 stage.config.mjs 的补丁把这里导出的地址传给 <Tldraw assetUrls>。
import { getAssetUrls } from "@tldraw/assets/selfHosted";

export const desktopTldrawAssetUrls = getAssetUrls({ baseUrl: process.env.NEXT_PUBLIC_DESKTOP_TLDRAW_BASE });
