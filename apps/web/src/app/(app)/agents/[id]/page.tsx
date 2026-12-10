import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { getAgent, listVersions } from "@/lib/server/agents";
import { listProviders } from "@/lib/server/model-providers";
import { listTools } from "@/lib/server/tools";
import { listSkills } from "@/lib/server/skills";
import { AgentEditForm } from "./agent-edit-form";
import { Button } from "@/components/ui/button";
import { ApiKeyButton, PublishButton, RollbackButton } from "./agent-version-actions";

export const metadata: Metadata = { title: "智能体 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function AgentEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <h1 className="text-2xl font-semibold">智能体</h1>
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const agent = await getAgent(id);
  if (!agent) {
    return (
      <div className="grid gap-6">
        <h1 className="text-2xl font-semibold">智能体不存在</h1>
        <a href="/agents" className="underline">
          返回列表
        </a>
      </div>
    );
  }
  const [providers, tools, skills, versions] = await Promise.all([listProviders(), listTools(), listSkills(), listVersions(id)]);
  return (
    <div className="grid gap-8">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">{agent.name}</h1>
        <a href="/agents" className="text-sm underline">
          返回列表
        </a>
      </div>
      <AgentEditForm
        agent={agent}
        providers={providers.map((p) => ({ id: p.id, name: p.name, models: p.models.map((m) => ({ id: m.id })) }))}
        tools={tools.map((t) => ({ id: t.id, name: t.name, sensitive: t.sensitive }))}
        skills={skills.map((s) => ({ id: s.id, name: s.name }))}
      />
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">API key</h2>
        <p className="text-sm text-muted-foreground">
          {agent.hasApiKey ? "已设置。重置后旧 key 立即失效，外部调用默认打生产版本。" : "未设置。签发后外部可用 key 调用生产版本。"}
        </p>
        <ApiKeyButton agentId={agent.id} hasApiKey={agent.hasApiKey} />
      </section>
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">版本</h2>
        <div className="flex items-center gap-2">
          <PublishButton agentId={agent.id} />
          {agent.productionVersionId ? (
            <Button asChild variant="outline">
              <Link href={`/agents/${agent.id}/chat`}>使用</Link>
            </Button>
          ) : null}
        </div>
        {versions.length === 0 ? <p className="text-sm text-muted-foreground">从未发布。</p> : null}
        <ol className="grid gap-3">
          {versions.map((v) => (
            <li key={v.id} className="flex items-center justify-between gap-4 rounded-lg border p-4">
              <div className="grid gap-1">
                <span className="font-medium">v{v.version}</span>
                <span className="text-sm text-muted-foreground">发布于 {v.createdAt.toLocaleString("zh-CN")}</span>
                {v.isProduction ? <span className="text-sm font-medium text-green-700">生产版本 v{v.version}</span> : null}
              </div>
              <RollbackButton agentId={agent.id} versionId={v.id} disabled={v.isProduction} />
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
