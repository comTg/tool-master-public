"use server";

import { redirect } from "next/navigation";

export async function goToToolHome() {
  redirect("/tool");
}