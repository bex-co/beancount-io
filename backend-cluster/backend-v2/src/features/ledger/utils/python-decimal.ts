import BigNumber from "bignumber.js";

/**
 * Decimal arithmetic as the CLI's reports do it. `bea report` computes in
 * Python's default `Decimal` context: 28 significant digits, rounded
 * half-even, after every operation. The hosted reports that mirror one of
 * its reports round at the same points, so their decimal strings are the
 * CLI's digit for digit: capital gains (`gains.ts`, w31-routine/264) and holdings
 * (`holdings.ts`, w31-routine/314). Plain `BigNumber` division keeps 20 decimal
 * places and rounds half-up, which is neither: an inverse quote read
 * `1 / 1.0845` to 19 significant digits.
 */

/** Significant digits in Python's default `Decimal` context. */
export const PYTHON_DECIMAL_PRECISION = 28;

/** Guard places before a quotient is rounded to Python's 28 digits. */
const Division = BigNumber.clone({
  DECIMAL_PLACES: 128,
  ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN,
});

/**
 * An exact result rounded as Python's `Decimal` rounds every operation the
 * CLI's reports make: 28 significant digits, half-even. A result that fits
 * is unchanged. `BigNumber` adds, subtracts and multiplies exactly, so each
 * of those rounds through here once.
 */
export function inPythonContext(value: BigNumber): BigNumber {
  if (value.isZero()) return value;
  return value.precision(PYTHON_DECIMAL_PRECISION, BigNumber.ROUND_HALF_EVEN);
}

/** `numerator / denominator` as Python's `Decimal` divides. */
export function pythonQuotient(
  numerator: BigNumber.Value,
  denominator: BigNumber.Value,
): BigNumber {
  return inPythonContext(new Division(numerator).div(denominator));
}

/** A number from the ledger service, or null when it is not one (an unresolved cost). */
export function decimal(text: string | undefined | null): BigNumber | null {
  if (text === undefined || text === null || text === "") return null;
  const value = new BigNumber(text);
  return value.isFinite() ? value : null;
}

/** Plain decimal notation: `toString()` may answer `1e-7` at the extremes. */
export function plain(value: BigNumber): string {
  const text = value.toString();
  return /[eE]/.test(text) ? value.toFixed() : text;
}
