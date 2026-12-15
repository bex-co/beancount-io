import BigNumber from "bignumber.js";

const PYTHON_DECIMAL_PRECISION = 28;

// Division needs guard digits before rounding to Python Decimal's 28
// significant-digit context. Ledger prices are ordinary financial magnitudes;
// 128 fractional guard places comfortably covers them while keeping the result
// deterministic and bounded.
const Division = BigNumber.clone({
  DECIMAL_PLACES: 128,
  ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN,
});

/** Decimal places a number was written with: `"1250.50"` -> 2, `"7"` -> 0. */
export function writtenScale(number: string): number {
  const dot = number.indexOf(".");
  return dot < 0 ? 0 : number.length - dot - 1;
}

/** `numerator / denominator` under Python Decimal's default context. */
export function divideWithPythonDecimalContext(
  numerator: BigNumber.Value,
  denominator: BigNumber.Value,
): BigNumber {
  const quotient = new Division(numerator).div(new Division(denominator));
  if (quotient.isZero()) return quotient;
  return quotient.precision(
    PYTHON_DECIMAL_PRECISION,
    BigNumber.ROUND_HALF_EVEN,
  );
}

/**
 * A value rounded the way every Python `Decimal.__add__/__mul__` result is:
 * 28 significant digits, half-even. Values that already fit pass through
 * untouched, so this is an identity everywhere except past beancount's
 * precision — exactly where the engine's own wider division (e.g. a repeating
 * total-cost per-unit) and exact multi-term sums would otherwise erase the
 * dust beancount's intermediate rounding leaves behind.
 */
export function roundWithPythonDecimalContext(value: BigNumber): BigNumber {
  if (value.isZero()) return value;
  return value.precision(PYTHON_DECIMAL_PRECISION, BigNumber.ROUND_HALF_EVEN);
}

/**
 * Decimal text spelled the way Python's `Decimal` leaves an operation's
 * result: past 28 significant digits (trailing zeros count, leading zeros do
 * not), rounded half-even to exactly 28, so `str` shows no more and no fewer.
 * Text that already fits, zero, and anything that is not plain decimal text
 * pass through unchanged. The engine keeps up to 29 digits where its 96-bit
 * mantissa allows, which is one more than beanquery prints (w31-routine/117).
 */
export function decimalTextWithPythonContext(text: string): string {
  const match = /^[+-]?(\d*)\.?(\d*)$/u.exec(text);
  if (!match) return text;
  const digits = `${match[1]}${match[2]}`.replace(/^0+/u, "");
  if (digits.length <= PYTHON_DECIMAL_PRECISION) return text;
  const rounded = roundWithPythonDecimalContext(new BigNumber(text));
  // `Decimal` keeps 28 digits from the leading one, so the scale follows the
  // rounded magnitude, including a carry across a power of ten (999.9… → 1000.0…).
  const scale = PYTHON_DECIMAL_PRECISION - 1 - (rounded.e ?? 0);
  return rounded.toFixed(Math.max(scale, 0));
}

/**
 * A number the engine booked, or `undefined` where it booked none. The engine
 * gives a posting whose units it could not fill an empty number (`QAR {10 #
 * 5 USD}` beside a leg it cannot balance), and `BigNumber` throws on that, so
 * one such line failed every read of its ledger (w31-routine/218).
 */
/**
 * Digits Python's `Decimal` drops when rounding an exact result to its
 * 28-digit context. The exact coefficient is an integer at exponent `-scale`,
 * so its digit count is `scale + exponent + 1`, trailing zeros included —
 * the count `Decimal` rounds down to 28. Zero carries no digits and keeps its
 * scale (`Decimal("1.00") + Decimal("-1.00")` is `Decimal("0.00")`).
 */
export function droppedDigits(exact: BigNumber, scale: number): number {
  if (exact.isZero()) return 0;
  return Math.max(scale + (exact.e ?? 0) + 1 - PYTHON_DECIMAL_PRECISION, 0);
}

/**
 * An exact sum/product under beancount's 28-digit `Decimal` context: the
 * value rounded to 28 significant digits half-even, the scale dropped a
 * place per digit rounding removes (matching `Decimal`'s exponent, so
 * `str` keeps no phantom trailing zero). A value that already fits passes
 * through untouched — this is an identity everywhere except past
 * beancount's precision, exactly where exact arithmetic would otherwise
 * erase the dust beancount's intermediate rounding leaves behind.
 */
export function withDecimalContext(
  exact: BigNumber,
  scale: number,
): { value: BigNumber; scale: number } {
  const dropped = droppedDigits(exact, scale);
  if (dropped === 0) return { value: exact, scale };
  const value = roundWithPythonDecimalContext(exact);
  // Rounding up across a power of ten (999.99… → 1000.0…) gains a digit the
  // count above cannot see; `Decimal`'s exponent shifts one more place.
  const overflow = (value.e ?? 0) > (exact.e ?? 0) ? 1 : 0;
  return { value, scale: Math.max(scale - dropped - overflow, 0) };
}

/**
 * An engine-derived `per_unit` restored to the booking beancount's
 * `booking_full.compute_cost_number` makes under its 28-digit `Decimal`
 * context: the engine derives `per_unit` from a total at its own division
 * precision (29 digits for a repeating quotient), so round the parsed
 * value the way `Decimal` would. Values that already fit pass through
 * untouched — and a user-typed `per_unit` (no division involved, kept
 * exact by beancount) is never normalized, which is why callers apply
 * this only to the engine-derived kind. The scale follows the rounded
 * value so the result spells the booking the way beancount does.
 */
export function normalizeEnginePerUnit(parsed: {
  value: BigNumber;
  scale: number;
}): { value: BigNumber; scale: number } {
  const rounded = roundWithPythonDecimalContext(parsed.value);
  if (rounded.eq(parsed.value)) return parsed;
  return { value: rounded, scale: rounded.decimalPlaces() ?? 0 };
}

export function bookedNumber(text: string): BigNumber | undefined {
  if (text === "") return undefined;
  try {
    return new BigNumber(text);
  } catch {
    return undefined;
  }
}
