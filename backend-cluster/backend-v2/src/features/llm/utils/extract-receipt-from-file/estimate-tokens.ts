import {
  estimateModelCallTokens,
  estimateUploadTokens,
} from "../estimate-model-call-tokens";
import { classifyFile } from "../media-type-utils";
import {
  buildAccountRecommendationSystemPrompt,
  buildAccountRecommendationUserPrompt,
} from "../recommend-accounts/prompts";
import {
  buildReceiptAnalysisPrompt,
  buildReceiptSystemPrompt,
} from "./prompts";

/** The ledger's open accounts as the recommendation lists them: a few hundred names. */
const ACCOUNT_LIST_TOKENS = 2_000;
/** Both replies: the one extracted transaction, then the two recommended accounts. */
const RECEIPT_REPLY_TOKENS = 1_000;

/**
 * What one receipt parse is held against the AI allowance for: both of its
 * model calls, the extraction (prompt and image or PDF) and the account
 * recommendation (prompt and the ledger's account list), with their replies.
 */
export function estimateReceiptParseTokens({
  format,
  mediaType,
}: {
  format: string;
  mediaType: string;
}): number {
  return (
    estimateModelCallTokens(
      buildReceiptSystemPrompt(),
      buildReceiptAnalysisPrompt(),
      0,
    ) +
    estimateUploadTokens(classifyFile(format, mediaType), 0) +
    estimateModelCallTokens(
      buildAccountRecommendationSystemPrompt(),
      buildAccountRecommendationUserPrompt("", "", "", 0, []),
      0,
    ) +
    ACCOUNT_LIST_TOKENS +
    RECEIPT_REPLY_TOKENS
  );
}
