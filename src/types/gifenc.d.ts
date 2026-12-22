// gifenc 没有自带类型，这里只声明用到的部分。
declare module "gifenc" {
  type Format = "rgb565" | "rgb444" | "rgba4444";
  type Palette = number[][];
  type Pixels = Uint8Array | Uint8ClampedArray;

  interface FrameOptions {
    palette?: Palette;
    transparent?: boolean;
    transparentIndex?: number;
    /** 毫秒 */
    delay?: number;
    /** 1 = 保留本帧画面，2 = 显示完清空 */
    dispose?: number;
    /** 0 = 无限循环，-1 = 只播一次；只有第一帧的值生效 */
    repeat?: number;
  }

  export function GIFEncoder(): {
    writeFrame(index: Uint8Array, width: number, height: number, options?: FrameOptions): void;
    finish(): void;
    bytes(): Uint8Array<ArrayBuffer>;
  };
  export function quantize(rgba: Pixels, maxColors: number, options?: { format?: Format }): Palette;
  export function applyPalette(rgba: Pixels, palette: Palette, format?: Format): Uint8Array;
}
