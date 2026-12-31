import type { Args, Bitmap, DocState, OpName, Result } from "../../protocol";
import type { ImageItem, PageModel } from "../interp";
import type { Block } from "../segment";
import type { Host } from "../session";

/** 一组操作的实现表：键是协议里的 op 名 */
export type Handlers<K extends OpName> = { [P in K]: (a: Args<P>) => Result<P> | Promise<Result<P>> };

/** 分组操作能用到的引擎能力 */
export interface OpHost extends Host {
  /**
   * 所有修改的唯一入口：开事务 → fn → 提交；抛错则整体回滚。
   * fn 里用 store.create/replace/mutate 写对象，用 store.touchPage 标记受影响的页。
   */
  commit<T>(label: string, fn: () => T | Promise<T>): Promise<{ state: DocState; value: T }>;
  state(dirty: number[] | "all"): DocState;
  blocks(page: number): Block[];
  /** 借渲染器把任意格式的图像对象解码成 RGBA；解不出返回 null */
  pixels(model: PageModel, it: ImageItem, max?: number): Bitmap | null;
  /** 打开时的原始文件字节（空白文档为 null）。对象仓库打开后会重排，签名校验必须用它 */
  readonly source: Uint8Array | null;
  /** 打开时用的密码，解析加密的 source 需要它 */
  readonly password?: string;
  /** 浏览器里由 OffscreenCanvas 实现；测试环境可能没有 */
  encodeJpeg?(b: Bitmap, quality: number): Promise<Uint8Array>;
}

export const todo = (name: string) => (): never => {
  throw new Error(`${name}还在开发中`);
};
