import { Inter } from "next/font/google";
// import Head from "next/head";
import { ReactNode } from "react";

const inter = Inter({
  subsets: ["latin"],
});

type Props = {
  children: ReactNode;
  bodyClassName?: string;
};

export default function Document({ children,  bodyClassName }: Props) {
  return (
    <html className={inter.className} lang="zh-CN" suppressHydrationWarning>
      {/* <Head> */}
        {/* <link rel="icon" href="/favicon.ico?v=2" /> */}
      {/* </Head> */}
      <body className={bodyClassName}>{children}</body>
    </html>
  );
}
