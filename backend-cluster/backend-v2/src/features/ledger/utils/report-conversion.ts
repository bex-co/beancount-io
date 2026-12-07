import { BadUserInputError, echoValue } from "@/shared/errors";

/**
 * How the balance reads' `conversion` input is described on REST, GraphQL and
 * MCP alike. `units_by_cost` keys raw units by cost currency (w4/m58).
 */
export const BALANCE_CONVERSION_DESCRIPTION =
  "Value amounts as: a currency code; `units` (unconverted); `at_cost` (booked cost); `at_value` (market price, else cost); or `units_by_cost` (unconverted units keyed by cost currency, e.g. `VTI {EUR}`, with `EUR {}` for units held without a cost). Default: the ledger's operating currency.";

/**
 * How the reports' `interval` input is described on REST, GraphQL and MCP
 * alike. The fiscal groupings follow Fava 1.31's `get_interval`, which offers
 * them only for a fiscal year that does not end on 12-31 (w31-routine/222).
 */
export const REPORT_INTERVAL_DESCRIPTION =
  "Group the period by `day`, `week`, `month`, `quarter`, or `year` (or `daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not 12-31, also `fiscal_year`, and `fiscal_quarter` when that year starts on the first of a month; elsewhere they are refused. Default: `monthly`. A report holds at most 3,660 intervals (ten years of days); a span that splits into more is refused, so pass a coarser `interval` or a shorter `time`.";

/**
 * Report conversion targets shared by the finance reads, mirroring
 * `bea report --conversion`.
 *
 * An explicit value is a currency code, `units` for no conversion, or —
 * where the read honors them — the Fava modes `at_cost`/`at_value`.
 * Omitted, the target is the ledger's single operating currency, else
 * none (each group in its held currency). Anything else is refused,
 * naming what the read supports; the target is safe to interpolate
 * into a quoted BQL leg or forward to the journal endpoint.
 */

/**
 * A commodity code as forwarded to the ledger: Beancount 3's lexer reads a
 * currency of any length, and a futures contract after a slash (`/ESZ26`), so
 * neither the 24-character cap of Beancount 2 nor a leading `/` is refused
 * here (w31-routine/378). The futures branch is the lexer's
 * `/[A-Z0-9'._-]*[A-Z]([A-Z0-9'._-]*[A-Z0-9])?` written so it cannot
 * backtrack quadratically on a long value. Lowercase passes too, so a `usd`
 * reaches the ledger check, which names the currencies the ledger holds
 * (w1/204).
 */
const COMMODITY =
  /^(?:[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?|\/(?=[A-Z0-9'._-]*[A-Z])[A-Z0-9'._-]*[A-Z0-9])$/i;

export function resolveConversionTarget(
  conversion: string | undefined,
  operatingCurrencies: string[],
  allowedModes: readonly string[],
): string | null {
  if (conversion === undefined) {
    return operatingCurrencies.length === 1 &&
      COMMODITY.test(operatingCurrencies[0]!)
      ? operatingCurrencies[0]!
      : null;
  }
  if (conversion.toLowerCase() === "units") return null;
  const modes = allowedModes.map((mode) => mode.toLowerCase());
  const modeIndex = modes.indexOf(conversion.toLowerCase());
  if (modeIndex !== -1) return allowedModes[modeIndex]!;
  if (
    !COMMODITY.test(conversion) ||
    /^(at_cost|at_value|units_by_cost)$/i.test(conversion)
  ) {
    const nouns = ["a currency code", '"units"', ...allowedModes];
    const choices =
      nouns.length === 2
        ? `${nouns[0]} or ${nouns[1]}`
        : `${nouns.slice(0, -1).join(", ")}, or ${nouns[nouns.length - 1]}`;
    throw new BadUserInputError(
      `Unsupported conversion "${echoValue(conversion)}": pass ${choices}.`,
    );
  }
  return conversion;
}
