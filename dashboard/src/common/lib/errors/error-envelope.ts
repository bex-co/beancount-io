export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * The `error` of a REST refusal's envelope, `{ ok: false, error: { code,
 * message, metadata } }`, from the envelope already parsed or from its text
 * (the AI SDK chat transport throws a non-2xx body as the error's message);
 * `null` for anything else.
 */
export function readErrorEnvelope(
  body: unknown,
): Record<string, unknown> | null {
  if (typeof body === "string") {
    const trimmed = body.trim();
    if (!trimmed.startsWith("{")) return null;
    try {
      return readErrorEnvelope(JSON.parse(trimmed));
    } catch {
      return null;
    }
  }
  return isRecord(body) && isRecord(body.error) ? body.error : null;
}
