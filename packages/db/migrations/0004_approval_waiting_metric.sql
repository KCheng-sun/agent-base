-- 迭代 4：告警规则新增指标 approval_waiting（待审批运行数）。check 约束只能重建。
ALTER TABLE "alert_rules" DROP CONSTRAINT "alert_rules_metric_check";--> statement-breakpoint
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_metric_check" CHECK ("metric" in ('error_rate','p95_latency','judge_score_drop','approval_waiting'));
