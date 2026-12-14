import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { runModeLabel, runStatus, stepTypeLabel } from "@/lib/ui/labels";
import { getRun, type RunStepItem } from "@/lib/server/runs";
import { RunApprovalActions } from "./run-approval-actions";

export const metadata: Metadata = { title: "运行详情 · Agent Base" };

export const dynamic = "force-dynamic";

function json(value: unknown): string {
  return value === null || value === undefined ? "—" : JSON.stringify(value, null, 2);
}

/** 模型调用的思考内容（推理模型的 reasoning）；其余步骤或没有思考时为空串。 */
function reasoningOf(step: RunStepItem): string {
  if (step.type !== "model_call" || !step.output || typeof step.output !== "object") return "";
  const reasoning = (step.output as { reasoning?: unknown }).reasoning;
  return typeof reasoning === "string" ? reasoning : "";
}

export default async function RunDetailPage({ params }: { params: Promise<{ id: string }> }) {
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
  const detail = await getRun(id);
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
            <Link href="/runs" className="text-sm text-muted-foreground underline-offset-3 hover:underline">
              运行记录
            </Link>
          }
          description={run.finishedAt ? `结束于 ${new Date(run.finishedAt).toLocaleString("zh-CN")}` : `创建于 ${new Date(run.createdAt).toLocaleString("zh-CN")}`}
        />
        <div>
          <Badge variant={status.variant}>{status.label}</Badge>
        </div>
        {run.status === "failed" && run.failureReason ? (
          <Alert variant="destructive">
            <AlertTitle>运行失败</AlertTitle>
            <AlertDescription>{run.failureReason}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      {/* 待批准记录要等 worker 跑完才清，所以只在「待审批」状态下显示，批准后立即消失 */}
      {run.status === "waiting_approval" && run.pendingApproval ? (
        <Card role="region" aria-label="待批准操作" className="gap-3 border-warning px-4">
          <SectionTitle>待批准操作（敏感工具）</SectionTitle>
          <ol className="grid gap-2">
            {run.pendingApproval.toolCalls.map((t) => (
              <li key={t.call.id} className="grid gap-1">
                <p className="text-sm font-semibold">{t.call.name}</p>
                <pre className="overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(t.call.args, null, 2)}</pre>
              </li>
            ))}
          </ol>
          <RunApprovalActions runId={run.id} />
        </Card>
      ) : null}

      <section className="grid gap-4" aria-label="概览">
        <SectionTitle>概览</SectionTitle>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            ["输入", run.input],
            ["最终输出", run.finalOutput ?? "—"],
            ["Token", run.tokens ? String(run.tokens) : "—"],
            ["执行耗时", run.executionMs ? `${run.executionMs} ms` : "—"],
            ["创建时间", new Date(run.createdAt).toLocaleString("zh-CN")],
            ["结束时间", run.finishedAt ? new Date(run.finishedAt).toLocaleString("zh-CN") : "—"],
          ].map(([k, v]) => (
            <div key={k} className="grid gap-1 rounded-lg border p-4">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="text-sm break-all tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="grid gap-2" aria-label="步骤时间线">
        <SectionTitle>步骤时间线</SectionTitle>
        <ol className="grid gap-2">
          {steps.map((s) => (
            <li key={s.seq}>
              <details className="rounded-lg border p-4" data-step-type={s.type}>
                <summary className="cursor-pointer text-sm">
                  <span className="font-medium">
                    #{s.seq} {stepTypeLabel(s.type)}
                  </span>
                  {s.model ? <span className="text-muted-foreground"> · {s.model}</span> : null}
                  <span className="text-muted-foreground tabular-nums"> · {s.durationMs} ms</span>
                  {s.tokens ? <span className="text-muted-foreground tabular-nums"> · {s.tokens.totalTokens} Token</span> : null}
                  {s.error ? <span className="text-destructive"> · 错误：{s.error}</span> : null}
                </summary>
                <div className="mt-3 grid gap-3 text-sm">
                  {reasoningOf(s) ? (
                    <div className="grid gap-1" data-reasoning>
                      <span className="text-xs text-muted-foreground">思考过程</span>
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-xs">{reasoningOf(s)}</pre>
                    </div>
                  ) : null}
                  {s.type === "model_call" || s.type === "final" ? null : (
                    <div className="grid gap-1">
                      <span className="text-xs text-muted-foreground">输入</span>
                      <pre className="overflow-auto rounded bg-muted p-2 text-xs">{json(s.input)}</pre>
                    </div>
                  )}
                  <div className="grid gap-1">
                    <span className="text-xs text-muted-foreground">输出</span>
                    <pre className="overflow-auto rounded bg-muted p-2 text-xs">{json(s.output)}</pre>
                  </div>
                  {s.tokens ? (
                    <div className="grid gap-1">
                      <span className="text-xs text-muted-foreground">Token</span>
                      <pre className="overflow-auto rounded bg-muted p-2 text-xs">{json(s.tokens)}</pre>
                    </div>
                  ) : null}
                </div>
              </details>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
