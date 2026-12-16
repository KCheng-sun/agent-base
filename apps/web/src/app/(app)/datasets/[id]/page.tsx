import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { FileText } from "lucide-react";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { getDataset } from "@/lib/server/datasets";
import { pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { TruncatedText } from "@/components/truncated-text";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CaseCreateDialog } from "./case-create-dialog";

export const metadata: Metadata = { title: "用例集详情 · Agent Base" };
export const dynamic = "force-dynamic";

export default async function DatasetDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="用例集详情" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const { id } = await params;
  const sp = await searchParams;
  const dataset = await getDataset(id, pagePaging(sp));
  if (!dataset) {
    return (
      <div className="grid gap-6">
        <PageHeader title="用例集详情" />
        <p className="text-muted-foreground">用例集不存在。</p>
      </div>
    );
  }

  const addButton = <CaseCreateDialog datasetId={dataset.id} />;

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title={dataset.name}
        description={dataset.description || `共 ${dataset.caseCount} 条用例`}
        actions={
          <div className="flex items-center gap-3">
            <Link href="/evaluations" className="text-sm text-muted-foreground underline-offset-3 hover:underline">
              返回评测
            </Link>
            {dataset.caseCount > 0 ? addButton : null}
          </div>
        }
      />

      {dataset.caseCount === 0 ? (
        <Empty className="min-h-64">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileText />
            </EmptyMedia>
            <EmptyTitle>还没有用例</EmptyTitle>
            <EmptyDescription>添加测试输入（及可选参考答案），或从生产运行详情一键转入。</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{addButton}</EmptyContent>
        </Empty>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>输入</TableHead>
                <TableHead>参考答案</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dataset.cases.items.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="max-w-md font-medium">
                    <TruncatedText text={c.input} />
                  </TableCell>
                  <TableCell className="max-w-md text-muted-foreground">
                    {c.expected ? <TruncatedText text={c.expected} /> : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <DeleteConfirmDialog
                      name={c.input.slice(0, 16)}
                      title="删除这条用例？"
                      description="删除后不可恢复，已完成的评测记录不受影响。"
                      endpoint={`/api/datasets/${dataset.id}/cases/${c.id}`}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager of={dataset.cases} href={`/datasets/${id}`} query={sp} className="border-t" />
        </Card>
      )}
    </div>
  );
}
