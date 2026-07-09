import { Suspense } from "react";
import Client from "./client";
import { ReactNode } from "react";

type Props = {
  children: ReactNode;
};


export default async function Layout({ children }: Props) {
  // Client 内部使用 useSearchParams(?bare)，需置于 Suspense 边界内。
  return (
    <Suspense fallback={null}>
      <Client>{children}</Client>
    </Suspense>
  );
}
