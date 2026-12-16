import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { sendAlertWebhook, alertMetricSchema, webhookKindSchema, validateAlertThreshold } from "@agent-base/core";
import { alert_events, alert_rules, agents } from "@agent-base/db/schema";
import { paginate, totalField, type Page, type PagingInput } from "@agent-base/db";
import { db } from "./db";
import { assertOutboundUrlOrThrow } from "./outbound";

export const alertRuleCreateSchema = z.object({
  name: z.string().trim().min(1, "请填写规则名称").max(100),
  agentId: z.string().uuid().nullable(),
  windowMinutes: z.number().int().min(5).max(7 * 24 * 60),
  metric: alertMetricSchema,
  threshold: z.number(),
  webhookKind: webhookKindSchema,
  webhookUrl: z.string().url(),
  enabled: z.boolean().default(true),
});

export const alertRuleUpdateSchema = alertRuleCreateSchema.partial();

export interface AlertRuleView {
  id: string;
  name: string;
  agentId: string | null;
  agentName: string | null;
  windowMinutes: number;
  metric: string;
  threshold: number;
  webhookKind: string;
  webhookUrl: string;
  enabled: boolean;
  breachSince: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AlertEventView {
  id: string;
  ruleId: string;
  ruleName: string;
  metric: string;
  metricValue: number;
  threshold: number;
  windowMinutes: number;
  notified: boolean;
  error: string | null;
  firedAt: Date;
}

type RuleRow = typeof alert_rules.$inferSelect;

function toView(row: RuleRow, agentName: string | null): AlertRuleView {
  return {
    id: row.id,
    name: row.name,
    agentId: row.agent_id,
    agentName,
    windowMinutes: row.window_minutes,
    metric: row.metric,
    threshold: row.threshold,
    webhookKind: row.webhook_kind,
    webhookUrl: row.webhook_url,
    enabled: row.enabled,
    breachSince: row.breach_since,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 指标阈值区间校验；合法返回 null */
export function thresholdError(metric: string, threshold: number): string | null {
  const parsed = alertMetricSchema.safeParse(metric);
  if (!parsed.success) return "未知指标";
  return validateAlertThreshold(parsed.data, threshold);
}

export function listAlertRules(paging: PagingInput = {}): Promise<Page<AlertRuleView>> {
  return paginate(
    paging,
    (limit, offset) =>
      db
        .select({ rule: alert_rules, agentName: agents.name, _total: totalField() })
        .from(alert_rules)
        .leftJoin(agents, eq(agents.id, alert_rules.agent_id))
        .orderBy(desc(alert_rules.created_at))
        .limit(limit)
        .offset(offset),
    (r) => toView(r.rule, r.agentName),
  );
}

async function insertRule(input: z.infer<typeof alertRuleCreateSchema>): Promise<RuleRow | null> {
  const [row] = await db
    .insert(alert_rules)
    .values({
      name: input.name,
      agent_id: input.agentId,
      window_minutes: input.windowMinutes,
      metric: input.metric,
      threshold: input.threshold,
      webhook_kind: input.webhookKind,
      webhook_url: input.webhookUrl,
      enabled: input.enabled,
      updated_at: new Date(),
    })
    .returning();
  return row ?? null;
}

export class AlertThresholdError extends Error {}

export async function createAlertRule(input: z.input<typeof alertRuleCreateSchema>): Promise<AlertRuleView> {
  const parsed = alertRuleCreateSchema.parse(input);
  const err = thresholdError(parsed.metric, parsed.threshold);
  if (err) throw new AlertThresholdError(err);
  await assertOutboundUrlOrThrow(parsed.webhookUrl);
  const row = await insertRule(parsed);
  if (!row) throw new Error("创建告警规则失败");
  return toView(row, null);
}

export async function updateAlertRule(
  id: string,
  input: z.input<typeof alertRuleUpdateSchema>,
): Promise<AlertRuleView | null> {
  const parsed = alertRuleUpdateSchema.parse(input);
  const [existing] = await db.select().from(alert_rules).where(eq(alert_rules.id, id));
  if (!existing) return null;
  const metric = parsed.metric ?? existing.metric;
  const threshold = parsed.threshold ?? existing.threshold;
  const err = thresholdError(metric, threshold);
  if (err) throw new AlertThresholdError(err);
  if (parsed.webhookUrl !== undefined) await assertOutboundUrlOrThrow(parsed.webhookUrl);
  const mapped = {
    name: parsed.name,
    agent_id: parsed.agentId,
    window_minutes: parsed.windowMinutes,
    metric: parsed.metric,
    threshold: parsed.threshold,
    webhook_kind: parsed.webhookKind,
    webhook_url: parsed.webhookUrl,
    enabled: parsed.enabled,
    updated_at: new Date(),
  };
  const [row] = await db.update(alert_rules).set(mapped).where(eq(alert_rules.id, id)).returning();
  return row ? toView(row, null) : null;
}

export async function deleteAlertRule(id: string): Promise<boolean> {
  const deleted = await db.delete(alert_rules).where(eq(alert_rules.id, id)).returning({ id: alert_rules.id });
  return deleted.length > 0;
}

export function listAlertEvents(paging: PagingInput = {}): Promise<Page<AlertEventView>> {
  return paginate(
    paging,
    (limit, offset) =>
      db
        .select({ event: alert_events, ruleName: alert_rules.name, metric: alert_rules.metric, _total: totalField() })
        .from(alert_events)
        .innerJoin(alert_rules, eq(alert_rules.id, alert_events.rule_id))
        .orderBy(desc(alert_events.fired_at))
        .limit(limit)
        .offset(offset),
    (r) => ({
      id: r.event.id,
      ruleId: r.event.rule_id,
      ruleName: r.ruleName,
      metric: r.metric,
      metricValue: r.event.metric_value,
      threshold: r.event.threshold,
      windowMinutes: r.event.window_minutes,
      notified: r.event.notified,
      error: r.event.error,
      firedAt: r.event.fired_at,
    }),
  );
}

/** 发送测试通知；失败返回服务端原因 */
export async function sendTestAlert(id: string): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const [rule] = await db.select().from(alert_rules).where(and(eq(alert_rules.id, id)));
  if (!rule) return { ok: false, error: "告警规则不存在", status: 404 };
  const sent = await sendAlertWebhook({
    kind: rule.webhook_kind as "slack" | "wecom" | "dingtalk",
    url: rule.webhook_url,
    payload: {
      ruleName: rule.name,
      metric: rule.metric as "error_rate" | "p95_latency" | "judge_score_drop",
      value: 0,
      threshold: rule.threshold,
      windowMinutes: rule.window_minutes,
      at: new Date(),
      test: true,
    },
  });
  if (!sent.ok) return { ok: false, error: sent.error, status: 502 };
  return { ok: true };
}
