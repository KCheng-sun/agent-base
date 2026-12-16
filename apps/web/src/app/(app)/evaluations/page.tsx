import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { ClipboardCheck, Database } from "lucide-react";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { listAgents, listVersions } from "@/lib/server/agents";
import { listDatasets } from "@/lib/server/datasets";
import { listEvaluations } from "@/lib/server/evaluations";
import { listProviders } from "@/lib/server/model-providers";
import { ALL, pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { TruncatedText } from "@/components/truncated-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { evaluationKindLabel, evaluationStatus } from "@/lib/ui/labels";
import { DatasetCreateDialog } from "./dataset-create-dialog";
import { EvaluationCreateDialog } from "./evaluation-create-dialog";
import { EvaluationEditDialog } from "./evaluation-edit-dialog";
import { EvaluationOnlineToggle } from "./evaluation-online-toggle";

export const metadata: Metadata = { title: "评测 · Agent Base" };
export const dynamic = "force-dynamic";

export default async function EvaluationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="评测" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }

  const query = await searchParams;
  // 评测走 ?page=，用例集走 ?datasets=
  const [evaluations, datasets, agents, providers] = await Promise.all([
    listEvaluations(pagePaging(query)),
    listDatasets(pagePaging({ page: query.datasets })),
    listAgents(ALL),
    listProviders(ALL),
  ]);

  const agentOptions = await Promise.all(
    agents.items.map(async (a) => ({
      id: a.id,
      name: a.name,
      providerId: a.providerId,
      model: a.model,
      versions: (await listVersions(a.id, ALL)).items.map((v) => ({
        id: v.id,
        version: v.version,
        isProduction: v.isProduction,
      })),
    })),
  );
  const datasetOptions = datasets.items.map((d) => ({ id: d.id, name: d.name, caseCount: d.caseCount }));
  const providerOptions = providers.items.map((p) => ({ id: p.id, name: p.name, models: p.models.map((m) => ({ id: m.id })) }));

  const createEvalTrigger = (
    <EvaluationCreateDialog agents={agentOptions} datasets={datasetOptions} providers={providerOptions} />
  );
  const createDatasetTrigger = <DatasetCreateDialog />;

  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader title="评测" description="管理离线批量评测、在线抽样评审与用例集" />

      <section className="grid min-w-0 gap-4">
        <div className="flex items-center justify-between gap-4">
          <SectionTitle>评测记录</SectionTitle>
          {evaluations.items.length > 0 ? createEvalTrigger : null}
        </div>
        {evaluations.items.length === 0 ? (
          <Empty className="min-h-52">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ClipboardCheck />
              </EmptyMedia>
              <EmptyTitle>还没有评测记录</EmptyTitle>
              <EmptyDescription>先准备用例集，再发起离线批量评测或开启在线抽样评审。</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{createEvalTrigger}</EmptyContent>
          </Empty>
        ) : (
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>智能体</TableHead>
                  <TableHead>用例集 / 抽样</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>均分</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {evaluations.items.map((ev) => {
                  const st = evaluationStatus(ev.status);
                  return (
                    <TableRow key={ev.id}>
                      <TableCell className="font-medium">
                        <Link href={`/evaluations/${ev.id}`} className="hover:underline">
                          {ev.name}
                        </Link>
                      </TableCell>
                      <TableCell>{evaluationKindLabel(ev.kind)}</TableCell>
                      <TableCell>
                        {ev.agentName}
                        {ev.version != null ? ` v${ev.version}` : ""}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {ev.kind === "offline"
                          ? `${ev.datasetName ?? "—"}（${ev.caseCount} 条）`
                          : `抽样 ${Math.round((ev.sampleRate ?? 0) * 100)}%`}
                      </TableCell>
                      <TableCell>
                        <Badge variant={st.variant}>{st.label}</Badge>
                      </TableCell>
                      <TableCell>{ev.scoreMean != null ? ev.scoreMean.toFixed(2) : "—"}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <EvaluationEditDialog evaluation={ev} providers={providerOptions} />
                          {ev.kind === "online" ? (
                            <EvaluationOnlineToggle id={ev.id} name={ev.name} active={ev.status === "active"} />
                          ) : null}
                          <Button variant="outline" size="sm" asChild>
                            <Link href={`/evaluations/${ev.id}`}>报告</Link>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Pager of={evaluations} href="/evaluations" query={query} className="border-t" />
          </Card>
        )}
      </section>

      <section className="grid min-w-0 gap-4">
        <div className="flex items-center justify-between gap-4">
          <SectionTitle>用例集</SectionTitle>
          {datasets.items.length > 0 ? createDatasetTrigger : null}
        </div>
        {datasets.items.length === 0 ? (
          <Empty className="min-h-52">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Database />
              </EmptyMedia>
              <EmptyTitle>还没有用例集</EmptyTitle>
              <EmptyDescription>把典型问题与参考答案沉淀为用例集，随时对新版本回归评测。</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{createDatasetTrigger}</EmptyContent>
          </Empty>
        ) : (
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>说明</TableHead>
                  <TableHead>用例数</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {datasets.items.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="font-medium">
                      <Link href={`/datasets/${d.id}`} className="hover:underline">
                        {d.name}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-md text-muted-foreground">
                      {d.description ? <TruncatedText text={d.description} /> : "—"}
                    </TableCell>
                    <TableCell>{d.caseCount}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`/datasets/${d.id}`}>管理用例</Link>
                        </Button>
                        <DeleteConfirmDialog
                          name={d.name}
                          title={`删除用例集「${d.name}」？`}
                          description="用例集下的全部用例会一并删除；若已被评测引用会被拒绝。"
                          endpoint={`/api/datasets/${d.id}`}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pager of={datasets} href="/evaluations" query={query} param="datasets" className="border-t" />
          </Card>
        )}
      </section>
    </div>
  );
}
