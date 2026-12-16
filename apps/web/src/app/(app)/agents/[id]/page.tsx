import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAgent, listAgents, listVersions } from "@/lib/server/agents";
import { ALL, pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { listProviders } from "@/lib/server/model-providers";
import { listTools } from "@/lib/server/tools";
import { listSkills } from "@/lib/server/skills";
import { AgentEditForm } from "./agent-edit-form";
import { RollbackButton } from "./agent-version-actions";

export const metadata: Metadata = { title: "智能体 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function AgentEditPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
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
  const sp = await searchParams;
  // 版本表分页（?page=）；全量版本只用来判断生产版本与子智能体钉住的版本
  const [providers, tools, skills, versions, allVersions, allAgents] = await Promise.all([
    listProviders(ALL),
    listTools(ALL),
    listSkills(ALL),
    listVersions(id, pagePaging(sp)),
    listVersions(id, ALL),
    listAgents(ALL),
  ]);
  const publishedOthers = allAgents.items.filter((a) => a.id !== id && a.productionVersionId !== null);
  const prodVersionsByAgent = new Map(
    await Promise.all(
      publishedOthers.map(async (a) => {
        const vs = (await listVersions(a.id, ALL)).items;
        const prod = vs.find((v) => v.isProduction);
        return [a.id, prod ?? null] as const;
      }),
    ),
  );
  const subagentOptions = publishedOthers
    .map((a) => ({ id: a.id, name: a.name, description: a.description, prodVersion: prodVersionsByAgent.get(a.id)?.version ?? 0 }))
    .filter((a) => a.prodVersion > 0);
  const prodVersion = allVersions.items.find((v) => v.isProduction);
  const snapshotSubagents = prodVersion?.config.subagents ?? [];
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
        providers={providers.items.map((p) => ({ id: p.id, name: p.name, models: p.models.map((m) => ({ id: m.id })) }))}
        tools={tools.items.map((t) => ({ id: t.id, name: t.name, sensitive: t.sensitive }))}
        skills={skills.items.map((s) => ({ id: s.id, name: s.name }))}
        subagents={subagentOptions}
      />
      {snapshotSubagents.length > 0 ? (
        <section className="grid gap-3">
          <SectionTitle>生产版本钉住的子智能体</SectionTitle>
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>子智能体</TableHead>
                  <TableHead>快照版本</TableHead>
                  <TableHead>当前状态</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {snapshotSubagents.map((s) => {
                  const latest = prodVersionsByAgent.get(s.agentId);
                  const outdated = latest && latest.id !== s.versionId;
                  return (
                    <TableRow key={s.agentId}>
                      <TableCell className="font-medium">
                        <Link href={`/agents/${s.agentId}`} className="hover:underline">
                          {s.name}
                        </Link>
                      </TableCell>
                      <TableCell>v{s.version}</TableCell>
                      <TableCell>
                        {outdated ? (
                          <Badge variant="warning">有新版本（v{latest.version}），重新发布后生效</Badge>
                        ) : (
                          <Badge variant="secondary">已是最新</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        </section>
      ) : null}
      <section className="grid gap-4">
        <SectionTitle>版本</SectionTitle>
        {versions.items.length === 0 ? <p className="text-sm text-muted-foreground">从未发布。</p> : null}
        {versions.items.length > 0 ? (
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
                {versions.items.map((v) => (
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
            <Pager of={versions} href={`/agents/${id}`} query={sp} className="border-t" />
          </Card>
        ) : null}
      </section>
    </div>
  );
}
