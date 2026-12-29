import { Output } from "ai";
import { z } from "zod";
import { suggestionOutputCap } from "../estimate-model-call-tokens";
import { type LLMClient } from "../llm-client";
import {
  type TokenUsage,
  type ParsedTransaction,
  type AccountRecommendation,
} from "../../types";
import {
  buildAccountRecommendationSystemPrompt,
  buildAccountRecommendationUserPrompt,
} from "./prompts";

export const accountRecommendationSchema = z.object({
  sourceAccount: z
    .string()
    .nullable()
    .describe(
      "Account money comes FROM (one of the provided accounts). Use null if no suitable account exists.",
    ),
  targetAccount: z
    .string()
    .nullable()
    .describe(
      "Account money goes TO (one of the provided accounts). Use null if no suitable account exists.",
    ),
  confidence: z
    .number()
    .describe("Confidence score from 0.0 (very uncertain) to 1.0 (certain)."),
  reasoning: z
    .string()
    .describe("One-sentence explanation of why these accounts were chosen."),
});

export async function recommendAccounts(
  llmClient: LLMClient,
  transaction: ParsedTransaction,
  accounts: string[],
): Promise<{ recommendation: AccountRecommendation; tokenUsage: TokenUsage }> {
  const result = await llmClient.generate({
    system: buildAccountRecommendationSystemPrompt(),
    messages: [
      {
        role: "user" as const,
        content: buildAccountRecommendationUserPrompt(
          transaction.date,
          transaction.payee,
          transaction.description,
          transaction.amount,
          accounts,
        ),
      },
    ],
    maxOutputTokens: suggestionOutputCap(1),
    output: Output.object({ schema: accountRecommendationSchema }),
  });

  const recommendation = result.output ?? {
    confidence: 0,
    reasoning: "LLM returned no output.",
  };
  return {
    recommendation: restrictToAccounts(recommendation, accounts),
    tokenUsage: {
      inputTokens: result.usage.inputTokens || 0,
      outputTokens: result.usage.outputTokens || 0,
    },
  };
}

/**
 * Drop a suggestion that is not one of the ledger's accounts. The prompt asks
 * for listed accounts only, but a model can still return a made-up name that a
 * client would write as an account the ledger never opened (w21/281).
 */
function restrictToAccounts(
  recommendation: AccountRecommendation,
  accounts: readonly string[],
): AccountRecommendation {
  const known = new Set(accounts);
  const keep = (account: string | null | undefined) =>
    account != null && known.has(account) ? account : null;
  return {
    ...recommendation,
    sourceAccount: keep(recommendation.sourceAccount),
    targetAccount: keep(recommendation.targetAccount),
  };
}
