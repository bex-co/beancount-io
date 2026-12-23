import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { compilePluginPattern, matchesFromStart } from "./plugin-pattern";
import { beancountPluginRuns } from "./plugins/collect-plugins";
import { isUnbookedDirective } from "./plugins/provenance";
import { pythonStr, readPythonLiteral } from "./python-literal";
import { withStockLines } from "./stock-lines";

/** rustledger's own findings, the first a warning, which the server does not show. */
const RUSTLEDGER = withStockLines(
  // Since 0.25 in Beancount's words, which the check below reports (w6/m14).
  /^(?:commodity '.*' used but not declared|Missing Commodity directive for '.*' in '.*'|Invalid configuration for check_commodity plugin; skipping\.|Invalid regexp: '.*' for .*)$/su,
);
const PRICE_CONTEXT = "Price Directive Context";

const unlocated = (message: string): BeancountError => ({
  message,
  code: "PLUGIN",
  phase: "plugin",
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});

/** Beancount's check, once: its errors for one run with `config`. */
function checkCommodities(
  directives: readonly DirectiveJson[],
  config: string | null,
): BeancountError[] {
  const errors: BeancountError[] = [];
  const ignore: [RegExp, RegExp][] = [];
  if (config) {
    // A Python dict of context pattern to currency pattern
    // (`{"Assets:.*": "VT.*"}`): the uses that need no `commodity`.
    const patterns = readPythonLiteral(config);
    if (patterns?.type !== "dict") {
      return [
        unlocated(
          "Invalid configuration for check_commodity plugin; skipping.",
        ),
      ];
    }
    for (const [context, currency] of patterns.entries) {
      const key = pythonStr(context);
      const value = pythonStr(currency);
      const compiled: RegExp[] = [];
      // Each as `re.compile(pattern).match` (w31-routine/317).
      for (const pattern of [key, value]) {
        const read = compilePluginPattern(pattern);
        if ("regex" in read) {
          compiled.push(read.regex);
        } else if ("refused" in read) {
          errors.push(unlocated(`Invalid regexp: '${value}' for ${key}`));
        } else {
          errors.push(
            unlocated(
              `Invalid regexp: '${pattern}' for check_commodity: pattern ${read.unrunnable}`,
            ),
          );
        }
      }
      if (compiled.length === 2) ignore.push([compiled[0]!, compiled[1]!]);
    }
  }

  const declared = new Set<string>();
  const occurrences = new Map<string, [string, string]>();
  const occur = (context: string, currency: string | undefined) => {
    if (currency)
      occurrences.set(`${context}\u0000${currency}`, [context, currency]);
  };
  for (const directive of directives) {
    switch (directive.type) {
      case "commodity":
        declared.add(directive.currency);
        break;
      case "open":
        for (const currency of directive.currencies) {
          occur(directive.account, currency);
        }
        break;
      case "transaction":
        // Stock refuses it while booking, before any plugin sees it (w31-routine/204).
        if (isUnbookedDirective(directive)) break;
        for (const posting of directive.postings) {
          occur(posting.account, posting.units?.currency);
          occur(posting.account, posting.cost?.currency);
          occur(posting.account, posting.price?.currency);
        }
        break;
      case "balance":
        occur(directive.account, directive.amount.currency);
        break;
      case "price":
        occur(PRICE_CONTEXT, directive.currency);
        occur(PRICE_CONTEXT, directive.amount.currency);
        break;
      default:
        break;
    }
  }
  // Sorted as Python sorts the (context, currency) pairs.
  const sorted = [...occurrences.values()].sort(([a, x], [b, y]) =>
    a !== b ? (a < b ? -1 : 1) : x < y ? -1 : x > y ? 1 : 0,
  );
  const issued = new Set<string>();
  const ignored = new Set<string>();
  const missing = (currency: string, context: string) => {
    errors.push(
      unlocated(
        `Missing Commodity directive for '${currency}' in '${context}'`,
      ),
    );
    issued.add(currency);
  };
  // Account uses first, then prices; one error per currency.
  for (const [context, currency] of sorted) {
    if (context === PRICE_CONTEXT) continue;
    if (declared.has(currency) || issued.has(currency)) continue;
    if (
      ignore.some(
        ([contextPattern, currencyPattern]) =>
          matchesFromStart(contextPattern, context) &&
          matchesFromStart(currencyPattern, currency),
      )
    ) {
      ignored.add(currency);
      continue;
    }
    missing(currency, context);
  }
  for (const [context, currency] of sorted) {
    if (context !== PRICE_CONTEXT) continue;
    if (declared.has(currency) || issued.has(currency) || ignored.has(currency))
      continue;
    missing(currency, context);
  }
  return errors;
}

/**
 * Beancount's `check_commodity` (or `pedantic`) refuses each currency used
 * with no `commodity` directive: "Missing Commodity directive for 'USD' in
 * 'Assets:Cash'", naming the first account using it (prices last), with no
 * ledger location (bean-check gives `<check_commodity>:0`). The engine's says
 * so as a warning, which the server drops as advice (w21/188), so a ledger
 * bean-check refuses read as healthy (w21/739). Declared, its warnings are
 * replaced by Beancount's errors, over the booked stream (`directives`),
 * without the transactions the ledger refuses.
 */
export function reconcileCheckCommodityErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const runs = beancountPluginRuns(files[entryPoint], "check_commodity");
  if (runs.length === 0) return [...errors];
  return [
    ...errors.filter((error) => !RUSTLEDGER.test(error.message)),
    ...runs.flatMap((config) => checkCommodities(directives, config)),
  ];
}
