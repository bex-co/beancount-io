import { Output } from "ai";
import { z } from "zod";
import { suggestionOutputCap } from "../estimate-model-call-tokens";
import { type LLMClient } from "../llm-client";
import {
  type TokenUsage,
  type BankAccountToMap,
  type BankAccountMappingSuggestion,
} from "../../types";
import {
  buildAccountMappingPrompt,
  ACCOUNT_MAPPING_SYSTEM_PROMPT,
} from "./prompts";

export interface SuggestAccountMappingParams {
  institutionName: string;
  accounts: BankAccountToMap[];
  existingAccounts: string[];
  autoAccounts?: boolean;
}

const accountMappingSchema = z.object({
  accountId: z.string().describe("The Plaid account id from the input"),
  suggestedAccount: z
    .string()
    .describe("Suggested Beancount account (e.g., Assets:Wise:USD)"),
  confidence: z.number().describe("Confidence score from 0.0 to 1.0"),
  reasoning: z.string().describe("Brief explanation for the suggestion"),
});

export const accountMappingResponseSchema = z.object({
  suggestions: z
    .array(accountMappingSchema)
    .describe("Array of account mapping suggestions"),
});

export async function suggestAccountMapping(
  llmClient: LLMClient,
  {
    institutionName,
    accounts,
    existingAccounts,
    autoAccounts = false,
  }: SuggestAccountMappingParams,
): Promise<{
  suggestions: BankAccountMappingSuggestion[];
  tokenUsage: TokenUsage;
  /** The model that answered, as its provider reports it. */
  modelId?: string;
}> {
  const prompt = buildAccountMappingPrompt({
    institutionName,
    accounts,
    existingAccounts,
    autoAccounts,
  });

  const result = await llmClient.generate({
    system: ACCOUNT_MAPPING_SYSTEM_PROMPT,
    messages: [{ role: "user", content: prompt }],
    maxOutputTokens: suggestionOutputCap(accounts.length),
    output: Output.object({
      schema: accountMappingResponseSchema,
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
