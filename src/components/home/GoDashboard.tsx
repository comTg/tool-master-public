"use client";

import { goToToolHome } from "@/actions/navigation";

export default function GoDashboard({
  children,
  type = "dashboard",
}: {
  children: React.ReactNode;
  type?: "dashboard" | "tool";
}) {
  const actionMap = {
    dashboard: goToToolHome,
    tool: goToToolHome,
  };

  return <form action={actionMap[type]}>{children}</form>
  
}

