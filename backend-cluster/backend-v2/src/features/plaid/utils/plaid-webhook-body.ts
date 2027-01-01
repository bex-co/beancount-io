/**
 * Plaid's webhook payloads carry more fields than we parse into columns; the
 * untouched JSON is kept in `rawBody`. Everything read out of it is optional,
 * so a malformed body yields null rather than throwing.
 */
export function parseRawBody(rawBody?: string): Record<string, unknown> | null {
  if (!rawBody) return null;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function readStringField(
  rawBody: string | undefined,
  field: string,
): string | undefined {
  const value = parseRawBody(rawBody)?.[field];
  return typeof value === "string" && value ? value : undefined;
}
