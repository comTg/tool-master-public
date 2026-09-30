// 桌面版 Next 配置：包一层 web 配置，只覆盖静态导出必需的几项。
// 暂存区里的 next.config.web.js 就是根目录 next.config.js 的副本（再打了 stage.config.mjs 的补丁），
// 所以 web 的 webpack 定制（wasm、Monaco、less）原样继承，不在这里重复维护。
const webConfig = require("./next.config.web.js");

function toDesktop(config) {
  // 导出模式下 headers 不生效，只会报警告（已在 Next 15.2.8 源码确认）
  const { headers: _headers, ...rest } = config;
  return {
    ...rest,
    output: "export",
    images: { ...rest.images, unoptimized: true },
  };
}

module.exports =
  typeof webConfig === "function" ? async (...args) => toDesktop(await webConfig(...args)) : toDesktop(webConfig);
