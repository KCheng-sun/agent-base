import { describe, expect, it } from "vitest";
import { alertMetricSchema, buildWebhookPayload, validateAlertThreshold } from "../src/alert.ts";

const at = new Date("2026-12-16T10:00:00.000Z");

describe("告警：待审批运行数指标", () => {
  it("指标枚举包含 approval_waiting", () => {
    expect(alertMetricSchema.options).toContain("approval_waiting");
  });

  it("阈值必须是不小于 0 的整数", () => {
    expect(validateAlertThreshold("approval_waiting", 0)).toBeNull();
    expect(validateAlertThreshold("approval_waiting", 3)).toBeNull();
    expect(validateAlertThreshold("approval_waiting", -1)).not.toBeNull();
    expect(validateAlertThreshold("approval_waiting", 0.5)).not.toBeNull();
  });

  it("通知文案：条数、阈值、最近待审批项，不含时间窗", () => {
    const text = (buildWebhookPayload("slack", { ruleName: "待审批提醒", metric: "approval_waiting", value: 2, threshold: 0, windowMinutes: 60, at, samples: ["退款助手/refund_api", "对账助手/transfer_api"] }) as { text: string }).text;
    expect(text).toContain("[告警] 待审批提醒");
    expect(text).toContain("待审批运行数");
    expect(text).toContain("当前值：2");
    expect(text).toContain("阈值：0");
    expect(text).toContain("最近：退款助手/refund_api、对账助手/transfer_api");
    expect(text).not.toContain("窗口");
    expect(text).toContain(at.toISOString());
  });

  it("通知文案：没有样本时不出现「最近」", () => {
    const text = (buildWebhookPayload("wecom", { ruleName: "r", metric: "approval_waiting", value: 1, threshold: 0, windowMinutes: 60, at }) as { text: { content: string } }).text.content;
    expect(text).not.toContain("最近：");
  });
});
