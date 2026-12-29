import { Output } from "ai";
import { z } from "zod";
import { suggestionOutputCap } from "../estimate-model-call-tokens";
import { type LLMClient } from "../llm-client";
import {
  type TokenUsage,
  type RecentTransactionExample,
  type TransactionToCategorize,
} from "../../types";
import {
  buildCategorizationPrompt,
  CATEGORIZATION_SYSTEM_PROMPT,
} from "./prompts";

export interface CategorizationSuggestion {
  rowIndex: number;
  targetAccount: string;
  confidence: number;
  reasoning: string;
}

export interface CategorizeTransactionsParams {
  transactions: TransactionToCategorize[];
  existingAccounts: string[];
  recentExamples?: RecentTransactionExample[];
  autoAccounts?: boolean;
}

const categorizationSchema = z.object({
  rowIndex: z.number().describe("Row index from the input transactions"),
  targetAccount: z
    .string()
    .describe("Suggested Beancount account (e.g., Expenses:Food:Coffee)"),
  confidence: z.number().describe("Confidence score from 0.0 to 1.0"),
  reasoning: z.string().describe("Brief explanation for the categorization"),
});

export const categorizationsResponseSchema = z.object({
  suggestions: z
    .array(categorizationSchema)
    .describe("Array of categorization suggestions"),
});

export async function categorizeTransactions(
  llmClient: LLMClient,
  {
    transactions,
    existingAccounts,
    recentExamples = [],
    autoAccounts = false,
  }: CategorizeTransactionsParams,
): Promise<{
  suggestions: CategorizationSuggestion[];
  tokenUsage: TokenUsage;
  /** The model that answered, as its provider reports it. */
  modelId?: string;
}> {
  const prompt = buildCategorizationPrompt({
    transactions,
    existingAccounts,
    recentExamples,
    autoAccounts,
  });

  const result = await llmClient.generate({
    system: CATEGORIZATION_SYSTEM_PROMPT,
    messages: [{ role: "user", content: prompt }],
    maxOutputTokens: suggestionOutputCap(transactions.length),
    output: Output.object({
      schema: categorizationsResponseSchema,
    }),
  });

  return {
    suggestions: result.output?.suggestions || [],
    tokenUsage: {
      inputTokens: result.usage.inputTokens || 0,
      outputTokens: result.usage.outputTokens || 0,
    },
    // The provider that answered: the fallback one when the primary failed.
    modelId: result.response.modelId,
  };
}
