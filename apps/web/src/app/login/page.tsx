import type { Metadata } from "next";
import { userCount } from "@/lib/server/auth";
import { AuthForm } from "./auth-form";

export const metadata: Metadata = { title: "登录 · Agent Base" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const hasUsers = (await userCount()) > 0;
  return <AuthForm key={hasUsers ? "login" : "setup"} mode={hasUsers ? "login" : "setup"} next={next} />;
}
