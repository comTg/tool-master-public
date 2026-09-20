// 注册 TS 解析 hook，供 verify-* 脚本直接 import src/lib 下的纯逻辑。
import { register } from "node:module";
register("./ts-resolve.mjs", import.meta.url);
