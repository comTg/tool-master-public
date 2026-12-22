// 看板拖放的排序规则：纯函数，不碰数据库与 React。
//
// 约定：任务在列内的先后只由 order 决定。数组本身的顺序没有意义——从 IndexedDB 读出来是按 id 排的，
// 所以一律先按 order 排好再算位置，不能直接拿数组下标当位置用。

export type TaskStatus = "todo" | "doing" | "done";

interface OrderedTask {
  id: string;
  status: TaskStatus;
  order: number;
  updatedAt: string;
}

export const TASK_STATUSES: readonly TaskStatus[] = ["todo", "doing", "done"];

export const isTaskStatus = (id: unknown): id is TaskStatus => TASK_STATUSES.includes(id as TaskStatus);

const columnOf = <T extends OrderedTask>(tasks: T[], status: TaskStatus) =>
  tasks.filter((task) => task.status === status).sort((a, b) => a.order - b.order);

/**
 * 计算把任务拖到 overId 上之后的任务列表。overId 可以是列（列的 id 就是状态），也可以是另一张卡片：
 * - 同一列的卡片：移到它的位置；
 * - 另一列的卡片：换到那一列，插在它的位置上，它和后面的卡片顺次后移；
 * - 另一列的空白处：换到那一列的末尾。
 * 没有变化时原样返回传入的数组。
 */
export function moveTaskOver<T extends OrderedTask>(tasks: T[], activeId: string, overId: string): T[] {
  const active = tasks.find((task) => task.id === activeId);
  const overTask = tasks.find((task) => task.id === overId);
  const status = isTaskStatus(overId) ? overId : overTask?.status;
  if (!active || !status || activeId === overId) return tasks;

  const crossColumn = active.status !== status;
  // 落在本列的空白处（比如两张卡片的间隙）：位置不变
  if (!crossColumn && !overTask) return tasks;

  const target = columnOf(tasks, status);
  // 先记下目标位置再把自己拿掉：同列向下拖时，正好落在对方原来的位置上
  const position = overTask ? target.indexOf(overTask) : target.length;
  const rest = target.filter((task) => task.id !== activeId);
  rest.splice(position, 0, active);

  const orders = new Map(rest.map((task, index) => [task.id, index]));
  if (crossColumn) {
    columnOf(tasks, active.status)
      .filter((task) => task.id !== activeId)
      .forEach((task, index) => orders.set(task.id, index));
  }

  return tasks.map((task) => {
    const order = orders.get(task.id);
    if (order === undefined) return task;
    if (task.id === activeId && crossColumn) return { ...task, status, order, updatedAt: new Date().toISOString() };
    return task.order === order ? task : { ...task, order };
  });
}
