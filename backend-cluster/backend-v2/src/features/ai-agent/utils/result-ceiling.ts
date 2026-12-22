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
 * text block's lead line; never part of the public envelope. `true`, on a
 * write result the note its summary ends with (w31-routine/633), or on a
 * read with no count of its own the lead line itself (w31-routine/638).
 */
export const CUT_AT_RESULT_CEILING = Symbol("cutAtResultCeiling");

/**
 * Room for the line a text block puts before the serialized result: a read's
 * count line (at most 200 characters), a write's summary line, or a refusal's
 * message, which is why a cut refusal's message keeps only the errors that fit
 * in it.
 */
export const LEAD_LINE_BYTES = 1_000;

/**
 * Room for the `page` signal the MCP boundary adds beside a paged result (six
 * integers and a boolean) and a count line as short as `listLedgerEntries'`.
 */
const PAGE_SIGNAL_BYTES = 256;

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

/**
 * A paged read's payload under the ceiling (w31-routine/628,
 * w31-routine/635): the leading `payload[key]` kept while
 * `{ ok: true, result }`, its page signal and `leadBytes` more stay within
 * `MAX_TOOL_RESULT_BYTES`, and the first always. The rest of the payload stays
 * whole, so its count still names every item, and the page signal, built from
 * the items kept, says more remain and where the next page starts. A cut page
 * is marked `CUT_AT_RESULT_CEILING`; a page that fits is returned as it is.
 */
export function pageWithin<K extends string, P extends Record<K, unknown[]>>(
  payload: P,
  key: K,
  leadBytes = 0,
): P {
  const kept = cutPage(
    payload[key],
    serializedBytes({ ok: true, result: { ...payload, [key]: [] } }) +
      leadBytes,
  );
  return kept ? markedCut({ ...payload, [key]: kept }) : payload;
}

/**
 * {@link pageWithin} for a read whose result is the list itself, such as a
 * directory listing (w31-routine/637): the leading `rows` that fit, the array
 * itself marked `CUT_AT_RESULT_CEILING` when some were left out, or `rows`
 * when all fit.
 */
export function rowsWithin<T>(rows: T[]): T[] {
  const kept = cutPage(rows, serializedBytes({ ok: true, result: [] }));
  return kept ? markedCut(kept) : rows;
}

/** The leading `items` that fit beside `envelopeBytes` and a page signal, or undefined when all of them do. */
function cutPage<T>(items: T[], envelopeBytes: number): T[] | undefined {
  const kept = leadingItemsWithin(items, envelopeBytes + PAGE_SIGNAL_BYTES);
  return kept.length < items.length ? kept : undefined;
}

function markedCut<V extends object>(value: V): V {
  return Object.defineProperty(value, CUT_AT_RESULT_CEILING, { value: true });
}
