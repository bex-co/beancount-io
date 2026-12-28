/**
 * The written text of an entry the ledger holds only as source: an
 * `amortize_over` plugin replaces the original with its copies, so the context
 * of the copies' `generated_from` hash has a slice but an entry with no date or
 * postings (w21/660). Null when the entry parsed, or there is no text to show.
 */
export function selectSourceSlice(
  context: { slice?: string | null } | null | undefined,
  hasEntry: boolean,
): string | null {
  if (hasEntry) return null;
  const slice = context?.slice?.trim();
  return slice ? slice : null;
}

/** Every dated directive but a transaction, so none of them reads as one. */
const DIRECTIVE_LABEL_KEYS: Readonly<Record<string, string>> = {
  open: "open",
  close: "close",
  balance: "balance",
  pad: "pad",
  note: "note",
  document: "document",
  price: "price",
  custom: "custom",
  event: "event",
  query: "query",
  commodity: "commodity",
};

/**
 * What a source text is, from its first line: a transaction (a flag or `txn`
 * after the date), or the label key of the directive it is (`pad`, `open`, …).
 * A padding entry's source is the pad line, which read as a "Transaction" under
 * "Edit Transaction" (w21/841). The date is any Beancount reads, `2026/12/4`
 * included. Null for text it cannot place.
 */
export function sourceKind(slice: string): "transaction" | string | null {
  const word = /^\d{4,}[-/]\d+[-/]\d+\s+(\S+)/u.exec(slice.trimStart())?.[1];
  if (!word) return null;
  if (/^(?:txn|[*!&#?%A-Z])$/u.test(word)) return "transaction";
  return DIRECTIVE_LABEL_KEYS[word] ?? null;
}
