import { Output, type ModelMessage } from "ai";
import { z } from "zod";
import type { LLMClient } from "./llm-client";
import type { ExtractTransactionsResult } from "../types";
import { EXTRACTION_MAX_OUTPUT_TOKENS } from "./extraction-output-cap";

const transactionSchema = z.object({
  date: z.string().describe("Transaction date in YYYY-MM-DD format"),
  payee: z.string().describe("Merchant or entity name"),
  description: z.string().describe("Transaction details or memo"),
  amount: z
    .number()
    .describe(
      "Transaction amount (negative for expenses, positive for income)",
    ),
});

export const transactionsResponseSchema = z.object({
  transactions: z
    .array(transactionSchema)
    .describe("Array of extracted transactions"),
});

// Permissive variant for sources (e.g. receipts) where a date may not be
// visible. Nullable rather than optional: OpenAI's strict response_format
// requires every property in `required`, so "absent" must be expressed as
// null (w2/m30/t002; the optional form broke the fallback leg in production).
const receiptTransactionSchema = transactionSchema.extend({
  amount: z
    .number()
    .describe(
      "Receipt net total: negative for a purchase, positive for a refund",
    ),
  date: z
    .string()
    .nullable()
    .describe(
      "Transaction date in YYYY-MM-DD format — null if no date is clearly visible",
    ),
  currency: z
    .string()
    .nullable()
    .describe("ISO 4217 currency of the receipt total, or null if unclear"),
});

export const receiptTransactionsResponseSchema = z.object({
  transactions: z
    .array(receiptTransactionSchema)
    .describe("Array of extracted transactions"),
});

type ModelTransactions =
  | z.infer<typeof transactionsResponseSchema>
  | z.infer<typeof receiptTransactionsResponseSchema>;

export async function callLLM({
  llmClient,
  system,
  messages,
  dateOptional = false,
}: {
  llmClient: LLMClient;
  system: string;
  messages: ModelMessage[];
  dateOptional?: boolean;
}): Promise<ExtractTransactionsResult> {
  const schema: z.ZodType<ModelTransactions> = dateOptional
    ? receiptTransactionsResponseSchema
    : transactionsResponseSchema;
  const result = await llmClient.generate({
    system,
    messages,
    maxOutputTokens: EXTRACTION_MAX_OUTPUT_TOKENS,
    output: Output.object({ schema }),
  });

  return {
    // Normalize a missing date to "" so ParsedTransaction.date stays a string;
    // the receipt service maps "" to null at its DTO boundary.
    transactions: (result.output?.transactions ?? []).map((t) => ({
      ...t,
      date: t.date ?? "",
    })),
    tokenUsage: {
      inputTokens: result.usage.inputTokens || 0,
      outputTokens: result.usage.outputTokens || 0,
    },
    // The provider that answered: the fallback one when the primary failed.
    modelId: result.response.modelId,
  };
}
