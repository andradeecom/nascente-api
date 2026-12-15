CREATE TABLE "pending_billing" (
	"user_id" text PRIMARY KEY NOT NULL,
	"event_at" bigint NOT NULL,
	"active" boolean NOT NULL,
	"purchased_at" timestamp with time zone NOT NULL
);
