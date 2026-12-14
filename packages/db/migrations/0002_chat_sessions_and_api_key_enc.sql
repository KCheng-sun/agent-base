ALTER TABLE "agents" ADD COLUMN "api_key_enc" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "mode" text DEFAULT 'chat' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "conversations_agent_updated_idx" ON "conversations" USING btree ("agent_id","updated_at");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_mode_check" CHECK ("conversations"."mode" in ('chat','playground'));--> statement-breakpoint
-- 回填：历史上带 session_id 的对话 / 调试运行按 (session_id, agent_id) 聚合成会话；标题取首条消息压成单行后的前 40 字
INSERT INTO "conversations" ("id", "agent_id", "title", "mode", "created_at", "updated_at")
SELECT "session_id",
       "agent_id",
       left(regexp_replace(btrim("first_input"), '\s+', ' ', 'g'), 40),
       "first_mode",
       min("created_at"),
       max("created_at")
FROM (
  SELECT "session_id", "agent_id", "created_at",
         first_value("input") OVER w AS "first_input",
         first_value("mode") OVER w AS "first_mode"
  FROM "runs"
  WHERE "session_id" IS NOT NULL AND "mode" IN ('chat', 'playground')
  WINDOW w AS (PARTITION BY "session_id", "agent_id" ORDER BY "created_at" ASC)
) r
GROUP BY "session_id", "agent_id", "first_input", "first_mode"
ON CONFLICT ("id") DO NOTHING;
