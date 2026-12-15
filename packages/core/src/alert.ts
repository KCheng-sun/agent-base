import { z } from "zod";

export const alertMetricSchema = z.enum(["error_rate", "p95_latency", "judge_score_drop"]);
export type AlertMetric = z.infer<typeof alertMetricSchema>;

export const webhookKindSchema = z.enum(["slack", "wecom", "dingtalk"]);
export type WebhookKind = z.infer<typeof webhookKindSchema>;

const METRIC_LABEL: Record<AlertMetric, string> = {
  error_rate: "错误率",
  p95_latency: "p95 延迟",
  judge_score_drop: "评审均分下降",
};

export interface AlertPayloadInfo {
  ruleName: string;
  metric: AlertMetric;
  value: number;
  threshold: number;
  windowMinutes: number;
  at: Date;
  test?: boolean;
}

function formatMetricValue(metric: AlertMetric, v: number): string {
  if (metric === "p95_latency") return `${Math.round(v)} ms`;
  return Number(v.toFixed(4)).toString();
}

export function buildWebhookPayload(kind: WebhookKind, info: AlertPayloadInfo): Record<string, unknown> {
  const prefix = info.test ? "[测试通知] " : "[告警] ";
  const text = `${prefix}${info.ruleName}｜指标：${METRIC_LABEL[info.metric]}｜当前值：${formatMetricValue(info.metric, info.value)}｜阈值：${formatMetricValue(info.metric, info.threshold)}｜窗口：${info.windowMinutes} 分钟｜时间：${info.at.toISOString()}`;
  if (kind === "slack") return { text };
  return { msgtype: "text", text: { content: text } };
}

export async function sendAlertWebhook(opts: {
  kind: WebhookKind;
  url: string;
  payload: AlertPayloadInfo;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchFn(opts.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildWebhookPayload(opts.kind, opts.payload)),
      signal: ac.signal,
    });
    if (res.ok) return { ok: true };
    const text = await res.text().catch(() => "");
    return { ok: false, error: `HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** 校验指标对应的阈值合法区间 */
export function validateAlertThreshold(metric: AlertMetric, threshold: number): string | null {
  if (!Number.isFinite(threshold)) return "阈值必须是有效数字";
  if (metric === "error_rate") {
    return threshold > 0 && threshold <= 1 ? null : "错误率阈值必须在 (0, 1] 之间";
  }
  if (metric === "p95_latency") {
    return threshold > 0 ? null : "p95 延迟阈值必须大于 0（毫秒）";
  }
  return threshold > 0 && threshold <= 4 ? null : "评审均分下降阈值必须在 (0, 4] 之间";
}
