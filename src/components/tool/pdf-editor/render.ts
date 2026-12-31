// 渲染调度：Worker 是单线程的，一次只放一个渲染请求进去，编辑操作才不会排在一长串渲染后面。
interface Job {
  priority: number;
  run: () => Promise<unknown>;
}

export class RenderQueue {
  private pending = new Map<object, Job>();
  private busy = false;

  /** 同一 owner 的旧请求直接被顶掉 */
  request(owner: object, priority: number, run: () => Promise<unknown>) {
    this.pending.delete(owner);
    this.pending.set(owner, { priority, run });
    this.pump();
  }

  cancel(owner: object) {
    this.pending.delete(owner);
  }

  private pump() {
    if (this.busy) return;
    let next: [object, Job] | null = null;
    for (const e of this.pending) if (!next || e[1].priority < next[1].priority) next = e;
    if (!next) return;
    this.pending.delete(next[0]);
    this.busy = true;
    next[1]
      .run()
      .catch((e) => console.error("render", e))
      .finally(() => {
        this.busy = false;
        this.pump();
      });
  }
}
