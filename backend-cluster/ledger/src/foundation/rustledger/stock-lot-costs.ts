import {
  COST_INNER,
  type Decimal,
  divided,
  fitted,
  postingDecimals,
  type PostingDecimals,
} from "./posting-syntax-errors";
import { endsInsideString } from "./source-slice";
import { withStockLines } from "./stock-lines";

/** The places past the point rust_decimal holds at most. */
const ENGINE_SCALE = 28;

/** A `Decimal` as fixed-point text, all its digits kept. */
const fixedText = ({ value, exponent }: Decimal): string =>
  value.toFixed(Math.max(0, -exponent));

/**
 * A cost spec's inside split at its commas, strings read whole: each part
 * with its own spaces.
 */
function costParts(inner: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inside = false;
  for (let at = 0; at < inner.length; at += 1) {
    const ch = inner[at];
    if (inside) {
      if (ch === "\\") at += 1;
      else if (ch === '"') inside = false;
    } else if (ch === '"') {
      inside = true;
    } else if (ch === ",") {
      parts.push(inner.slice(start, at));
      start = at + 1;
    }
  }
  parts.push(inner.slice(start));
  return parts;
}

/** A total cost, `{{`, or a compound one, a `#` inside braces outside labels. */
const TOTAL_OR_COMPOUND_COST = new RegExp(
  String.raw`\{\{|\{${COST_INNER}#`,
  "u",
);

/** A cost's date, label or merge `*`, alone between its commas. */
const OTHER_PART_RE = withStockLines(
  /^\s*(?:"(?:[^"\\]|\\.)*"|\d{4,}[-/]\d+[-/]\d+|\*)\s*$/u,
);

/**
 * The per-unit cost stock books a posting's total or compound cost at
 * (`booking_full.convert_costspec_to_cost`, each step a `Decimal` operation),
 * where it does not end within 28 significant digits and the engine can hold
 * it; `undefined` otherwise (see {@link withStockLotCosts}).
 */
export function stockLotCost(posting: PostingDecimals): Decimal | undefined {
  const { cost } = posting;
  const amount = cost?.amount;
  const units = posting.units.number;
  if (
    cost === undefined ||
    cost.refused ||
    amount === undefined ||
    amount.currency === undefined ||
    amount.per === undefined ||
    units === undefined ||
    units.value.isZero()
  ) {
    return undefined;
  }
  // `{{T C}}` is `CostSpec(number_per=0, number_total=T)`; `{p # T C}` with
  // both numbers written is `CostSpec(p, T)`. A number left out is
  // `withCurrencyOnlyCompoundCosts`'s.
  const [per, total] = cost.total
    ? [undefined, amount.per]
    : [amount.per, amount.total];
  if (
    total === undefined ||
    total.value.isNegative() ||
    per?.value.isNegative()
  ) {
    return undefined;
  }
  const size: Decimal = { ...units, value: units.value.abs() };
  const costTotal =
    per === undefined
      ? total
      : fitted(
          total.value.plus(
            fitted(per.value.times(size.value), per.exponent + size.exponent)
              .value,
          ),
          Math.min(total.exponent, per.exponent + size.exponent),
        );
  const perUnit = divided(costTotal, size);
  if (
    perUnit === null ||
    perUnit.value.times(size.value).isEqualTo(costTotal.value) ||
    -perUnit.exponent > ENGINE_SCALE ||
    perUnit.exponent > 0
  ) {
    return undefined;
  }
  return perUnit;
}

/**
 * `line` with its total or compound cost written as the per-unit cost stock
 * books for it, or `undefined` when the line keeps its cost.
 */
function stockLotCostLine(line: string): string | undefined {
  const posting = postingDecimals(line);
  const perUnit = posting && stockLotCost(posting);
  if (perUnit === undefined) return undefined;
  const cost = posting!.cost!;
  const brace = cost.total ? 2 : 1;
  const parts = costParts(line.slice(cost.from + brace, cost.to - brace));
  const amounts = parts.filter((part) => !OTHER_PART_RE.test(part));
  if (amounts.length !== 1) return undefined;
  const written = `${fixedText(perUnit)} ${cost.amount!.currency}`;
  const inner = parts
    .map((part) =>
      part === amounts[0]
        ? `${/^\s*/u.exec(part)![0]}${written}${/\s*$/u.exec(part)![0]}`
        : part,
    )
    .join(",");
  return `${line.slice(0, cost.from)}{${inner}}${line.slice(cost.to)}`;
}

/**
 * `source` with each total cost (`{{100.00 USD}}`) and compound cost
 * (`{10.00 # 5.00 USD}`) whose per-unit figure does not end within 28
 * significant digits written as the per-unit cost stock books the lot at
 * (`{33.33333333333333333333333333 USD}` for 3 units), its date and label
 * kept (w31-routine/334).
 *
 * Stock's booking divides the total by `|units|` in Python's `Decimal`
 * context, 28 significant digits, and books the lot at that figure; a sale
 * matches a lot on it, whether written per unit or as a total. rustledger
 * 0.24.0 divides in `rust_decimal`, which keeps 29 digits where its 96-bit
 * mantissa allows, and books the lot at that. So after `3 VTI {{100.00
 * USD}}`, a sale written at the figure every reader shows,
 * `-3 VTI {33.33333333333333333333333333 USD}`, matched no lot and was
 * refused `No matching lot`, and one at the engine's 29 digits, which stock
 * refuses, booked. A reduction written as a total gets stock's figure too, so
 * it still matches the lot.
 *
 * Left as written: a quotient that ends within 28 digits, where the two
 * agree; one below 0.1 whose 28 digits run past the 28 places the engine
 * holds; a number left out, an expression the line does not read, a negative
 * number, a cost stock refuses, and strings and comments. No line moves.
 */
export function withStockLotCosts(source: string): string {
  if (!TOTAL_OR_COMPOUND_COST.test(source)) return source;
  const cached = scans.get(source);
  if (cached !== undefined) return cached;
  const rewritten = rewrittenLines(source);
  if (scans.size >= SCANS_KEPT) scans.delete(scans.keys().next().value!);
  scans.set(source, rewritten);
  return rewritten;
}

/** The last texts {@link withStockLotCosts} read: a parse reads them again. */
const scans = new Map<string, string>();
const SCANS_KEPT = 8;

function rewrittenLines(source: string): string {
  const lines = source.split("\n");
  let inside = false;
  let changed = false;
  lines.forEach((line, index) => {
    const startsInside = inside;
    inside = endsInsideString(line, startsInside);
    if (startsInside || !TOTAL_OR_COMPOUND_COST.test(line)) return;
    const rewritten = stockLotCostLine(line);
    if (rewritten === undefined) return;
    lines[index] = rewritten;
    changed = true;
  });
  return changed ? lines.join("\n") : source;
}
