import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAgent, listVersions } from "@/lib/server/agents";
import { listProviders } from "@/lib/server/model-providers";
import { listTools } from "@/lib/server/tools";
import { listSkills } from "@/lib/server/skills";
import { AgentEditForm } from "./agent-edit-form";
import { ApiKeyButton, PublishButton, RollbackButton } from "./agent-version-actions";

export const metadata: Metadata = { title: "智能体 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function AgentEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="智能体" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const agent = await getAgent(id);
  if (!agent) {
    return (
      <div className="grid gap-6">
        <PageHeader title="智能体不存在" />
        <Link href="/agents" className="text-sm underline underline-offset-3">
          返回列表
        </Link>
      </div>
    );
  }
  const [providers, tools, skills, versions] = await Promise.all([listProviders(), listTools(), listSkills(), listVersions(id)]);
  return (
    <div className="grid gap-8">
      <PageHeader
        title={agent.name}
        description={agent.description || undefined}
        actions={
          <Link href="/agents" className="text-sm underline underline-offset-3">
            返回列表
          </Link>
        }
      />
      <AgentEditForm
        agent={agent}
        providers={providers.map((p) => ({ id: p.id, name: p.name, models: p.models.map((m) => ({ id: m.id })) }))}
        tools={tools.map((t) => ({ id: t.id, name: t.name, sensitive: t.sensitive }))}
        skills={skills.map((s) => ({ id: s.id, name: s.name }))}
      />
      <section className="grid gap-4">
        <SectionTitle>API key</SectionTitle>
        <p className="text-sm text-muted-foreground">
          {agent.hasApiKey ? "已设置。重置后旧 key 立即失效，外部调用默认打生产版本。" : "未设置。签发后外部可用 key 调用生产版本。"}
        </p>
        <ApiKeyButton agentId={agent.id} hasApiKey={agent.hasApiKey} />
      </section>
      <section className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <SectionTitle>版本</SectionTitle>
          <div className="flex flex-wrap items-center gap-2">
            <PublishButton agentId={agent.id} />
            {agent.productionVersionId ? (
              <Button asChild variant="outline">
                <Link href={`/agents/${agent.id}/chat`}>使用</Link>
              </Button>
            ) : null}
          </div>
        </div>
        {versions.length === 0 ? <p className="text-sm text-muted-foreground">从未发布。</p> : null}
        {versions.length > 0 ? (
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>版本</TableHead>
                  <TableHead>发布时间</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {versions.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell className="font-medium">v{v.version}</TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">{v.createdAt.toLocaleString("zh-CN")}</TableCell>
                    <TableCell>{v.isProduction ? <Badge variant="success">生产版本 v{v.version}</Badge> : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-right">
                      <RollbackButton agentId={agent.id} versionId={v.id} disabled={v.isProduction} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        ) : null}
      </section>
    </div>
  );
}
