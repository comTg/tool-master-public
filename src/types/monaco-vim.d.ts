declare module "monaco-vim" {
  /**
   * Vim 实例接口
   */
  export interface IVimInstance {
    /**
     * 销毁Vim实例
     */
    dispose(): void;
  }

  /**
   * 初始化Vim模式
   * @param editor Monaco编辑器实例
   * @param statusBar 状态栏元素
   * @returns Vim实例
   */
  export function initVimMode(editor: any, statusBar: HTMLElement): IVimInstance;
} 