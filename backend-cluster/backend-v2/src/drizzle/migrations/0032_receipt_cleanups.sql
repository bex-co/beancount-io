CREATE TABLE "receipt_cleanups" (
	"id" text PRIMARY KEY NOT NULL,
	"ledger_repo_id" bigint NOT NULL,
	"ledger_created_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"missing_since" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_cleanups_ledger_idx" ON "receipt_cleanups" USING btree ("ledger_repo_id","ledger_created_at");