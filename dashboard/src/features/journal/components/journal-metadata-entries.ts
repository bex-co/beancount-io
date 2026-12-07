/**
 * The metadata entries the journal will actually show, of an entry or of one
 * of its postings. Internal keys are excluded, so metadata holding only those
 * has nothing to display — which the row wrapping that content has to know
 * before it renders a row at all. Shared so the wrapper and the content, and
 * an entry and its postings, cannot disagree.
 */
export function displayableMetadataEntries(
  meta: Record<string, unknown> | null | undefined,
): Array<[string, unknown]> {
  if (!meta) return [];
  return Object.entries(meta).filter(
    ([key]) =>
      !key.startsWith("__") &&
      !key.startsWith("filename") &&
      !key.startsWith("lineno"),
  );
}

/** A metadata value as the journal writes it: a string as it is. */
export function metadataValueText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}
