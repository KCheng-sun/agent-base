import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { runModeLabel, runStatus } from "@/lib/ui/labels";
import { listDatasets } from "@/lib/server/datasets";
import { ALL } from "@/lib/server/paging";
import { getRun } from "@/lib/server/runs";
import { buildProcessTree } from "@agent-base/core";
import { Streamdown } from "streamdown";
import { ProcessGraph } from "@/components/process-graph";
import { RunApprovalActions } from "./run-approval-actions";
import { RunToCaseDialog } from "./run-to-case-dialog";

export const metadata: Metadata = { title: "运行详情 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function RunDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="运行详情" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const { id } = await params;
  const [detail, datasets] = await Promise.all([getRun(id), listDatasets(ALL)]);
  if (!detail) {
    return (
      <div className="grid gap-6">
        <PageHeader title="运行详情" />
        <p className="text-muted-foreground">运行不存在。</p>
      </div>
    );
  }
  const { run, steps } = detail;
  const status = runStatus(run.status);
  return (
    <div className="grid gap-8">
      <div className="grid gap-4">
        <PageHeader
          title={`${run.agentName} · ${runModeLabel(run.mode)}`}
          actions={
            <div className="flex items-center gap-3">
              <RunToCaseDialog
                runId={run.id}
                runInput={run.input}
                datasets={datasets.items.map((d) => ({
                  id: d.id,
                  name: d.name,
                }))}
              />
              <Link
                href="/runs"
                className="text-sm text-muted-foreground underline-offset-3 hover:underline"
              >
                运行记录
              </Link>
            </div>
          }
          description={
            run.finishedAt
              ? `结束于 ${new Date(run.finishedAt).toLocaleString("zh-CN")}`
              : `创建于 ${new Date(run.createdAt).toLocaleString("zh-CN")}`
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={status.variant}>{status.label}</Badge>
          {run.parentRunId ? (
            <Badge variant="secondary">
              <Link
                href={`/runs/${run.parentRunId}`}
                className="hover:underline"
              >
                子运行（父运行 {run.parentRunId.slice(0, 8)}）
              </Link>
            </Badge>
          ) : null}
          {run.forkedFromRunId ? (
            <Badge variant="secondary">
              <Link
                href={`/runs/${run.forkedFromRunId}`}
                className="hover:underline"
              >
                派生自 {run.forkedFromRunId.slice(0, 8)}
                {run.forkedAtSeq ? ` #${run.forkedAtSeq}` : ""}
              </Link>
            </Badge>
          ) : null}
          {run.evaluationScore ? (
            <Badge variant="info">
              <Link
                href={`/evaluations/${run.evaluationScore.evaluationId}`}
                className="hover:underline"
              >
                评审：{run.evaluationScore.score ?? "—"} 分
              </Link>
            </Badge>
          ) : null}
        </div>
        {run.childRuns.items.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>子运行：</span>
            {run.childRuns.items.map((c) => (
              <Link
                key={c.id}
                href={`/runs/${c.id}`}
                className="underline underline-offset-3 hover:text-foreground"
              >
                {c.agentName}（{runStatus(c.status).label}）
              </Link>
            ))}
            {run.childRuns.total > run.childRuns.items.length ? (
              <Link
                href={`/runs?parent=${run.id}`}
                className="underline underline-offset-3 hover:text-foreground"
              >
                查看全部 {run.childRuns.total} 条子运行
              </Link>
            ) : null}
          </div>
        ) : null}
        {run.forkedRuns.items.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>由此派生的重跑：</span>
            {run.forkedRuns.items.map((f) => (
              <Link
                key={f.id}
                href={`/runs/${f.id}`}
                className="underline underline-offset-3 hover:text-foreground"
              >
                {f.id.slice(0, 8)}（{runStatus(f.status).label}）
              </Link>
            ))}
            {run.forkedRuns.total > run.forkedRuns.items.length ? (
              <Link
                href={`/runs?forked=${run.id}`}
                className="underline underline-offset-3 hover:text-foreground"
              >
                查看全部 {run.forkedRuns.total} 条派生运行
              </Link>
            ) : null}
          </div>
        ) : null}
        {run.evaluationScore?.reason ? (
          <p className="text-sm text-muted-foreground">
            评审理由：{run.evaluationScore.reason}
          </p>
        ) : null}
        {run.status === "failed" && run.failureReason ? (
          <Alert variant="destructive">
            <AlertTitle>运行失败</AlertTitle>
            <AlertDescription>{run.failureReason}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      {/* 待批准记录要等 worker 跑完才清，所以只在「待审批」状态下显示，批准后立即消失 */}
      {run.status === "waiting_approval" && run.pendingApproval ? (
        <Card
          role="region"
          aria-label="待批准操作"
          className="gap-3 border-warning px-4"
        >
          <SectionTitle>待批准操作（敏感工具）</SectionTitle>
          <ol className="grid gap-2">
            {run.pendingApproval.toolCalls.map((t) => (
              <li key={t.call.id} className="grid gap-1">
                <p className="text-sm font-semibold">{t.call.name}</p>
                <pre className="overflow-auto rounded bg-muted p-2 text-xs">
                  {JSON.stringify(t.call.args, null, 2)}
                </pre>
              </li>
            ))}
          </ol>
          <RunApprovalActions runId={run.id} />
        </Card>
      ) : null}

      <section className="grid gap-4" aria-label="概览">
        <SectionTitle>概览</SectionTitle>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {/* 输入 / 最终输出是正文：各占一整行，按 Markdown 渲染 */}
          {[
            ["输入", run.input],
            ["最终输出", run.finalOutput],
          ].map(([k, v]) => (
            <div
              key={k}
              className="grid gap-1 rounded-lg border p-4 col-span-2 md:col-span-4"
            >
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="text-sm break-words">
                {v === null || v === "" ? (
                  "—"
                ) : (
                  <Streamdown mode="static">{v}</Streamdown>
                )}
              </dd>
            </div>
          ))}
          {[
            ["Token", run.tokens ? String(run.tokens) : "—"],
            ["执行耗时", run.executionMs ? `${run.executionMs} ms` : "—"],
            ["创建时间", new Date(run.createdAt).toLocaleString("zh-CN")],
            [
              "结束时间",
              run.finishedAt
                ? new Date(run.finishedAt).toLocaleString("zh-CN")
                : "—",
            ],
          ].map(([k, v]) => (
            <div key={k} className="grid gap-1 rounded-lg border p-4">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="text-sm break-all tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="grid gap-2" aria-label="运行流程图">
        <SectionTitle>运行流程图 · 点击节点查看详情，可从此处重跑</SectionTitle>
        <ProcessGraph
          runId={run.id}
          runStatus={run.status}
          failureReason={run.failureReason}
          nodes={buildProcessTree(steps, {
            runStatus: run.status,
            failureReason: run.failureReason,
          })}
        />
      </section>
    </div>
  );
}
