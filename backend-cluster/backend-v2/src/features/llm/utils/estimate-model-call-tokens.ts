import type { FileCategory } from "./media-type-utils";

/** Fewer characters per token than typical English text, so the estimate errs high. */
const PROMPT_CHARS_PER_TOKEN = 3;
/** One answered item: a suggestion object with its one-sentence reasoning. */
const OUTPUT_TOKENS_PER_ITEM = 60;
/** The structured-output schema and the reply's framing. */
const FIXED_OVERHEAD_TOKENS = 200;
/** A large image as the models read it: they scale a photo down to a few thousand tokens. */
const IMAGE_UPLOAD_TOKENS = 5_000;
/** A PDF of a few pages: each page is read as its text plus a picture of the page. */
const PDF_UPLOAD_TOKENS = 10_000;

/**
 * A deliberately generous estimate of what one structured model call costs:
 * the prompt it sends plus an output allowance per item it answers. The AI
 * allowance holds this before the call and settles to the real usage after.
 */
export function estimateModelCallTokens(
  system: string,
  prompt: string,
  items: number,
): number {
  return (
    Math.ceil((system.length + prompt.length) / PROMPT_CHARS_PER_TOKEN) +
    FIXED_OVERHEAD_TOKENS +
    items * OUTPUT_TOKENS_PER_ITEM
  );
}

/**
 * What an upload adds to the model call that reads it: a text upload is sent
 * whole (its bytes counted as prompt characters), an image or PDF as the
 * provider renders it.
 */
export function estimateUploadTokens(
  category: FileCategory,
  contentLength: number,
): number {
  if (category === "text")
    return Math.ceil(contentLength / PROMPT_CHARS_PER_TOKEN);
  return category === "image" ? IMAGE_UPLOAD_TOKENS : PDF_UPLOAD_TOKENS;
}
