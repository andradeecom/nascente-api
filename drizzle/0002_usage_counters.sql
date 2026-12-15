ALTER TABLE "ai_plan_usage" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "call_count" integer DEFAULT 0 NOT NULL;