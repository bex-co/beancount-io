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

/** The ledger's open accounts as the recommendation lists them: about a hundred names. */
const ACCOUNT_LIST_TOKENS = 1_000;
/**
 * Both replies: the one extracted transaction (about 60 tokens of JSON), then
 * the two recommended accounts with a one-sentence reason (about 100).
 */
const RECEIPT_REPLY_TOKENS = 300;
/** A receipt sent as a PDF is one page. */
const RECEIPT_PDF_PAGES = 1;

/**
 * What one receipt parse is held against the AI allowance for: both of its
 * model calls, the extraction (prompt and image or PDF) and the account
 * recommendation (prompt and the ledger's account list), with their replies.
 * The hold is settled to the real usage, so a longer receipt or a larger
 * ledger is still charged what it used.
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
    estimateUploadTokens(
      classifyFile(format, mediaType),
      0,
      RECEIPT_PDF_PAGES,
    ) +
    estimateModelCallTokens(
      buildAccountRecommendationSystemPrompt(),
      buildAccountRecommendationUserPrompt("", "", "", 0, []),
      0,
    ) +
    ACCOUNT_LIST_TOKENS +
    RECEIPT_REPLY_TOKENS
  );
}
