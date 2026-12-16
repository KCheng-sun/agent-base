-- 迭代 4b：审批记录（只追加）。批准 / 拒绝 / 超时自动拒绝各一条；触发器禁止 UPDATE，DELETE 随 runs 级联。
CREATE TABLE "approval_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"step_seq" integer NOT NULL,
	"decision" text NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tool_calls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"waiting_since" timestamp with time zone NOT NULL,
	CONSTRAINT "approval_decisions_decision_check" CHECK ("approval_decisions"."decision" in ('approved','rejected','timeout'))
);
--> statement-breakpoint
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_decisions_decided_at_idx" ON "approval_decisions" USING btree ("decided_at" desc);--> statement-breakpoint
CREATE OR REPLACE FUNCTION forbid_approval_decision_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'approval_decisions is immutable: 审批记录不可修改';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "approval_decisions_immutable" BEFORE UPDATE ON "approval_decisions" FOR EACH ROW EXECUTE FUNCTION forbid_approval_decision_update();
