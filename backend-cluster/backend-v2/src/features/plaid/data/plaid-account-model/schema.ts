import {
  pgTable,
  text,
  boolean,
  timestamp,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { plaidItems } from "../plaid-item-model/schema";

export const plaidAccounts = pgTable(
  "plaid_accounts",
  {
    id: text("id").primaryKey(),

    // Foreign key to plaid_items
    plaidItemId: text("plaid_item_id")
      .notNull()
      .references(() => plaidItems.id, { onDelete: "cascade" }),

    // Plaid identifiers
    accountId: text("account_id").notNull(),
    // Plaid's id that outlives `account_id`. Only some banks have one (Chase, PNC
    // and US Bank), and an account linked before this column until its next sync.
    persistentAccountId: text("persistent_account_id"),
    // When Plaid last gave the account another `account_id` (w31-routine/777). Its
    // transactions from before then came under the earlier one.
    accountIdChangedAt: timestamp("account_id_changed_at"),
    accountName: text("account_name").notNull(),
    accountType: text("account_type").notNull(), // 'depository', 'credit', 'loan', 'investment'
    accountSubtype: text("account_subtype"),
    mask: text("mask"), // Last 4 digits

    // Beancount mapping
    ledgerAccount: text("ledger_account"), // e.g., "Assets:Checking"

    // Currency used when writing this account's transactions to the ledger: the
    // bank's when the account is linked, then whatever the user sets.
    currency: text("currency").notNull().default("USD"),

    // Status
    enabled: boolean("enabled").notNull().default(true),

    // Timestamps
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("plaid_accounts_item_id_idx").on(table.plaidItemId),
    index("plaid_accounts_enabled_idx").on(table.enabled),
    uniqueIndex("plaid_accounts_account_id_idx").on(table.accountId),
  ],
);
