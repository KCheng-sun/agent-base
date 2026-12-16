import { and, eq } from "drizzle-orm";
import {
  buildWebhookPayload,
  sendAlertWebhook,
  type AlertMetric,
  type WebhookKind,
} from "@agent-base/core";
import { computeRunMetrics, type Db } from "@agent-base/db";
import { agents, alert_events, alert_rules, runs } from "@agent-base/db/schema";

export { buildWebhookPayload, sendAlertWebhook };

export interface AlertScanDeps {
  db: Db;
  now?: Date;
  fetchImpl?: typeof fetch;
}

export async function scanAlerts(deps: AlertScanDeps): Promise<void> {
  const now = deps.now ?? new Date();
  const rules = await deps.db.select().from(alert_rules).where(eq(alert_rules.enabled, true));

  for (const rule of rules) {
    const windowMs = rule.window_minutes * 60_000;
    const curFrom = new Date(now.getTime() - windowMs);
    const cur = await computeRunMetrics(deps.db, {
      agentId: rule.agent_id ?? undefined,
      from: curFrom,
      to: now,
    });

    const metric = rule.metric as AlertMetric;
    let value: number | null = null;
    let samples: string[] | undefined;
    if (metric === "error_rate") {
      value = cur.terminalCount > 0 ? cur.errorRate : null;
    } else if (metric === "p95_latency") {
      value = cur.p95Ms;
    } else if (metric === "approval_waiting") {
      // 瞬时条数，不看时间窗；含子运行
      const scope = rule.agent_id ? and(eq(runs.status, "waiting_approval"), eq(runs.agent_id, rule.agent_id)) : eq(runs.status, "waiting_approval");
      const waiting = await deps.db
        .select({ pending: runs.pending_approval, agentName: agents.name })
        .from(runs)
        .innerJoin(agents, eq(agents.id, runs.agent_id))
        .where(scope)
        .orderBy(runs.started_at);
      value = waiting.length;
      samples = waiting.slice(0, 3).map((w) => {
        const call = (w.pending as { toolCalls?: Array<{ call: { name: string } }> } | null)?.toolCalls?.[0]?.call;
        return `${w.agentName}/${call?.name ?? "?"}`;
      });
    } else if (metric === "judge_score_drop") {
      if (cur.avgJudgeScore != null) {
        const prevFrom = new Date(curFrom.getTime() - windowMs);
        const prev = await computeRunMetrics(deps.db, {
          agentId: rule.agent_id ?? undefined,
          from: prevFrom,
          to: curFrom,
        });
        if (prev.avgJudgeScore != null) {
          value = prev.avgJudgeScore - cur.avgJudgeScore;
        }
      }
    }

    // 窗口无样本：不触发也不改状态
    if (value == null) continue;

    const breached = value > rule.threshold;
    if (breached) {
      // 已处于违规态：不重复通知
      if (rule.breach_since) continue;

      const sent = await sendAlertWebhook({
        kind: rule.webhook_kind as WebhookKind,
        url: rule.webhook_url,
        payload: {
          ruleName: rule.name,
          metric,
          value,
          threshold: rule.threshold,
          windowMinutes: rule.window_minutes,
          samples,
          at: now,
        },
        fetchImpl: deps.fetchImpl,
      });

      await deps.db.insert(alert_events).values({
        rule_id: rule.id,
        metric_value: value,
        threshold: rule.threshold,
        window_minutes: rule.window_minutes,
        notified: sent.ok,
        error: sent.ok ? null : sent.error,
        fired_at: now,
      });
      await deps.db
        .update(alert_rules)
        .set({ breach_since: now, updated_at: now })
        .where(eq(alert_rules.id, rule.id));
    } else if (rule.breach_since) {
      // 恢复正常：重新武装
      await deps.db
        .update(alert_rules)
        .set({ breach_since: null, updated_at: now })
        .where(eq(alert_rules.id, rule.id));
    }
  }
}
