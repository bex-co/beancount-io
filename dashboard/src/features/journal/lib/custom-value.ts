import type { JournalAmount } from "@/common/types/journal";

/**
 * One value of a `custom` directive as the Journal shows it: an amount (the
 * ledger sends `{number, currency}`) stays an amount for the reader's number
 * format, a boolean reads `TRUE`/`FALSE` as Beancount writes it, a string or
 * number as it came. Any other shape shows nothing, never `[object Object]`.
 */
export function readCustomValue(value: unknown): JournalAmount | string | null {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (
    value &&
    typeof value === "object" &&
    "number" in value &&
    typeof value.number === "string" &&
    "currency" in value &&
    typeof value.currency === "string"
  ) {
    return { number: value.number, currency: value.currency };
  }
  return null;
}
