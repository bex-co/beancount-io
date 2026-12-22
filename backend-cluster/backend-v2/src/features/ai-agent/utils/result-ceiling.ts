/**
 * The most one MCP tool result hands a model (w23-routine/010,
 * w31-routine/626, w31-routine/628, w31-routine/633).
 *
 * Claude Code's default limit for one tool result is 25,000 tokens, about
 * 100 KB, and a host cuts or refuses a larger result before the agent reads
 * the field that says it was cut. The MCP text block repeats the whole
 * `structuredContent` on its last line, so the size is the same whichever
 * channel a client reads. This is a model-context limit, not a query limit:
 * REST and GraphQL return whole results.
 */
export const MAX_TOOL_RESULT_BYTES = 100_000;

/** How a description or a cut result names the ceiling. */
export const CUT_AT_CEILING = `cut at ${MAX_TOOL_RESULT_BYTES / 1000} KB`;

/**
 * Set on a payload a tool cut to fit `MAX_TOOL_RESULT_BYTES`, for the MCP
 * text block's lead line; never part of the public envelope. `true`, or on a
 * write result the note its summary ends with (w31-routine/633).
 */
export const CUT_AT_RESULT_CEILING = Symbol("cutAtResultCeiling");

export function serializedBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

/**
 * The leading `items` that fit in one result: kept in order while an
 * envelope of `envelopeBytes` (serialized with the list empty) plus the
 * serialized list stays within `MAX_TOOL_RESULT_BYTES`. The first item is
 * always kept, so a cut list is never empty and paging always advances.
 */
export function leadingItemsWithin<T>(
  items: readonly T[],
  envelopeBytes: number,
): T[] {
  const kept: T[] = [];
  let bytes = envelopeBytes;
  for (const item of items) {
    // Every item after the first adds its separating comma.
    const size = serializedBytes(item) + (kept.length > 0 ? 1 : 0);
    if (kept.length > 0 && bytes + size > MAX_TOOL_RESULT_BYTES) break;
    kept.push(item);
    bytes += size;
  }
  return kept;
}
