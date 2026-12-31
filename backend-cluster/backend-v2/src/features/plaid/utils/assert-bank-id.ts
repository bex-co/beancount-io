import { assertNoNul } from "@/shared/assert-no-nul";
import { BadUserInputError } from "@/shared/errors";

/**
 * A caller-supplied bank id, refused as the caller's mistake before any
 * lookup when it can name nothing.
 *
 * A NUL byte cannot reach Postgres or the policy evaluator (w23-routine/218). An empty
 * or blank id was dropped from the authorization locator, so it was authorized
 * as the ledger-level bank resource and then failed on whatever ran next — a
 * database error on sync, "Unauthorized access to Item" on refresh, NOT_FOUND
 * on an account mapping (w1/189).
 */
export function assertBankId(value: string, field: string): void {
  assertNoNul(value, field);
  if (value.trim() === "") {
    throw new BadUserInputError(`${field} must not be empty`, field);
  }
}

export function assertBankIds(values: readonly string[], field: string): void {
  for (const value of values) assertBankId(value, field);
}

/** The most ids a refusal spells out before it counts the rest. */
const MAX_NAMED_IDS = 10;

/** Ids as a refusal names them, quoted as sent. */
export function nameBankIds(ids: readonly string[]): string {
  const named = ids
    .slice(0, MAX_NAMED_IDS)
    .map((id) => JSON.stringify(id))
    .join(", ");
  const rest = ids.length - MAX_NAMED_IDS;
  return rest > 0 ? `${named} and ${rest} more` : named;
}

/**
 * Each id once. A repeated one finds a single row, so it was refused as not
 * found though the row was there (w31-routine/677).
 */
export function assertDistinctBankIds(
  values: readonly string[],
  field: string,
): void {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  if (repeated.size > 0) {
    throw new BadUserInputError(
      `Some transactions were sent more than once: ${nameBankIds([...repeated])}`,
      field,
      "Nothing was changed. Send each staged transaction once.",
    );
  }
}
