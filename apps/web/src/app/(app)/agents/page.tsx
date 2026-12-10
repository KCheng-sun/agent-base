import Link from "next/link";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { listProviders } from "@/lib/server/model-providers";
import { listAgents } from "@/lib/server/agents";
import { AgentCreateForm } from "./agent-create-form";

export const metadata: Metadata = { title: "智能体 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function AgentsPage() {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <h1 className="text-2xl font-semibold">智能体</h1>
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const [agents, providers] = await Promise.all([listAgents(), listProviders()]);
  return (
    <div className="grid gap-8">
      <h1 className="text-2xl font-semibold">智能体</h1>
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">新建智能体草稿</h2>
        {providers.length === 0 ? <p className="text-sm text-muted-foreground">请先在「模型供应商」页添加供应商。</p> : <AgentCreateForm providers={providers} />}
      </section>
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">已有智能体</h2>
        {agents.length === 0 ? <p className="text-sm text-muted-foreground">还没有智能体。</p> : null}
        <ul className="grid gap-3">
          {agents.map((a) => (
            <li key={a.id} className="grid gap-1 rounded-lg border p-4">
              <a href={`/agents/${a.id}`} className="text-lg font-semibold underline">
                {a.name}
              </a>
              <p className="text-sm text-muted-foreground">
                模型 {a.model} · {a.productionVersionId ? "已发布" : "草稿"}
                {a.productionVersionId ? (
                  <>
                    {" · "}
                    <Link href={`/agents/${a.id}/chat`} className="underline">
                      使用
                    </Link>
                  </>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
