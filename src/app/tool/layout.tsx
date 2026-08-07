import { Suspense } from "react";
import Client from "./client";
import { ReactNode } from "react";
import { RecentToolRecorder } from "@/components/tool/RecentToolRecorder";

type Props = {
  children: ReactNode;
};


export default async function Layout({ children }: Props) {
  // Client 内部使用 useSearchParams(?bare)，需置于 Suspense 边界内。
  // RecentToolRecorder 只用 usePathname，放在边界外即可，且 bare 模式同样记录。
  return (
    <>
      <RecentToolRecorder />
      <Suspense fallback={null}>
        <Client>{children}</Client>
      </Suspense>
    </>
  );
}
