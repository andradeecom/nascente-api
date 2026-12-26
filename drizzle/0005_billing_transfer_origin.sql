ALTER TABLE "pending_billing" ADD COLUMN "transferred_out" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "transferred_out" boolean DEFAULT false NOT NULL;