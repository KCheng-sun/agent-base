import Link from "next/link";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { listProviders } from "@/lib/server/model-providers";
import { listAgents } from "@/lib/server/agents";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { AgentCreateDialog } from "./agent-create-dialog";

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
    <div className="grid gap-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">智能体</h1>
        {providers.length > 0 ? <AgentCreateDialog providers={providers} /> : null}
      </div>
      {providers.length === 0 ? <p className="text-sm text-muted-foreground">请先在「模型供应商」页添加供应商。</p> : null}
      {agents.length === 0 ? <p className="text-muted-foreground">还没有智能体。</p> : null}
      <ul aria-label="智能体列表" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {agents.map((a) => (
          <li key={a.id}>
            <Card className="h-full">
              <CardHeader>
                <CardTitle>
                  <Link href={`/agents/${a.id}`} className="hover:underline">
                    {a.name}
                  </Link>
                </CardTitle>
                <CardAction>
                  <Badge variant={a.productionVersionId ? "secondary" : "outline"}>{a.productionVersionId ? "已发布" : "草稿"}</Badge>
                </CardAction>
                <CardDescription className="line-clamp-2">{a.description || a.systemPrompt}</CardDescription>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">模型 {a.model}</CardContent>
              {a.productionVersionId ? (
                <CardFooter>
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/agents/${a.id}/chat`}>使用</Link>
                  </Button>
                </CardFooter>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
