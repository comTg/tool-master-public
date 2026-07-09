import { Suspense } from "react";
import Client from "../tool/client";
import { ReactNode } from "react";

// 复用 /tool 的侧边栏外壳（DashboardLayout）。Client 内部用 useSearchParams（?bare），
// 需置于 Suspense 边界内。
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Client>{children}</Client>
    </Suspense>
  );
}
