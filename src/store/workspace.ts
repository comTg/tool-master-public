"use client";
// 工作台窗口状态（zustand + 持久化）。
// 每个「窗口」是某个工具的一个实例；同一工具默认只开一个窗口，再次打开则聚焦。
// 窗口只要不关闭就一直挂载（最小化仅用 CSS 隐藏），从而天然实现 keep-alive：
// 后台工具持续运行、内部状态不丢。布局（位置/尺寸/层级）持久化到 localStorage。
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { generateId } from "@/lib/utils";
import { getTool } from "@/data/tool-registry";
import { recordToolUse } from "@/lib/recent-tools";

export interface WinBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WinState {
  id: string;
  toolId: string;
  box: WinBox;
  z: number;
  minimized: boolean;
  maximized: boolean;
}

interface WorkspaceStore {
  windows: WinState[];
  activeId: string | null;
  topZ: number;
  /** 拖拽/缩放进行中：用于给所有 iframe 临时关掉 pointer-events，避免吞掉指针事件。 */
  interacting: boolean;

  openTool: (toolId: string, defaultSize?: { width: number; height: number }) => void;
  closeWindow: (id: string) => void;
  closeAll: () => void;
  focusWindow: (id: string) => void;
  setBox: (id: string, box: Partial<WinBox>) => void;
  toggleMinimize: (id: string) => void;
  toggleMaximize: (id: string) => void;
  restoreWindow: (id: string) => void;
  setInteracting: (v: boolean) => void;
}

const DEFAULT_SIZE = { width: 760, height: 560 };

// 新窗口默认落位时避开顶部悬浮工具条的竖向偏移。仅影响初始位置——
// 窗口开出来后可像底部任务栏一样自由拖到工具条下方（拖拽不再保留这段高度）。
const SPAWN_TOP = 56;

export const useWorkspace = create<WorkspaceStore>()(
  persist(
    (set, get) => ({
      windows: [],
      activeId: null,
      topZ: 1,
      interacting: false,

      openTool: (toolId, defaultSize) => {
        const state = get();
        // 记入「最近使用」。component 模式的工具不走路由，只能在这里记；
        // iframe 模式的工具会在其 /tool/<id>?bare=1 文档内重复记一次，去重后不影响结果。
        const href = getTool(toolId)?.href;
        if (href) recordToolUse(href);
        // 去重：同一工具已开则取消最小化并聚焦。
        const existing = state.windows.find((w) => w.toolId === toolId);
        if (existing) {
          const z = state.topZ + 1;
          set({
            topZ: z,
            activeId: existing.id,
            windows: state.windows.map((w) =>
              w.id === existing.id ? { ...w, z, minimized: false } : w,
            ),
          });
          return;
        }
        const size = defaultSize ?? DEFAULT_SIZE;
        const n = state.windows.length;
        const offset = (n % 6) * 28;
        const z = state.topZ + 1;
        const win: WinState = {
          id: generateId(),
          toolId,
          box: { x: 48 + offset, y: SPAWN_TOP + offset, width: size.width, height: size.height },
          z,
          minimized: false,
          maximized: false,
        };
        set({ windows: [...state.windows, win], activeId: win.id, topZ: z });
      },

      closeWindow: (id) =>
        set((s) => ({
          windows: s.windows.filter((w) => w.id !== id),
          activeId:
            s.activeId === id
              ? (s.windows.filter((w) => w.id !== id).slice(-1)[0]?.id ?? null)
              : s.activeId,
        })),

      closeAll: () => set({ windows: [], activeId: null }),

      focusWindow: (id) =>
        set((s) => {
          if (s.activeId === id && s.windows.find((w) => w.id === id)?.z === s.topZ) return s;
          const z = s.topZ + 1;
          return {
            topZ: z,
            activeId: id,
            windows: s.windows.map((w) => (w.id === id ? { ...w, z } : w)),
          };
        }),

      setBox: (id, box) =>
        set((s) => ({
          windows: s.windows.map((w) => (w.id === id ? { ...w, box: { ...w.box, ...box } } : w)),
        })),

      toggleMinimize: (id) =>
        set((s) => ({
          windows: s.windows.map((w) =>
            w.id === id ? { ...w, minimized: !w.minimized } : w,
          ),
          activeId: s.activeId === id ? null : s.activeId,
        })),

      toggleMaximize: (id) => {
        const s = get();
        const z = s.topZ + 1;
        set({
          topZ: z,
          activeId: id,
          windows: s.windows.map((w) =>
            w.id === id ? { ...w, maximized: !w.maximized, minimized: false, z } : w,
          ),
        });
      },

      restoreWindow: (id) => {
        const s = get();
        const z = s.topZ + 1;
        set({
          topZ: z,
          activeId: id,
          windows: s.windows.map((w) =>
            w.id === id ? { ...w, minimized: false, z } : w,
          ),
        });
      },

      setInteracting: (v) => set({ interacting: v }),
    }),
    {
      name: "workspace-windows",
      // 只持久化布局，不持久化交互中的瞬时标记。
      partialize: (s) => ({
        windows: s.windows,
        activeId: s.activeId,
        topZ: s.topZ,
      }),
    },
  ),
);
