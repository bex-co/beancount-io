const KIB = 1024;

/** Claude models that take 1M tokens: 4.6 and later. */
const CLAUDE_1M = /^claude-[a-z]+-(?:4-[6-9]|[5-9]|\d{2})(?:-|$)/;

/**
 * The most text of attached files one call to a model carries, in bytes: one
 * for each token the model takes. A bank's CSV or OFX runs to about two bytes
 * per token, so its files fill about half the prompt and leave the rest to the
 * conversation, the tools' results and the reply. A model this does not know
 * is taken to be as small as the smallest its provider has served lately.
 */
export function inlinedTextBytes(modelId: string): number {
  if (CLAUDE_1M.test(modelId)) return 1024 * KIB;
  return modelId.startsWith("claude-") ? 200 * KIB : 128 * KIB;
}
