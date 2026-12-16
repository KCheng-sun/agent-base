import Link from "next/link";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { listProviders } from "@/lib/server/model-providers";
import { listAgents } from "@/lib/server/agents";
import { ALL, pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";
import { Bot } from "lucide-react";
import { AgentCardActions } from "./agent-card-actions";
import { AgentCreateDialog } from "./agent-create-dialog";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "智能体 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function AgentsPage({ searchParams }: { searchParams: Promise<{ agent?: string; session?: string }> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="智能体" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const query = await searchParams;
  // 「会话记录」页的「继续对话」带 ?agent=&session= 过来：对应卡片直接打开那段对话
  const [agents, providers] = await Promise.all([listAgents(pagePaging(query)), listProviders(ALL)]);
  const openFor = typeof query.agent === "string" && typeof query.session === "string" && query.session ? { agentId: query.agent, sessionId: query.session } : null;
  const canCreate = providers.items.length > 0;
  return (
    <div className="grid gap-6">
      {/* 页头的主操作只在列表非空时出现；空列表时入口放在空状态里，避免同屏两个「新建智能体」 */}
      <PageHeader title="智能体" description="创建草稿、发布版本，已发布的智能体可直接使用" actions={canCreate && agents.items.length > 0 ? <AgentCreateDialog providers={providers.items} /> : undefined} />
      {agents.items.length === 0 ? (
        <Empty className="min-h-64">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Bot />
            </EmptyMedia>
            <EmptyTitle>{canCreate ? "还没有智能体" : "缺少模型供应商"}</EmptyTitle>
            <EmptyDescription>
              {canCreate
                ? "创建第一个智能体，发布后即可在对话中使用。"
                : user.role === "admin"
                  ? (
                      <>
                        请先在 <Link href="/model-providers">模型供应商</Link> 页添加。
                      </>
                    )
                  : "请联系管理员添加模型供应商。"}
            </EmptyDescription>
          </EmptyHeader>
          {canCreate ? (
            <EmptyContent>
              <AgentCreateDialog providers={providers.items} />
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <ul aria-label="智能体列表" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {agents.items.map((a) => (
            <li key={a.id}>
              <Card className="h-full">
                <CardHeader>
                  <CardTitle>
                    <Link href={`/agents/${a.id}`} className="hover:underline">
                      {a.name}
                    </Link>
                  </CardTitle>
                  <CardAction>
                    <Badge variant={a.productionVersionId ? "success" : "secondary"}>{a.productionVersionId ? "已发布" : "草稿"}</Badge>
                  </CardAction>
                  {/* col-span-full：标题行右侧还有徽标占的列，不跨列的话线会被挤到标题旁边 */}
                  <Separator className="col-span-full my-1" />
                  <CardDescription className="line-clamp-2">{a.description || a.systemPrompt}</CardDescription>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">模型 {a.model}</CardContent>
                <AgentCardActions agentId={a.id} agentName={a.name} initialSessionId={openFor?.agentId === a.id ? openFor.sessionId : null} />
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Pager of={agents} href="/agents" query={query} />
    </div>
  );
}
