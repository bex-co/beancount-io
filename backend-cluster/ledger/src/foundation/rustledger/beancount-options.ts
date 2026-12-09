import type { FileMap } from "@rustledger/wasm";
import type { BeancountOptionsPublic } from "@/foundation/ledger-api-types";
import { isSkippedLine, withDeclarationsRecovered } from "./parseable-files";
import { decodeStringLiteral } from "./plugins/collect-plugins";
import { endsInsideString, stockLoadOrder } from "./source-slice";
import { isValidLeafAccount, isValidRootAccount } from "./stock-account-names";
import { withStrayQuotesMasked } from "./stray-quotes";
import { BOOKING_METHODS } from "./stock-booking-methods";
import { withStockLines } from "./stock-lines";
import type { ClampAccountOptions } from "./time-clamp";
import {
  DEFAULT_TOLERANCE_MULTIPLIER,
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
  scanToleranceMultiplier,
} from "./tolerance-options";

/**
 * A faithful port of the subset of Beancount's option handling that backs
 * fava-slim's `getLedgerOptions` endpoint (`BeancountOptionsPublic`).
 *
 * The rustledger WASM only surfaces `title` and `operating_currencies` (see
 * `engine.ts` / `getOptions`); the remaining public options
 * (`name_assets`/`name_liabilities`/`name_equity`/`name_income`/`name_expenses`,
 * `account_current_conversions`, `account_current_earnings`, `render_commas`)
 * are NOT exposed by the parsed directive stream. Beancount also does not model
 * `option` directives as first-class entries — they are consumed by the parser
 * and only reflected in the resulting `options` map. So to recover any explicit
 * overrides we scan the raw source text for `option "<name>" "<value>"` lines,
 * replicating Beancount's own lexer/validator semantics, and fall back to the
 * platform defaults (which are Beancount's defaults with fava-slim's
 * `render_commas -> true` override, see
 * `fava/beans/beancount_defaults.py::apply_platform_option_defaults`).
 *
 * `title` and `operating_currency` are taken directly from the parsed
 * snapshot (`input.title` / `input.operatingCurrencies`): the engine resolves
 * the title and the entry file's operating currencies, and the parse appends
 * each included file's, as stock does (see
 * {@link aggregateOperatingCurrencies}).
 */

/**
 * Platform default values (Beancount's `OPTIONS_DEFAULTS` plus fava-slim's
 * `render_commas -> true` override). Only the fields consumed by
 * `BeancountOptionsPublic` and {@link ClampOnlyOptions} are listed.
 */
const DEFAULTS = {
  title: "Beancount",
  name_assets: "Assets",
  name_liabilities: "Liabilities",
  name_equity: "Equity",
  name_income: "Income",
  name_expenses: "Expenses",
  account_current_conversions: "Conversions:Current",
  account_current_earnings: "Earnings:Current",
  render_commas: true,
  account_previous_earnings: "Earnings:Previous",
  account_previous_balances: "Opening-Balances",
  conversion_currency: "NOTHING",
} as const;

/**
 * `options_validate_boolean(value)` from `beancount.parser.options`:
 * `value.lower() in ("1", "true", "yes")`.
 */
function parseBoolean(value: string): boolean {
  return (
    value.toLowerCase() === "1" ||
    value.toLowerCase() === "true" ||
    value.toLowerCase() === "yes"
  );
}

/**
 * Match one `option "<name>" "<value>"` directive per source line and return
 * the decoded (name, value) pairs, in source order.
 *
 * Matches Beancount's *effective* behaviour (verified empirically):
 * - Leading whitespace is tolerated: an indented `option` line still applies
 *   its value (it emits a non-fatal parse error, but the resulting `options`
 *   map — which is what the endpoint reads — reflects the value), so we allow
 *   optional leading whitespace rather than anchoring to column 0.
 * - Whitespace between the keyword and the two string literals is optional
 *   (`option"title""T"` is accepted just like `option "title" "T"`).
 * - A `;`-prefixed line is a comment and skipped (it won't match here).
 * - Trailing non-comment content after the value invalidates the directive
 *   (`option "title" "T" extra` is NOT applied), so only trailing whitespace
 *   and an optional `;` comment are permitted.
 * Both string literals are double-quoted; embedded quotes must be escaped
 * (`\"`), so each value capture stops at the first unescaped quote.
 * - The comment runs to the line's end over U+2028 and U+2029 (w31-routine/402).
 */
export const OPTION_LINE_RE = withStockLines(
  /^[ \t]*option[ \t]*"((?:[^"\\]|\\.)*)"[ \t]*"((?:[^"\\]|\\.)*)"[ \t]*(?:;.*)?$/,
);

interface ParsedOption {
  name: string;
  value: string;
}

/**
 * The ledger's operating currencies as stock Beancount's loader resolves
 * them (`aggregate_options_map`): the entry file's, then each included
 * file's in the order the loader reads the files, without duplicates. This
 * is the one option stock takes from an included file; the engine reads
 * none, as every other is ignored there (w31-routine/182).
 *
 * `entryCurrencies` are the engine's, from the entry file alone.
 */
export function aggregateOperatingCurrencies(
  entryCurrencies: readonly string[],
  files: FileMap,
  entryPoint: string,
): string[] {
  const currencies = [...entryCurrencies];
  const declaresOne = Object.entries(files).some(
    ([path, source]) =>
      path !== entryPoint && source?.includes("operating_currency") === true,
  );
  if (declaresOne) {
    for (const path of stockLoadOrder(files, entryPoint).slice(1)) {
      currencies.push(...declaredOperatingCurrencies(files[path] ?? ""));
    }
  }
  return [...new Set(currencies)];
}

/** One file's `operating_currency` values, in source order. */
function declaredOperatingCurrencies(source: string): string[] {
  const currencies: string[] = [];
  let inString = false;
  // Read with the strings stock reads: a stray quote opens none, and what a
  // tag line's runaway string holds is no option (w31-routine/266, w31-routine/269). An
  // option stock's parser reads past an error on its line is one (`// option
  // …`, w31-routine/285).
  const read = withDeclarationsRecovered(withStrayQuotesMasked(source));
  for (const line of read.split(/\r?\n/u)) {
    if (!inString && isSkippedLine(line)) continue;
    const startsInsideString = inString;
    inString = endsInsideString(line, inString);
    const match = startsInsideString ? null : OPTION_LINE_RE.exec(line);
    if (
      match !== null &&
      decodeStringLiteral(match[1]) === "operating_currency"
    )
      currencies.push(decodeStringLiteral(match[2]));
  }
  return currencies;
}

/**
 * Each `option` line of `source`, an option stock's parser reads past an
 * error on its line included (`// option "name_assets" "Activos"`, w31-routine/285).
 */
function scanOptions(source: string): ParsedOption[] {
  const results: ParsedOption[] = [];
  withDeclarationsRecovered(source)
    .split(/\r?\n/u)
    .forEach((line) => {
      const match = OPTION_LINE_RE.exec(line);
      if (!match) return;
      results.push({
        name: decodeStringLiteral(match[1]),
        value: decodeStringLiteral(match[2]),
      });
    });
  return results;
}

export interface DeriveBeancountOptionsInput {
  /** Ledger title as resolved by the WASM engine (`null` when unset). */
  title: string | null;
  /** The snapshot's operating currencies, included files' too (w31-routine/182). */
  operatingCurrencies: string[];
  /**
   * Raw ledger source text. When provided it is scanned for `option` directives
   * to recover overrides the WASM does not surface (`name_*`,
   * `account_current_*`, `account_previous_*`, `account_unrealized_gains`,
   * `conversion_currency`, `render_commas`). When omitted, platform defaults
   * are used for those fields.
   */
  source?: string;
}

/**
 * The options only the period clamp reads (`summarize.clamp_opt`): the leaves
 * of the previous-earnings and previous-balances accounts, and the currency a
 * conversion leg is priced in. The public options DTO leaves them out, as
 * fava-slim's does.
 */
interface ClampOnlyOptions {
  account_previous_earnings: string;
  account_previous_balances: string;
  conversion_currency: string;
}

/**
 * The ledger's options as Beancount resolves them from its `option` lines:
 * the public DTO and private options for the period clamp and balance sheet.
 */
function resolveOptions(input: DeriveBeancountOptionsInput): {
  options: BeancountOptionsPublic;
  clamp: ClampOnlyOptions;
  unrealizedAccount?: string;
} {
  const result: BeancountOptionsPublic = {
    title: input.title ?? DEFAULTS.title,
    name_assets: DEFAULTS.name_assets,
    name_liabilities: DEFAULTS.name_liabilities,
    name_equity: DEFAULTS.name_equity,
    name_income: DEFAULTS.name_income,
    name_expenses: DEFAULTS.name_expenses,
    account_current_conversions: DEFAULTS.account_current_conversions,
    account_current_earnings: DEFAULTS.account_current_earnings,
    render_commas: DEFAULTS.render_commas,
    operating_currency: [...input.operatingCurrencies],
  };
  const clamp: ClampOnlyOptions = {
    account_previous_earnings: DEFAULTS.account_previous_earnings,
    account_previous_balances: DEFAULTS.account_previous_balances,
    conversion_currency: DEFAULTS.conversion_currency,
  };
  let unrealizedAccount: string | undefined;

  if (input.source === undefined) return { options: result, clamp };

  // Setters keyed by option name, each strongly typed to the target field.
  // A root-account setter validates with `is_valid_root`; a leaf setter with
  // `is_valid_leaf`; both leave the default in place on an invalid value
  // (matching Beancount, which emits a load error and keeps the default).
  const setRoot =
    (
      field:
        | "name_assets"
        | "name_liabilities"
        | "name_equity"
        | "name_income"
        | "name_expenses",
    ) =>
    (value: string): void => {
      if (isValidRootAccount(value)) result[field] = value;
    };
  const setLeaf =
    (field: "account_current_conversions" | "account_current_earnings") =>
    (value: string): void => {
      if (isValidLeafAccount(value)) result[field] = value;
    };
  const setPreviousLeaf =
    (field: "account_previous_earnings" | "account_previous_balances") =>
    (value: string): void => {
      if (isValidLeafAccount(value)) clamp[field] = value;
    };

  const setters: Record<string, (value: string) => void> = {
    name_assets: setRoot("name_assets"),
    name_liabilities: setRoot("name_liabilities"),
    name_equity: setRoot("name_equity"),
    name_income: setRoot("name_income"),
    name_expenses: setRoot("name_expenses"),
    account_current_conversions: setLeaf("account_current_conversions"),
    account_current_earnings: setLeaf("account_current_earnings"),
    account_previous_earnings: setPreviousLeaf("account_previous_earnings"),
    account_previous_balances: setPreviousLeaf("account_previous_balances"),
    account_unrealized_gains: (value: string): void => {
      if (isValidLeafAccount(value)) unrealizedAccount = value;
    },
    render_commas: (value: string): void => {
      result.render_commas = parseBoolean(value);
    },
    // Stock declares this option without a converter, so any value is taken
    // as written; the engine reports none either.
    conversion_currency: (value: string): void => {
      clamp.conversion_currency = value;
    },
  };

  // Later `option` directives win over earlier ones (Beancount applies them in
  // source order), so we do not stop at the first match.
  scanOptions(input.source).forEach(({ name, value }) => {
    if (Object.hasOwn(setters, name)) setters[name](value);
  });

  return { options: result, clamp, unrealizedAccount };
}

/**
 * Derive the public `BeancountOptions` DTO for `getLedgerOptions`.
 *
 * Matches fava-slim/Beancount exactly for the common case: default values,
 * plus any valid `option` override present in the source. Invalid overrides are
 * ignored (falling back to the default) exactly as Beancount does — an invalid
 * account name for a `name_*`/`account_current_*` option produces a load error
 * and leaves the default in place.
 */
export function deriveBeancountOptions(
  input: DeriveBeancountOptionsInput,
): BeancountOptionsPublic {
  return resolveOptions(input).options;
}

/** The report/root account names a ledger's `option` directives resolve to. */
export interface ReportAccounts {
  /**
   * The five `name_*` root-account names, for selecting which postings a report
   * sums (`Assets`/`Liabilities`/`Equity`/`Income`/`Expenses` by default, but
   * e.g. `option "name_assets" "Actif"` renames the assets root).
   */
  roots: {
    assets: string;
    liabilities: string;
    equity: string;
    income: string;
    expenses: string;
  };
  /**
   * The account names {@link ClampAccountOptions} used by time-filter
   * summarization and report closing: income-statement roots and the derived
   * equity targets, each `<name_equity>:<leaf>`.
   */
  clamp: ClampAccountOptions;
  /** Explicit Beancount `account_unrealized_gains` leaf, if valid. */
  unrealizedAccount?: string;
}

/**
 * Resolve a ledger's report root-account names (and the derived clamp account
 * names) from its `option` directives, so reports and the `time`-filter clamp
 * honor `option "name_assets" "Actif"` / `option "name_equity" "Capital"` etc.
 * instead of assuming the beancount defaults.
 *
 * The synthetic-entry equity accounts are `<name_equity>` joined with the
 * ledger's `account_current_earnings`, `account_previous_earnings`,
 * `account_previous_balances` and `account_current_conversions` leaves, and
 * conversion legs are priced in its `conversion_currency`, as stock's
 * `clamp_opt` reads them (`options.get_previous_accounts` /
 * `get_current_accounts`), so a time-filtered report books the period's
 * opening summaries and earlier earnings where `bea` and Fava do (w31-routine/186).
 */
export function deriveReportAccounts(input: {
  source: string | undefined;
  operatingCurrencies: string[];
  title?: string | null;
}): ReportAccounts {
  const {
    options: opts,
    clamp,
    unrealizedAccount,
  } = resolveOptions({
    source: input.source,
    operatingCurrencies: input.operatingCurrencies,
    title: input.title ?? null,
  });
  const equity = opts.name_equity;
  return {
    roots: {
      assets: opts.name_assets,
      liabilities: opts.name_liabilities,
      equity,
      income: opts.name_income,
      expenses: opts.name_expenses,
    },
    clamp: {
      nameIncome: opts.name_income,
      nameExpenses: opts.name_expenses,
      accountCurrentEarnings: `${equity}:${opts.account_current_earnings}`,
      accountPreviousEarnings: `${equity}:${clamp.account_previous_earnings}`,
      accountPreviousBalances: `${equity}:${clamp.account_previous_balances}`,
      accountCurrentConversions: `${equity}:${opts.account_current_conversions}`,
      conversionCurrency: clamp.conversion_currency,
    },
    unrealizedAccount,
  };
}

const quoted = (text: string) =>
  `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/**
 * The `option` lines that decide whether the ledger's transactions balance
 * and book, for each one its entry point sets away from Beancount's default:
 * `booking_method` (the last valid name wins, an unknown one is refused and
 * changes nothing), one `inferred_tolerance_default` per currency (`*`
 * included), `tolerance_multiplier` (under stock 3.2.3's name, whichever
 * spelling set it) and `infer_tolerance_from_cost`. A text that holds the
 * ledger's transactions without them re-checks against the defaults: a
 * transaction balanced within the ledger's tolerance reads unbalanced, and a
 * reduction booked `NONE` reads as a lot match that fails (w31-routine/175). The CLI's
 * export writes the same options (w5/474).
 */
export function validityOptionLines(source: string | undefined): string[] {
  if (source === undefined) return [];
  const lines: string[] = [];
  const option = (name: string, value: string) =>
    lines.push(`option "${name}" ${quoted(value)}`);
  let booking = "STRICT";
  for (const { name, value } of scanOptions(source)) {
    if (name === "booking_method" && BOOKING_METHODS.has(value)) {
      booking = value;
    }
  }
  if (booking !== "STRICT") option("booking_method", booking);
  for (const [currency, tolerance] of scanInferredToleranceDefaults([source])) {
    option("inferred_tolerance_default", `${currency}:${tolerance.toFixed()}`);
  }
  const multiplier = scanToleranceMultiplier([source]);
  if (!multiplier.isEqualTo(DEFAULT_TOLERANCE_MULTIPLIER)) {
    option("tolerance_multiplier", multiplier.toFixed());
  }
  if (scanInferToleranceFromCost([source])) {
    option("infer_tolerance_from_cost", "TRUE");
  }
  return lines;
}
