import BigNumber from "bignumber.js";

/**
 * The engine's failed balance (E2001), `Balance failed for Assets:Cash:
 * expected 50.00 USD, got 49.75 USD`, and one past its explicit tolerance
 * (E2002), `Balance exceeds explicit tolerance for Assets:Cash: expected
 * 99.995 USD ~ 0.001, got 100.00 USD (difference: 0.005)`. A balance a
 * plugin made carries a note on the next line.
 */
const ENGINE_FAILED =
  /^(Balance failed for (\S+): expected (-?[\d.]+) (\S+), got (-?[\d.]+) (\S+))(?=\n|$)/;
const ENGINE_TOLERANCE =
  /^(Balance exceeds explicit tolerance for (\S+): expected (-?[\d.]+) (\S+) ~ [\d.]+, got (-?[\d.]+) (\S+))(?: \(difference: [^)\n]*\))?(?=\n|$)/;

/** `got − expected`, exactly, at the finer of the two written scales. */
export function subtractDecimal(got: string, expected: string): string {
  const scale = Math.max(
    new BigNumber(got).decimalPlaces() ?? 0,
    new BigNumber(expected).decimalPlaces() ?? 0,
    (got.split(".")[1] ?? "").length,
    (expected.split(".")[1] ?? "").length,
  );
  return new BigNumber(got).minus(expected).toFixed(scale);
}

/**
 * How far a balance is off, in Beancount's words: `0.25 too little`. Stock's
 * `beancount/ops/balance.py` states the size of accumulated − expected, as
 * `Decimal` subtracts it, and "too much" when the account holds more than
 * the assertion says, "too little" otherwise.
 */
export function stockResidual(got: string, expected: string): string {
  const diff = subtractDecimal(got, expected);
  return `${diff.replace(/^-/, "")} ${new BigNumber(diff).isGreaterThan(0) ? "too much" : "too little"}`;
}

/** WASM exposes the amounts in these two codes' diagnostic text only. */
export function failedBalance(
  message: string,
  code: string | null | undefined,
) {
  const pattern =
    code === "E2001"
      ? ENGINE_FAILED
      : code === "E2002"
        ? ENGINE_TOLERANCE
        : undefined;
  const match = pattern?.exec(message);
  if (!match) return undefined;
  const [whole, head, account, expected, currency, got, gotCurrency] = match;
  if (gotCurrency !== currency) return undefined;
  return { whole, head, account, expected, currency, got };
}

export function balanceFailureHint(
  message: string,
  code: string | null,
  date: string | undefined,
): string | undefined {
  const balance = failedBalance(message, code);
  if (!balance) return undefined;
  const { account, got, expected, currency } = balance;
  const diff = subtractDecimal(got, expected);
  const direction = diff.startsWith("-") ? "less" : "more";
  const day = date ?? "the assertion date";
  return `${account} has ${diff.replace(/^-/, "")} ${currency} ${direction} than asserted at the start of ${day}. Correct the assertion or add missing transactions before ${day}. For a statement closing balance, use the day after the statement ends.`;
}

/**
 * A failed balance assertion's message with its residual, as stock's ends:
 * `Balance failed for Assets:Cash: expected 50.00 USD, got 49.75 USD (0.25
 * too little)` (w31-routine/422). The engine states both figures and no
 * difference, and past an explicit tolerance a difference with no
 * direction, so an agent told to report the residual had to subtract the
 * figures itself. The clause ends the first line, before a plugin's note,
 * and replaces the unsigned `(difference: …)`.
 *
 * Applied where the service hands errors out: its own matchers
 * (`failedBalanceDiffs`, `check-drained.ts`, the pad recheck) read the
 * engine's words. The write gate's matching drops everything after `, got`,
 * so an assertion whose residual changed is the same assertion (w21/618).
 */
export function withStockResidual(
  message: string,
  code: string | null | undefined,
): string {
  const balance = failedBalance(message, code);
  if (!balance) return message;
  const { whole, head, got, expected } = balance;
  return `${head} (${stockResidual(got, expected)})${message.slice(whole.length)}`;
}
