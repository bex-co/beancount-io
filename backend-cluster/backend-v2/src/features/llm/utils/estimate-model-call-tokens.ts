/** Fewer characters per token than typical English text, so the estimate errs high. */
const PROMPT_CHARS_PER_TOKEN = 3;
/** One answered item: a suggestion object with its one-sentence reasoning. */
const OUTPUT_TOKENS_PER_ITEM = 60;
/** The structured-output schema and the reply's framing. */
const FIXED_OVERHEAD_TOKENS = 200;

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
