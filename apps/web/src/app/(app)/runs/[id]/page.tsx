import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { getRun } from "@/lib/server/runs";
import { RunApprovalActions } from "./run-approval-actions";

export const metadata: Metadata = { title: "运行详情 · Agent Base" };

export const dynamic = "force-dynamic";

function json(value: unknown): string {
  return value === null || value === undefined ? "—" : JSON.stringify(value, null, 2);
}

export default async function RunDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <h1 className="text-2xl font-semibold">运行详情</h1>
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const { id } = await params;
  const detail = await getRun(id);
  if (!detail) {
    return (
      <div className="grid gap-6">
        <h1 className="text-2xl font-semibold">运行详情</h1>
        <p className="text-muted-foreground">运行不存在。</p>
      </div>
    );
  }
  const { run, steps } = detail;
  return (
    <div className="grid gap-8">
      <div className="grid gap-2">
        <a href="/runs" className="text-sm text-muted-foreground underline">
          ← 运行记录
        </a>
        <h1 className="text-2xl font-semibold">
          {run.agentName} · {run.mode}
        </h1>
        <p className={run.status === "failed" ? "text-red-600" : ""}>
          {run.status}
          {run.failureReason ? `（原因：${run.failureReason}）` : ""}
        </p>
      </div>

      {run.pendingApproval ? (
        <section aria-label="待批准操作" className="grid gap-3 rounded-lg border border-amber-500 p-4">
          <h2 className="text-lg font-medium">待批准操作（sensitive 工具）</h2>
          <ol className="grid gap-2">
            {run.pendingApproval.toolCalls.map((t) => (
              <li key={t.call.id} className="grid gap-1">
                <p className="text-sm font-semibold">{t.call.name}</p>
                <pre className="overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(t.call.args, null, 2)}</pre>
              </li>
            ))}
          </ol>
          <RunApprovalActions runId={run.id} />
        </section>
      ) : null}

      <section className="grid gap-2">
        <h2 className="text-lg font-medium">概览</h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ["输入", run.input],
            ["最终输出", run.finalOutput ?? "—"],
            ["token", String(run.tokens ?? "—")],
            ["执行耗时", `${run.executionMs ?? "—"}ms`],
            ["创建时间", new Date(run.createdAt).toLocaleString("zh-CN")],
            ["结束时间", run.finishedAt ? new Date(run.finishedAt).toLocaleString("zh-CN") : "—"],
          ].map(([k, v]) => (
            <div key={k} className="grid gap-1 rounded-lg border p-4">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="break-all text-sm">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="grid gap-2">
        <h2 className="text-lg font-medium">步骤时间线</h2>
        <ol className="grid gap-2">
          {steps.map((s) => (
            <li key={s.seq}>
              <details className="rounded-lg border p-4" data-step-type={s.type}>
                <summary className="cursor-pointer text-sm">
                  #{s.seq} {s.type}
                  {s.model ? ` · ${s.model}` : ""} · {s.durationMs}ms
                  {s.tokens ? ` · ${s.tokens.totalTokens} tokens` : ""}
                  {s.error ? ` · 错误：${s.error}` : ""}
                </summary>
                <div className="mt-3 grid gap-3 text-sm">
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
                      <span className="text-xs text-muted-foreground">token</span>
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
