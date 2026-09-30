// 桌面版覆盖 src/actions/navigation.ts（原文件哈希登记在 desktop/stage.config.mjs）。
//
// web 版是 server action（redirect 到 /tool），而静态导出一遇到 server action 就报 ExportError。
// 调用方 GoDashboard 把它当 <form action> 用，React 19 同样接受普通的客户端函数，
// 所以这里直接整页跳转，导出签名保持不变。
export async function goToToolHome() {
  window.location.assign("/tool");
}
