import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { Plug, Wrench } from "lucide-react";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { TruncatedText } from "@/components/truncated-text";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { paramLocationLabel, sourceKindLabel, toolKindLabel } from "@/lib/ui/labels";
import { listProviders } from "@/lib/server/model-providers";
import { listSources, listTools } from "@/lib/server/tools";
import { ALL, pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { HttpToolDialog, HttpToolEditDialog } from "./http-tool-dialog";
import { McpSourceDialog } from "./mcp-source-dialog";
import { McpToolEditDialog } from "./mcp-tool-edit-dialog";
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

export default async function ToolsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user || user.role !== "admin") {
    return (
      <div className="grid gap-6">
        <PageHeader title="工具库" />
        <p className="text-muted-foreground">需要管理员权限。</p>
      </div>
    );
  }
  const query = await searchParams;
  // 工具列表走 ?page=，MCP 源走 ?sources=
  const sourcesPaging = pagePaging({ page: query.sources });
  const [tools, sources, providers] = await Promise.all([listTools(pagePaging(query)), listSources(sourcesPaging), listProviders(ALL)]);
  const providerOptions = providers.items.map((p) => ({ id: p.id, name: p.name, models: p.models.map((m) => ({ id: m.id })) }));
  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader title="工具库" description="注册 MCP 源与 HTTP 工具；标记为敏感的工具调用需要审批；被智能体草稿引用的工具不能删除" />
      <section className="grid min-w-0 gap-4">
        <SectionHeader title="工具列表" action={tools.items.length > 0 ? <HttpToolDialog providers={providerOptions} /> : undefined} />
        {tools.items.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Wrench />
              </EmptyMedia>
              <EmptyTitle>还没有工具</EmptyTitle>
              <EmptyDescription>注册 MCP 源或 HTTP 工具后会出现在这里。</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <HttpToolDialog providers={providerOptions} />
            </EmptyContent>
          </Empty>
        ) : null}
        {tools.items.length > 0 ? (
          <Card className="gap-0 overflow-hidden py-0 [&>[data-slot=table-container]]:max-h-[32rem]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>说明</TableHead>
                  <TableHead>敏感</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tools.items.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">{t.name}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {toolKindLabel(t.kind)}
                      {t.httpParamLocation ? <span className="text-muted-foreground"> · 参数放{paramLocationLabel(t.httpParamLocation)}</span> : null}
                    </TableCell>
                    <TableCell className="max-w-md">
                      {t.description ? <TruncatedText text={t.description} /> : null}
                      {t.httpUrl ? <span className="block truncate font-mono text-xs text-muted-foreground">{t.httpMethod} {t.httpUrl}</span> : null}
                      {Object.keys(t.httpHeaders).length > 0 ? <span className="block text-xs text-muted-foreground">{Object.keys(t.httpHeaders).length} 个请求头</span> : null}
                      {t.sourceId ? <span className="block text-xs text-muted-foreground">来自源工具 {t.sourceToolName}</span> : null}
                    </TableCell>
                    <TableCell>
                      <SensitiveToggle toolId={t.id} sensitive={t.sensitive} />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        {t.kind === "http" ? <HttpToolEditDialog tool={t} providers={providerOptions} /> : <McpToolEditDialog tool={t} />}
                        <DeleteConfirmDialog
                          name={t.name}
                          title={`删除工具「${t.name}」？`}
                          description="删除后挂载了它的智能体草稿将无法再调用它；仍被引用时会被拒绝。"
                          endpoint={`/api/tools/${t.id}`}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          <Pager of={tools} href="/tools" query={query} className="border-t" />
          </Card>
        ) : null}
      </section>
      <section className="grid min-w-0 gap-4">
        <SectionHeader title="MCP 源" action={sources.items.length > 0 ? <McpSourceDialog /> : undefined} />
        {sources.items.length === 0 ? (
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
        {sources.items.length > 0 ? (
          <Card className="gap-0 overflow-hidden py-0 [&>[data-slot=table-container]]:max-h-[32rem]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>地址</TableHead>
                  <TableHead>鉴权头</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sources.items.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell className="whitespace-nowrap">{sourceKindLabel(s.kind)}</TableCell>
                    <TableCell className="font-mono text-xs">{s.url}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {Object.keys(s.headers).length > 0 ? Object.entries(s.headers).map(([k, v]) => `${k}: ${v}`).join("；") : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end">
                        <DeleteConfirmDialog
                          name={s.name}
                          title={`删除 MCP 源「${s.name}」？`}
                          description="会一并删除从该源发现的所有工具；仍被智能体草稿引用时会被拒绝。"
                          endpoint={`/api/tool-sources/${s.id}`}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          <Pager of={sources} href="/tools" query={query} param="sources" className="border-t" />
          </Card>
        ) : null}
      </section>
    </div>
  );
}
