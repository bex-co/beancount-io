import { estimateModelCallTokens } from "../estimate-model-call-tokens";
import {
  buildAccountMappingPrompt,
  ACCOUNT_MAPPING_SYSTEM_PROMPT,
} from "./prompts";

/**
 * What one account-mapping call is held against the AI allowance for: its
 * prompt plus an output allowance per bank account.
 */
export function estimateAccountMappingTokens(
  params: Parameters<typeof buildAccountMappingPrompt>[0],
): number {
  return estimateModelCallTokens(
    ACCOUNT_MAPPING_SYSTEM_PROMPT,
    buildAccountMappingPrompt(params),
    params.accounts.length,
  );
}
