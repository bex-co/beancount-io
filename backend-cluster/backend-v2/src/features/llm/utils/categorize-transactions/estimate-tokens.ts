import { estimateModelCallTokens } from "../estimate-model-call-tokens";
import {
  buildCategorizationPrompt,
  CATEGORIZATION_SYSTEM_PROMPT,
} from "./prompts";

/**
 * What one categorization call is held against the AI allowance for: its
 * prompt plus an output allowance per transaction.
 */
export function estimateCategorizationTokens(
  params: Parameters<typeof buildCategorizationPrompt>[0],
): number {
  return estimateModelCallTokens(
    CATEGORIZATION_SYSTEM_PROMPT,
    buildCategorizationPrompt(params),
    params.transactions.length,
  );
}
