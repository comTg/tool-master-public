// Node 的 ESM 解析要求写全扩展名，而项目源码按 bundler 习惯写 "./pdf-geometry"。
// 这个 hook 在解析失败时补一次 .ts，让验证脚本能直接吃 src/lib 下的纯逻辑。
export async function resolve(specifier, context, next) {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    try {
      return await next(specifier, context);
    } catch (e) {
      if (e?.code === "ERR_MODULE_NOT_FOUND") return next(`${specifier}.ts`, context);
      throw e;
    }
  }
  return next(specifier, context);
}
