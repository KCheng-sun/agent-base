CREATE TABLE "datasets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "dataset_cases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dataset_id" uuid NOT NULL REFERENCES "datasets"("id") ON DELETE cascade,
  "input" text NOT NULL,
  "expected" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "dataset_cases_dataset_idx" ON "dataset_cases" USING btree ("dataset_id");--> statement-breakpoint
CREATE TABLE "evaluations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "kind" text NOT NULL,
  "agent_id" uuid NOT NULL REFERENCES "agents"("id"),
  "agent_version_id" uuid REFERENCES "agent_versions"("id"),
  "dataset_id" uuid REFERENCES "datasets"("id"),
  "judge_model_json" jsonb NOT NULL,
  "rubric" text DEFAULT '' NOT NULL,
  "sample_rate" real,
  "status" text NOT NULL,
  "last_scanned_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone,
  CONSTRAINT "evaluations_kind_check" CHECK ("kind" in ('offline','online')),
  CONSTRAINT "evaluations_status_check" CHECK ("status" in ('running','completed','active','paused'))
);--> statement-breakpoint
CREATE UNIQUE INDEX "evaluations_online_active_unique" ON "evaluations" USING btree ("agent_id") WHERE ("kind" = 'online' AND "status" = 'active');--> statement-breakpoint
CREATE INDEX "evaluations_agent_idx" ON "evaluations" USING btree ("agent_id");--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "parent_run_id" uuid REFERENCES "runs"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "parent_tool_call_id" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "forked_from_run_id" uuid REFERENCES "runs"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "forked_at_seq" integer;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "evaluation_id" uuid REFERENCES "evaluations"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "dataset_case_id" uuid REFERENCES "dataset_cases"("id") ON DELETE set null;--> statement-breakpoint
CREATE INDEX "runs_created_at_idx" ON "runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "runs_parent_run_id_idx" ON "runs" USING btree ("parent_run_id");--> statement-breakpoint
CREATE INDEX "runs_evaluation_id_idx" ON "runs" USING btree ("evaluation_id");--> statement-breakpoint
CREATE TABLE "evaluation_scores" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "evaluation_id" uuid NOT NULL REFERENCES "evaluations"("id") ON DELETE cascade,
  "run_id" uuid NOT NULL REFERENCES "runs"("id") ON DELETE cascade,
  "dataset_case_id" uuid REFERENCES "dataset_cases"("id") ON DELETE set null,
  "score" smallint,
  "reason" text DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "evaluation_scores_score_check" CHECK ("score" is null or ("score" >= 1 and "score" <= 5))
);--> statement-breakpoint
CREATE UNIQUE INDEX "evaluation_scores_eval_run_unique" ON "evaluation_scores" USING btree ("evaluation_id","run_id");--> statement-breakpoint
CREATE INDEX "evaluation_scores_run_idx" ON "evaluation_scores" USING btree ("run_id");--> statement-breakpoint
CREATE TABLE "alert_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "agent_id" uuid REFERENCES "agents"("id") ON DELETE set null,
  "window_minutes" integer DEFAULT 60 NOT NULL,
  "metric" text NOT NULL,
  "threshold" real NOT NULL,
  "webhook_kind" text NOT NULL,
  "webhook_url" text NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "breach_since" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "alert_rules_metric_check" CHECK ("metric" in ('error_rate','p95_latency','judge_score_drop')),
  CONSTRAINT "alert_rules_webhook_kind_check" CHECK ("webhook_kind" in ('slack','wecom','dingtalk'))
);--> statement-breakpoint
CREATE TABLE "alert_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "rule_id" uuid NOT NULL REFERENCES "alert_rules"("id") ON DELETE cascade,
  "metric_value" real NOT NULL,
  "threshold" real NOT NULL,
  "window_minutes" integer NOT NULL,
  "notified" boolean NOT NULL,
  "error" text,
  "fired_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "alert_events_rule_fired_idx" ON "alert_events" USING btree ("rule_id","fired_at");--> statement-breakpoint
CREATE TABLE "agent_subagents" (
  "agent_id" uuid NOT NULL REFERENCES "agents"("id") ON DELETE cascade,
  "subagent_id" uuid NOT NULL REFERENCES "agents"("id"),
  CONSTRAINT "agent_subagents_agent_id_subagent_id_pk" PRIMARY KEY("agent_id","subagent_id")
);--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "summarized_rounds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" DROP COLUMN IF EXISTS "messages";
