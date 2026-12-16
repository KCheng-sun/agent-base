import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { getEvaluationReport } from "@/lib/server/evaluations";
import { pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { TruncatedText } from "@/components/truncated-text";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { evaluationKindLabel, evaluationStatus } from "@/lib/ui/labels";
import { EvaluationOnlineToggle } from "../evaluation-online-toggle";

export const metadata: Metadata = { title: "评测报告 · Agent Base" };
export const dynamic = "force-dynamic";

export default async function EvaluationReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="评测报告" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const { id } = await params;
  const sp = await searchParams;
  const report = await getEvaluationReport(id, pagePaging(sp));
  if (!report) {
    return (
      <div className="grid gap-6">
        <PageHeader title="评测报告" />
        <p className="text-muted-foreground">评测不存在。</p>
      </div>
    );
  }

  const { evaluation: ev, scoreSummary, baseline, cases, recentScores } = report;
  const st = evaluationStatus(ev.status);
  const totalDist = Object.values(scoreSummary.distribution).reduce((a, b) => a + b, 0);

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title={ev.name}
        description={`${evaluationKindLabel(ev.kind)} · ${ev.agentName}${ev.version != null ? ` v${ev.version}` : ""}`}
        actions={
          <div className="flex items-center gap-3">
            {ev.kind === "online" ? (
              <EvaluationOnlineToggle id={ev.id} name={ev.name} active={ev.status === "active"} />
            ) : null}
            <Link href="/evaluations" className="text-sm text-muted-foreground underline-offset-3 hover:underline">
              返回评测
            </Link>
          </div>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">状态</CardTitle>
          </CardHeader>
          <CardContent>
            <Badge variant={st.variant}>{st.label}</Badge>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">平均分（1–5）</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold">
            {scoreSummary.mean != null ? scoreSummary.mean.toFixed(2) : "—"}
            <span className="ml-2 text-xs font-normal text-muted-foreground">已评 {scoreSummary.scored} 条</span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">分数分布</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5 text-xs">
            {([5, 4, 3, 2, 1] as const).map((s) => {
              const n = scoreSummary.distribution[s];
              const pct = totalDist > 0 ? Math.round((n / totalDist) * 100) : 0;
              return (
                <div key={s} className="flex items-center gap-2">
                  <span className="w-8 text-muted-foreground">{s} 分</span>
                  <div className="h-2 flex-1 overflow-hidden rounded bg-muted">
                    <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-8 text-right tabular-nums">{n}</span>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      {ev.kind === "offline" ? (
        <section className="grid min-w-0 gap-3">
          <SectionTitle>
            逐用例结果{baseline ? `（对比 ${baseline.name} · v${baseline.version}）` : ""}
          </SectionTitle>
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>输入</TableHead>
                  <TableHead>输出</TableHead>
                  {baseline ? <TableHead>基线（v{baseline.version}）</TableHead> : null}
                  <TableHead>分数</TableHead>
                  {baseline ? <TableHead>变化</TableHead> : null}
                  <TableHead>评审理由</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cases.items.map((c) => (
                  <TableRow key={c.caseId}>
                    <TableCell className="max-w-xs font-medium">
                      <TruncatedText text={c.input} />
                    </TableCell>
                    <TableCell className="max-w-sm text-muted-foreground">
                      {c.output ? <TruncatedText text={c.output} /> : "—"}
                    </TableCell>
                    {baseline ? <TableCell>{c.baselineScore ?? "—"}</TableCell> : null}
                    <TableCell className="font-medium">{c.score ?? "—"}</TableCell>
                    {baseline ? (
                      <TableCell>
                        {c.delta == null ? (
                          "—"
                        ) : c.delta > 0 ? (
                          <Badge variant="success">+{c.delta}</Badge>
                        ) : c.delta < 0 ? (
                          <Badge variant="destructive">{c.delta}</Badge>
                        ) : (
                          <Badge variant="secondary">0</Badge>
                        )}
                      </TableCell>
                    ) : null}
                    <TableCell className="max-w-md text-muted-foreground">
                      {c.reason ? <TruncatedText text={c.reason} /> : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pager of={cases} href={`/evaluations/${id}`} query={sp} className="border-t" />
          </Card>
        </section>
      ) : (
        <section className="grid min-w-0 gap-3">
          <SectionTitle>最近抽样打分</SectionTitle>
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>运行</TableHead>
                  <TableHead>输入</TableHead>
                  <TableHead>分数</TableHead>
                  <TableHead>理由</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recentScores.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-muted-foreground">
                      暂无抽样打分记录
                    </TableCell>
                  </TableRow>
                ) : (
                  recentScores.items.map((s) => (
                    <TableRow key={s.runId}>
                      <TableCell>
                        <Link href={`/runs/${s.runId}`} className="font-mono text-xs underline-offset-3 hover:underline">
                          {s.runId.slice(0, 8)}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-xs">
                        <TruncatedText text={s.input} />
                      </TableCell>
                      <TableCell className="font-medium">{s.score ?? "—"}</TableCell>
                      <TableCell className="max-w-md text-muted-foreground">
                        {s.reason ? <TruncatedText text={s.reason} /> : "—"}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            <Pager of={recentScores} href={`/evaluations/${id}`} query={sp} className="border-t" />
          </Card>
        </section>
      )}
    </div>
  );
}
