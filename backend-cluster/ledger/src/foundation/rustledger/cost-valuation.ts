import type { DirectiveJson } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";
import { optionValue } from "./custom-strings";

/**
 * Resolve a Fava report "conversion" keyword/currency (`fava/core/conversion.py`)
 * into the `(directives, target)` pair the balance accumulators consume. The
 * accumulators keep cost-lot inventories ({@link "./lot-inventory".LotInventory})
 * and value them under a {@link "./lot-inventory".Conversion} derived from
 * `target` — so `target` carries the conversion, and the directive stream is
 * passed through UNCHANGED (no book-value rewrite):
 *
 * - `at_cost`  → `"at_cost"` — each lot at `units × cost`, in the cost currency.
 * - `at_value` → `"at_value"` — Fava `get_market_value`: price at the valuation
 *   date, else the COST value (NOT the raw units); in the cost currency.
 * - `units`    → `"units"` — raw units, no conversion.
 * - `units_by_cost` → `"units_by_cost"` — raw units keyed `VTI {EUR}` by
 *   cost currency, `EUR {}` when held without a cost (w4/m58).
 * - `undefined` / `""` → the first operating currency, or `"USD"` if absent.
 * - a declared operating currency or a commodity in the ledger → that code,
 *   a `convert_position` target. A code the ledger's `fava-option
 *   "conversion-currencies"` lists counts as one, since Fava offers it in
 *   every conversion menu (see {@link collectLedgerCommodities}).
 * - anything else → `BadUserInputError` (w23-routine/156): an unknown code used to
 *   pass through and degrade to units figures downstream without surfacing
 *   anything, so `?conversion=BOGUS` read as an honest USD report.
 *
 * The known set must come from the FULL snapshot, never the report's
 * filtered/clamped stream: a `time`/`account` filter that hides a
 * commodity must not make a convertible target refuse. Unknown-to-ledger
 * is a necessary condition for unresolvable, so the check never refuses
 * a working conversion; known-but-unpriced targets still degrade
 * silently (the disclosure half, still open).
 */

/** A resolved report valuation: the directive stream to sum + the value target. */
export interface ReportValuation {
  directives: DirectiveJson[];
  /** A currency code, or a reserved keyword (`units`/`at_cost`/`at_value`/`units_by_cost`). */
  target: string;
}

export function resolveConversion(
  conversion: string | undefined,
  directives: DirectiveJson[],
  operatingCurrencies: readonly string[],
  knownCommodities: ReadonlySet<string>,
): ReportValuation {
  const defaultCurrency = operatingCurrencies[0] ?? "USD";
  switch (conversion) {
    case "at_cost":
      return { directives, target: "at_cost" };
    case "units":
      return { directives, target: "units" };
    case "at_value":
      return { directives, target: "at_value" };
    case "units_by_cost":
      return { directives, target: "units_by_cost" };
    case undefined:
    case "":
      return { directives, target: defaultCurrency };
    default: {
      // A ledger can declare an operating currency without naming it in
      // any directive. The default target also accepts its explicit spelling.
      if (
        conversion === defaultCurrency ||
        operatingCurrencies.includes(conversion) ||
        knownCommodities.has(conversion)
      ) {
        return { directives, target: conversion };
      }
      const known = [
        ...new Set([...operatingCurrencies, ...knownCommodities]),
      ].sort();
      const shown =
        known.length === 0
          ? ""
          : ` (${known.slice(0, 10).join(", ")}${known.length > 10 ? ", …" : ""})`;
      throw new BadUserInputError(
        `Unsupported conversion "${conversion}": pass "units", "at_cost", "at_value", "units_by_cost", or a currency in this ledger${shown}.`,
      );
    }
  }
}

/**
 * Every currency/commodity code named anywhere in the directives —
 * posting units, costs, and price annotations; balances; opens;
 * commodity and price directives; custom currency/amount values; and the
 * codes a `custom "fava-option" "conversion-currencies" "USD EUR BTC"`
 * lists, split as Fava splits them. A listed code no other directive
 * names is still a conversion the menus offer, so it must not be refused:
 * positions it cannot price keep their own units.
 *
 * Conservative by construction: a missed source would refuse a working
 * conversion, while an extra code only preserves the old pass-through
 * for a target that degrades downstream (the disclosure half).
 */
export function collectLedgerCommodities(
  directives: DirectiveJson[],
): Set<string> {
  const found = new Set<string>();
  for (const directive of directives) {
    switch (directive.type) {
      case "transaction":
        for (const posting of directive.postings) {
          if (posting.units?.currency) found.add(posting.units.currency);
          if (posting.cost?.currency) found.add(posting.cost.currency);
          if (posting.price?.currency) found.add(posting.price.currency);
        }
        break;
      case "balance":
        found.add(directive.amount.currency);
        break;
      case "open":
        for (const currency of directive.currencies) found.add(currency);
        break;
      case "commodity":
        found.add(directive.currency);
        break;
      case "price":
        found.add(directive.currency);
        found.add(directive.amount.currency);
        break;
      case "custom":
        for (const value of directive.values ?? []) {
          if (value.type === "currency") found.add(value.value);
          else if (value.type === "amount") found.add(value.value.currency);
        }
        for (const listed of conversionCurrenciesListed(directive)) {
          found.add(listed);
        }
        break;
      default:
        break;
    }
  }
  return found;
}

/**
 * The codes a `custom "fava-option" "conversion-currencies" "…"` entry
 * lists: Fava's `tuple(value.strip().split(" "))`, without the empty
 * entries a doubled space leaves. A value that is not a string to Python (a
 * number such as `80`, a date, an amount) lists none, as Fava refuses it
 * (w31-routine/427). Any other directive lists none.
 */
function conversionCurrenciesListed(
  directive: Extract<DirectiveJson, { type: "custom" }>,
): string[] {
  const [name] = directive.values ?? [];
  if (
    directive.custom_type !== "fava-option" ||
    String(name?.value).replace(/-/g, "_") !== "conversion_currencies"
  ) {
    return [];
  }
  return (optionValue(directive) ?? "").trim().split(" ").filter(Boolean);
}
