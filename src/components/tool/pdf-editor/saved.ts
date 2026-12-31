// 有没有未导出的修改：按撤销历史的位置判断，撤销回导出时的位置就算干净。
// 只看 history.depth 不够：撤销栈有上限，到顶后深度不再变化。
export class SaveMark {
  private next = 0;
  private current = 0;
  private saved = 0;
  private past: number[] = [];
  private future: number[] = [];

  /** 打开或新建 */
  reset() {
    this.past = [];
    this.future = [];
    this.current = this.saved = ++this.next;
  }

  /** 一次事务（或连续几个合并回报的事务）改了文档 */
  change(steps: number) {
    for (let i = 0; i < Math.max(1, steps); i++) {
      this.past.push(this.current);
      this.current = ++this.next;
    }
    this.future = [];
  }

  undo() {
    this.step(this.past, this.future);
  }
  redo() {
    this.step(this.future, this.past);
  }
  private step(from: number[], to: number[]) {
    to.push(this.current);
    // 历史比记录的长（不该发生）时宁可当作改过
    this.current = from.pop() ?? ++this.next;
  }

  /** 导出前记下位置，导出成功后再落定：期间的新修改不算已保存 */
  get position() {
    return this.current;
  }
  keep(position: number) {
    this.saved = position;
  }
  get dirty() {
    return this.current !== this.saved;
  }
}
