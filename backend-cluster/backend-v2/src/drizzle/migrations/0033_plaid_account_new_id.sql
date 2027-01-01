ALTER TABLE "plaid_accounts" ADD COLUMN "persistent_account_id" text;--> statement-breakpoint
ALTER TABLE "plaid_accounts" ADD COLUMN "account_id_changed_at" timestamp;--> statement-breakpoint
ALTER TABLE "plaid_transactions" ADD COLUMN "may_repeat_transaction_id" text;--> statement-breakpoint
ALTER TABLE "plaid_transactions" ADD COLUMN "removed_at" timestamp;