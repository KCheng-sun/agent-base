import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { runModeLabel, runStatus } from "@/lib/ui/labels";
import { History } from "lucide-react";
import { listAgents } from "@/lib/server/agents";
import { listRuns, type RunFilter } from "@/lib/server/runs";
import { ALL as ALL_ROWS, pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { DateField } from "./date-field";

export const metadata: Metadata = { title: "运行记录 · Agent Base" };

export const dynamic = "force-dynamic";

const STATUS_OPTIONS = ["queued", "running", "waiting_approval", "succeeded", "failed"];
const MODE_OPTIONS = ["api", "chat", "playground", "evaluation"];
// 下拉里的「全部」：表单是原生 GET 提交，用固定值代替空串（Select 不接受空串选项）
const ALL = "all";

function pct(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

function num(v: number | null): string {
  return v === null ? "—" : String(Math.round(v * 100) / 100);
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

export default async function RunsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="运行记录" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const sp = await searchParams;
  const one = (k: string): string | undefined => {
    const v = sp[k];
    return typeof v === "string" && v !== "" && v !== ALL ? v : undefined;
  };
  const filter: RunFilter = {
    agentId: one("agentId"),
    status: one("status"),
    mode: one("mode"),
    from: one("from") ? new Date(one("from")!) : undefined,
    to: one("to") ? new Date(new Date(one("to")!).getTime() + 24 * 3600 * 1000 - 1) : undefined,
    // 运行详情页「查看全部子运行 / 派生运行」带 ?parent= / ?forked= 过来
    parentRunId: one("parent"),
    forkedFromRunId: one("forked"),
  };
  const [agents, runPage] = await Promise.all([listAgents(ALL_ROWS), listRuns(filter, pagePaging(sp))]);
  const { items: runs, metrics } = runPage;
  const linkedRun = filter.parentRunId ?? filter.forkedFromRunId;
  const metricsView: Array<[string, string]> = [
    ["成功率", pct(metrics.successRate)],
    ["平均步数", num(metrics.avgSteps)],
    ["平均 token", num(metrics.avgTokens)],
    ["p95 延迟 (ms)", num(metrics.p95Ms)],
  ];

  return (
    <div className="grid gap-6">
      <PageHeader title="运行记录" description="全部智能体的运行与指标，可按智能体、状态、来源和时间筛选" />

      <Card className="py-4">
        <CardContent>
          <form method="get" className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_auto]">
            <Field label="智能体" htmlFor="filter-agent">
              <Select name="agentId" defaultValue={filter.agentId ?? ALL}>
                <SelectTrigger id="filter-agent" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>全部</SelectItem>
                  {agents.items.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="状态" htmlFor="filter-status">
              <Select name="status" defaultValue={filter.status ?? ALL}>
                <SelectTrigger id="filter-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>全部</SelectItem>
                  {STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {runStatus(s).label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="来源" htmlFor="filter-mode">
              <Select name="mode" defaultValue={filter.mode ?? ALL}>
                <SelectTrigger id="filter-mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>全部</SelectItem>
                  {MODE_OPTIONS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {runModeLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="开始日期" htmlFor="filter-from">
              <DateField id="filter-from" name="from" defaultValue={one("from")} />
            </Field>
            <Field label="结束日期" htmlFor="filter-to">
              <DateField id="filter-to" name="to" defaultValue={one("to")} />
            </Field>
            <Button type="submit" variant="secondary" className="col-span-2 lg:col-span-1">
              筛选
            </Button>
          </form>
        </CardContent>
      </Card>

      <section className="grid gap-3">
        <SectionTitle>指标</SectionTitle>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {metricsView.map(([k, v]) => (
            <Card key={k} className="gap-1 py-4">
              <CardHeader className="pb-0">
                <CardDescription>{k}</CardDescription>
              </CardHeader>
              <CardContent className="text-2xl font-semibold tabular-nums">{v}</CardContent>
            </Card>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">只统计正式使用（API 调用与聊天页）。</p>
      </section>

      <section className="grid gap-3">
        <SectionTitle>运行列表</SectionTitle>
        {linkedRun ? (
          <p className="text-sm text-muted-foreground">
            只显示{" "}
            <Link href={`/runs/${linkedRun}`} className="font-mono hover:underline">
              运行 {linkedRun.slice(0, 8)}
            </Link>{" "}
            的{filter.parentRunId ? "子运行" : "派生运行"} · <Link href="/runs" className="underline">清除筛选</Link>
          </p>
        ) : null}
        {runs.length === 0 ? (
          <Empty className="min-h-64">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <History />
              </EmptyMedia>
              <EmptyTitle>没有符合条件的运行</EmptyTitle>
              <EmptyDescription>调整筛选条件，或查看全部运行记录。</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button asChild variant="outline">
                <Link href="/runs">清除筛选</Link>
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>智能体</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>来源</TableHead>
                  <TableHead className="text-right">步骤</TableHead>
                  <TableHead className="text-right">Token</TableHead>
                  <TableHead className="text-right">耗时</TableHead>
                  <TableHead>时间</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((r) => {
                  const status = runStatus(r.status);
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          <Link href={`/runs/${r.id}`} className="hover:underline">
                            {r.agentName}
                          </Link>
                          {r.parentRunId ? <Badge variant="secondary">子运行</Badge> : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={status.variant}>{status.label}</Badge>
                        {r.failureReason ? <span className="ml-2 text-xs text-muted-foreground">{r.failureReason}</span> : null}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{runModeLabel(r.mode)}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.stepCount}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.tokens ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.executionMs ? `${r.executionMs} ms` : "—"}</TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">{new Date(r.createdAt).toLocaleString("zh-CN")}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Pager of={runPage} href="/runs" query={sp} className="border-t" />
          </Card>
        )}
      </section>
    </div>
  );
}
