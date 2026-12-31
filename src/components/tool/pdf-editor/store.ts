import { useSyncExternalStore } from "react";

export class Store<T extends object> {
  state: T;
  private listeners = new Set<() => void>();
  constructor(init: T) {
    this.state = init;
  }
  set(patch: Partial<T>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
}

/** selector 必须返回稳定引用（状态里现成的值或原始值） */
export function useStore<T extends object, R>(store: Store<T>, selector: (s: T) => R): R {
  return useSyncExternalStore(store.subscribe, () => selector(store.state));
}
