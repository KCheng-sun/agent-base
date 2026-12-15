import type { Metadata } from "next";
import { userCount } from "@/lib/server/auth";
import { AuthForm } from "./auth-form";

export const metadata: Metadata = { title: "登录 · Agent Base" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  const hasUsers = (await userCount()) > 0;
  return (
    <main className="grid min-h-svh lg:grid-cols-2">
      {/* 分栏左侧：非纯白面板，与应用侧边栏同色，登录前后视觉连贯；上放品牌标记、下放标语 */}
      <div data-slot="login-panel" className="hidden flex-col justify-between bg-sidebar p-12 text-sidebar-foreground lg:flex">
        <span aria-hidden="true" className="grid size-14 place-items-center rounded-xl bg-primary text-2xl font-bold text-primary-foreground">
          A
        </span>
        <p className="max-w-sm text-3xl leading-tight font-semibold tracking-tight">自主规划型智能体托管平台</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="grid w-full max-w-sm gap-6">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="grid size-9 place-items-center rounded-md bg-primary text-base font-bold text-primary-foreground">
              A
            </span>
            <span className="text-lg font-semibold">Agent Base</span>
          </div>
          <AuthForm key={hasUsers ? "login" : "setup"} mode={hasUsers ? "login" : "setup"} next={next} />
        </div>
      </div>
    </main>
  );
}
