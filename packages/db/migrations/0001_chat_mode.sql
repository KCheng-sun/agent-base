ALTER TABLE "runs" DROP CONSTRAINT "runs_mode_check";--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_mode_check" CHECK ("runs"."mode" in ('api','playground','evaluation','chat'));