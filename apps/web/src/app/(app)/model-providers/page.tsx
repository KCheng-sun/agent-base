import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Plug } from "lucide-react";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { providerTypeLabel } from "@/lib/ui/labels";
import { listProviders } from "@/lib/server/model-providers";
import { ALL, pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { ProviderDialog } from "./provider-dialog";

export const metadata: Metadata = { title: "模型供应商 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function ModelProvidersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user || user.role !== "admin") {
    return (
      <div className="grid gap-6">
        <PageHeader title="模型供应商" />
        <p className="text-muted-foreground">需要管理员权限。</p>
      </div>
    );
  }
  const query = await searchParams;
  const providers = await listProviders(pagePaging(query));
  return (
    <div className="grid gap-6">
      {/* 空列表时入口只在空状态里，避免同屏两个「新建供应商」 */}
      <PageHeader title="模型供应商" description="模型供应商及其可用模型；保存前可测试连接" actions={providers.items.length > 0 ? <ProviderDialog /> : undefined} />
      {providers.items.length === 0 ? (
        <Empty className="min-h-64">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Plug />
            </EmptyMedia>
            <EmptyTitle>还没有供应商</EmptyTitle>
            <EmptyDescription>添加模型供应商后才能创建智能体。</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <ProviderDialog />
          </EmptyContent>
        </Empty>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名称</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>Base URL</TableHead>
                <TableHead>API Key</TableHead>
                <TableHead>模型</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {providers.items.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell className="whitespace-nowrap">{providerTypeLabel(p.type)}</TableCell>
                  <TableCell className="font-mono text-xs">{p.baseUrl}</TableCell>
                  <TableCell className="font-mono text-xs">{p.apiKey}</TableCell>
                  <TableCell>{p.models.map((m) => `${m.id}（${m.contextWindow}）`).join("、")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager of={providers} href="/model-providers" query={query} className="border-t" />
        </Card>
      )}
    </div>
  );
}
