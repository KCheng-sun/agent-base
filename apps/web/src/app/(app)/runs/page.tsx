import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { listAgents } from "@/lib/server/agents";
import { listRuns, type RunFilter } from "@/lib/server/runs";

export const metadata: Metadata = { title: "运行记录 · Agent Base" };

export const dynamic = "force-dynamic";

const STATUS_OPTIONS = ["", "queued", "running", "waiting_approval", "succeeded", "failed"];
const MODE_OPTIONS = ["", "api", "chat", "playground"];

function pct(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

function num(v: number | null): string {
  return v === null ? "—" : String(Math.round(v * 100) / 100);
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
    return typeof v === "string" && v !== "" ? v : undefined;
  };
  const filter: RunFilter = {
    agentId: one("agentId"),
    status: one("status"),
    mode: one("mode"),
    from: one("from") ? new Date(one("from")!) : undefined,
    to: one("to") ? new Date(new Date(one("to")!).getTime() + 24 * 3600 * 1000 - 1) : undefined,
  };
  const [agents, { runs, metrics }] = await Promise.all([listAgents(), listRuns(filter)]);

  return (
    <div className="grid gap-8">
      <PageHeader title="运行记录" description="全部智能体的运行与指标，可按智能体、状态、来源和时间筛选" />

      <form className="grid grid-cols-2 gap-3 rounded-lg border p-4 md:grid-cols-5" method="get">
        <label className="grid gap-1 text-sm">
          智能体
          <select name="agentId" defaultValue={filter.agentId ?? ""} className="h-9 rounded-lg border bg-transparent px-2">
            <option value="">全部</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          状态
          <select name="status" defaultValue={filter.status ?? ""} className="h-9 rounded-lg border bg-transparent px-2">
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s === "" ? "全部" : s}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          mode
          <select name="mode" defaultValue={filter.mode ?? ""} className="h-9 rounded-lg border bg-transparent px-2">
            {MODE_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {m === "" ? "全部" : m}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          起
          <input type="date" name="from" defaultValue={one("from") ?? ""} className="h-9 rounded-lg border bg-transparent px-2" />
        </label>
        <label className="grid gap-1 text-sm">
          止
          <input type="date" name="to" defaultValue={one("to") ?? ""} className="h-9 rounded-lg border bg-transparent px-2" />
        </label>
        <div className="col-span-2 flex items-end gap-2 md:col-span-5">
          <button type="submit" className="h-9 rounded-lg border px-4 text-sm">
            筛选
          </button>
        </div>
      </form>

      <section className="grid gap-2">
        <h2 className="text-lg font-medium">指标（只统计正式使用：mode 为 api 或 chat）</h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ["成功率", pct(metrics.successRate)],
            ["平均步数", num(metrics.avgSteps)],
            ["平均 token", num(metrics.avgTokens)],
            ["p95 延迟 (ms)", num(metrics.p95Ms)],
          ].map(([k, v]) => (
            <div key={k} className="grid gap-1 rounded-lg border p-4">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="text-xl font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="grid gap-2">
        <h2 className="text-lg font-medium">运行列表</h2>
        {runs.length === 0 ? <p className="text-sm text-muted-foreground">没有符合条件的运行。</p> : null}
        <div className="grid gap-2">
          {runs.map((r) => (
            <a key={r.id} href={`/runs/${r.id}`} className="grid gap-1 rounded-lg border p-4 hover:bg-accent">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-semibold">{r.agentName}</span>
                <span className="text-xs text-muted-foreground">{r.mode}</span>
                <span className={r.status === "failed" ? "text-sm text-red-600" : "text-sm"}>{r.status}</span>
                {r.failureReason ? <span className="text-xs text-muted-foreground">原因：{r.failureReason}</span> : null}
              </div>
              <div className="text-xs text-muted-foreground">
                步骤 {r.stepCount} · token {r.tokens ?? "—"} · 耗时 {r.executionMs ?? "—"}ms · {new Date(r.createdAt).toLocaleString("zh-CN")}
              </div>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
