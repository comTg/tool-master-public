import type { Args, OpName, Result } from "@/lib/pdf-editor/protocol";

export interface KernelLike {
  call<K extends OpName>(op: K, args: Args<K>): Promise<Result<K>>;
}
