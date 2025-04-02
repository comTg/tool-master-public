import Client from "./client";
import { ReactNode } from "react";
import Document from "@/components/Document";
import { Providers } from "@/app/providers";

type Props = {
  children: ReactNode;
};


export default async function Layout({ children }: Props) {
  return (
    <Document>
      <Providers>
        <Client>{children}</Client>
      </Providers>
    </Document>
  )
}