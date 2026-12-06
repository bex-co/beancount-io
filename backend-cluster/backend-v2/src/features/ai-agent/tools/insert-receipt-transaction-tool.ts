import { tool } from "ai";
import { z } from "zod";
import { logger } from "@/shared/logger";
import type { ToolContext } from "./types";
import { toolOutputSchema } from "./types";
import { runToolSafely } from "../utils/run-tool";
import { resolveObjectKey } from "@/features/ledger/utils/object-key-alias";

const toolLogger = logger.child({ module: "tool:insert-receipt-transaction" });

const description =
  "Insert a receipt-linked transaction into the ledger. " +
  "Only call this tool after the user has reviewed and confirmed the transaction details. " +
  "The receipt file is permanently stored and linked to the transaction entry.";

const insertReceiptTransactionInputSchema = z.object({
  receiptObjectKey: z
    .string()
    .optional()
    .describe(
      "S3 object key of the receipt file (starts with tmp/) — the same objectKey that was parsed for this receipt",
    ),
  // Twins (w23-routine/m11/t003): every key spelling works at every input.
  objectKey: z
    .string()
    .optional()
    .describe("Alias of receiptObjectKey, as the upload URL spells it."),
  s3ObjectKey: z
    .string()
    .optional()
    .describe("Alias of receiptObjectKey, as the parse routes spell it."),
  date: z
    .string()
    .nullable()
    .describe(
      "Transaction date in YYYY-MM-DD format, or null to default to today's date",
    ),
  payee: z.string().describe("Payee name"),
  description: z.string().describe("Transaction narration/description"),
  amount: z
    .string()
    .describe("Transaction amount as a decimal string (e.g. '25.50')"),
  currency: z.string().describe("Currency code (e.g. 'USD', 'EUR')"),
  expenseAccount: z
    .string()
    .describe("Expense account to debit (e.g. 'Expenses:Food:Dining')"),
  paymentAccount: z
    .string()
    .describe(
      "Payment account to credit (e.g. 'Assets:Checking' or 'Liabilities:CreditCard')",
    ),
  documentAccount: z
    .string()
    .describe(
      "Account to attach the receipt document to (e.g. 'Expenses:Food:Dining'). Use the expenseAccount unless the user names a different one.",
    ),
});

const insertReceiptTransactionOutputSchema = toolOutputSchema(
  z.object({ success: z.boolean() }),
);

export type InsertReceiptTransactionOutput = z.infer<
  typeof insertReceiptTransactionOutputSchema
>;

async function executeInsertReceiptTransaction(
  ctx: Pick<
    ToolContext,
    "ledgerReceiptWorkflow" | "identity" | "ledgerId" | "today"
  >,
  input: z.infer<typeof insertReceiptTransactionInputSchema>,
): Promise<InsertReceiptTransactionOutput> {
  const { ledgerReceiptWorkflow, identity, ledgerId } = ctx;
  // The caller's real identity goes in whole; the workflow asserts the ledger
  // scope from it — same reasoning as parse-receipt-tool.ts.
  //
  // Default to today when the receipt had no visible date, so we never write a
  // blank/invalid Beancount entry.
  const date = input.date || ctx.today || new Date().toISOString().slice(0, 10);
  toolLogger.debug("Inserting receipt transaction", {
    date,
    payee: input.payee,
  });

  return runToolSafely({
    logger: toolLogger,
    message: "Failed to insert receipt transaction",
    context: { date, payee: input.payee },
    execute: async () => {
      const result = await ledgerReceiptWorkflow.insertReceiptTransaction({
        ledgerId,
        receiptObjectKey: resolveObjectKey(input),
        input: {
          date,
          payee: input.payee,
          description: input.description,
          postings: [
            {
              account: input.expenseAccount,
              amountNumber: input.amount,
              amountCurrency: input.currency,
            },
            {
              account: input.paymentAccount,
              amountNumber: `-${input.amount}`,
              amountCurrency: input.currency,
            },
          ],
          documentAccount: input.documentAccount,
        },
        identity,
      });
      return result;
    },
  });
}

export function createInsertReceiptTransactionTool(ctx: ToolContext) {
  return tool({
    description,
    inputSchema: insertReceiptTransactionInputSchema,
    outputSchema: insertReceiptTransactionOutputSchema,
    needsApproval: true,
    execute: (input) => executeInsertReceiptTransaction(ctx, input),
  });
}
