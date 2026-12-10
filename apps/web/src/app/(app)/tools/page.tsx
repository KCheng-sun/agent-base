import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { Plug, Wrench } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { paramLocationLabel, sourceKindLabel, toolKindLabel } from "@/lib/ui/labels";
import { listSources, listTools } from "@/lib/server/tools";
import { HttpToolDialog } from "./http-tool-dialog";
import { McpSourceDialog } from "./mcp-source-dialog";
import { SensitiveToggle } from "./sensitive-toggle";

export const metadata: Metadata = { title: "工具库 · Agent Base" };

export const dynamic = "force-dynamic";

function SectionHeader({ title, action }: { title: string; action: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <SectionTitle>{title}</SectionTitle>
      {action}
    </div>
  );
}

export default async function ToolsPage() {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user || user.role !== "admin") {
    return (
      <div className="grid gap-6">
        <PageHeader title="工具库" />
        <p className="text-muted-foreground">需要管理员权限。</p>
      </div>
    );
  }
  const [tools, sources] = await Promise.all([listTools(), listSources()]);
  return (
    <div className="grid gap-8">
      <PageHeader title="工具库" description="注册 MCP 源与 HTTP 工具；标记为敏感的工具调用需要审批" />
      <section className="grid gap-4">
        <SectionHeader title="工具列表" action={tools.length > 0 ? <HttpToolDialog /> : undefined} />
        {tools.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Wrench />
              </EmptyMedia>
              <EmptyTitle>还没有工具</EmptyTitle>
              <EmptyDescription>注册 MCP 源或 HTTP 工具后会出现在这里。</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <HttpToolDialog />
            </EmptyContent>
          </Empty>
        ) : null}
        {tools.length > 0 ? (
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>说明</TableHead>
                  <TableHead>敏感</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tools.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">{t.name}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {toolKindLabel(t.kind)}
                      {t.httpParamLocation ? <span className="text-muted-foreground"> · 参数放{paramLocationLabel(t.httpParamLocation)}</span> : null}
                    </TableCell>
                    <TableCell>
                      {t.description}
                      {t.httpUrl ? <span className="block font-mono text-xs text-muted-foreground">{t.httpMethod} {t.httpUrl}</span> : null}
                      {t.sourceId ? <span className="block text-xs text-muted-foreground">来自源工具 {t.sourceToolName}</span> : null}
                    </TableCell>
                    <TableCell>
                      <SensitiveToggle toolId={t.id} sensitive={t.sensitive} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        ) : null}
      </section>
      <section className="grid gap-4">
        <SectionHeader title="MCP 源" action={sources.length > 0 ? <McpSourceDialog /> : undefined} />
        {sources.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Plug />
              </EmptyMedia>
              <EmptyTitle>还没有 MCP 源</EmptyTitle>
              <EmptyDescription>注册后自动发现其中的工具。</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <McpSourceDialog />
            </EmptyContent>
          </Empty>
        ) : null}
        {sources.length > 0 ? (
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>地址</TableHead>
                  <TableHead>鉴权头</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sources.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell className="whitespace-nowrap">{sourceKindLabel(s.kind)}</TableCell>
                    <TableCell className="font-mono text-xs">{s.url}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {Object.keys(s.headers).length > 0 ? Object.entries(s.headers).map(([k, v]) => `${k}: ${v}`).join("；") : "—"}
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
