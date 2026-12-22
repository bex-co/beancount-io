import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import type { FavaOptionsPublic } from "@/foundation/ledger-api-types";
import { readCrossFileSource } from "./cross-file-order";
import { optionValue, unescapeStringLiteral } from "./custom-strings";
import { parseFyeString, type FiscalYearEndOption } from "./fiscal-year";
import { patternRefusal } from "./pattern-complexity";
import {
  PythonPatternError,
  translatePythonPattern,
  UnsupportedPatternError,
} from "./python-pattern";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { loadedFiles, probeBlocks } from "./source-slice";
import { withStockLines } from "./stock-lines";

export type { FiscalYearEndOption } from "./fiscal-year";

/**
 * Fava's ledger options, parsed from `Custom` directives — a port of fava-slim's
 * `fava/core/fava_options.py` (`FavaOptions` + `parse_options`) for the
 * rustledger snapshot, mapped to the `FavaOptionsPublic` DTO the
 * `getLedgerFavaOptions` endpoint returns (`reports.py` -> `ledger.fava_options`).
 *
 * Options are declared in the ledger source as::
 *
 *   2016-04-01 custom "fava-option" "currency-column" "80"
 *
 * The custom `type` MUST be exactly `"fava-option"` — any other custom directive
 * (`beancountio-option`, `budget`, …) is ignored. The first positional value is
 * the option key (hyphens normalized to underscores), the second its value.
 *
 * Matching Python exactly (`parse_option_custom_entry`):
 *   - `key = str(entry.values[0].value).replace("-", "_")`.
 *   - Unknown keys raise `UnknownOptionError`; `parse_options` catches it and
 *     records an error. The endpoint returns only the options, so the field stays
 *     at its default and the error is dropped.
 *   - A missing second value yields the empty string `""`
 *     (`entry.values[1].value if len(entry.values) > 1 else ""`).
 *   - A second value that is not a Python `str` raises
 *     `NotAStringOptionError` -> the field keeps its default. A quoted string
 *     and an account are `str` to Beancount; a number (`80`, `12.5`), a date,
 *     an amount and a bool are not, so `"currency-column" 80` leaves the
 *     column at 61 (w31-routine/427). See {@link optionValue}.
 *   - Duplicate keys: last one wins (sequential `setattr`).
 *   - A `fava-option` custom with no positional values raises
 *     `MissingOptionError` -> no option is set.
 *
 * Per-type coercion mirrors `parse_option_custom_entry`:
 *   - BOOL_OPTS: `value.lower() == "true"`.
 *   - INT_OPTS: `int(value)`; a value that is not a valid Python `int` literal
 *     raises `ValueError` -> field kept at default.
 *   - TUPLE_OPTS (`conversion_currencies`): `tuple(value.strip().split(" "))`.
 *   - STR_OPTS: assigned as-is.
 *   - `fiscal_year_end`: `parse_fye_string` (`MM-DD`, month 1–24); an
 *     invalid value raises `InvalidFiscalYearEndOptionError` -> default
 *     `12-31` kept. That error, and the unknown-option error of a near miss
 *     of the name, are the ledger's errors: see
 *     {@link fiscalYearEndOptionErrors} and {@link ledgerFiscalYearEnd}.
 *   - `language`/`locale`: assigned as-is, as fava-slim's `set_language` and
 *     `set_locale` do. Fava 1.31 also refuses a locale babel does not know;
 *     no client reads either option, so that check is not ported.
 *   - `collapse_pattern`: appended when Python's `re.compile` compiles it
 *     (`NotARegularExpressionError` otherwise, w31-routine/427); the endpoint
 *     returns the raw pattern strings. Fava has no limit on them; here one too
 *     complex to match ({@link tooComplexToCollapse}) is dropped, and only the
 *     first {@link MAX_COLLAPSE_PATTERNS} entries are read.
 *
 * NOTE ON NON-PUBLIC KEYS: `FavaOptions` also defines valid keys that
 * `FavaOptionsPublic` does not expose (`default_file`, `default_file`,
 * `import_config`, `import_dirs`, `insert_entry`). They are valid keys but never
 * surface in the returned DTO, so parsing them here is a no-op for the output;
 * see {@link parseFavaOptions} for the residual-behavior note.
 */

const FAVA_CUSTOM_TYPE = "fava-option";

/** Fava's default `FiscalYearEnd` (`END_OF_YEAR = FiscalYearEnd(12, 31)`). */
const DEFAULT_FISCAL_YEAR_END = { month: 12, day: 31 } as const;

/** Boolean option keys (`BOOL_OPTS`) that appear in `FavaOptionsPublic`. */
const BOOL_KEYS = [
  "account_journal_include_children",
  "auto_reload",
  "invert_income_liabilities_equity",
  "show_accounts_with_zero_balance",
  "show_accounts_with_zero_transactions",
  "show_closed_accounts",
  "use_external_editor",
] as const;

type BoolKey = (typeof BOOL_KEYS)[number];

/** Integer option keys (`INT_OPTS`) that appear in `FavaOptionsPublic`. */
const INT_KEYS = [
  "currency_column",
  "indent",
  "sidebar_show_queries",
  "upcoming_events",
  "uptodate_indicator_grey_lookback_days",
] as const;

type IntKey = (typeof INT_KEYS)[number];

/** String option keys (`STR_OPTS`) that appear in `FavaOptionsPublic`. */
const STR_KEYS = ["default_page", "unrealized"] as const;

type StrKey = (typeof STR_KEYS)[number];

const BOOL_KEY_SET: ReadonlySet<string> = new Set(BOOL_KEYS);
const INT_KEY_SET: ReadonlySet<string> = new Set(INT_KEYS);
const STR_KEY_SET: ReadonlySet<string> = new Set(STR_KEYS);

/**
 * Render a `FiscalYearEnd` back to the `MM-DD` string the date/time filter
 * ({@link "./directive-filter".FilterOptions.fiscalYearEnd}) consumes — so a
 * ledger's `custom "fava-option" "fiscal-year-end" "06-30"` actually reaches
 * `time`/`fyXXXX` parsing instead of silently defaulting to `12-31`. Round-trips
 * through the same `MM-DD` convention `parse_fye_string` uses on both ends.
 */
export function formatFiscalYearEnd(fye: {
  month: number;
  day: number;
}): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(fye.month)}-${pad(fye.day)}`;
}

/** Fresh copy of Fava's default `FavaOptions`, projected onto `FavaOptionsPublic`. */
function defaultFavaOptions(unrealized: string): FavaOptionsPublic {
  return {
    account_journal_include_children: true,
    auto_reload: false,
    collapse_pattern: [],
    conversion_currencies: [],
    currency_column: 61,
    default_page: "income_statement/",
    fiscal_year_end: { ...DEFAULT_FISCAL_YEAR_END },
    indent: 2,
    invert_income_liabilities_equity: false,
    language: null,
    locale: null,
    show_accounts_with_zero_balance: true,
    show_accounts_with_zero_transactions: true,
    show_closed_accounts: false,
    sidebar_show_queries: 5,
    unrealized,
    upcoming_events: 7,
    uptodate_indicator_grey_lookback_days: 60,
    use_external_editor: false,
  };
}

/**
 * Port of `int(value)` for the subset of literals Beancount/Python accepts here.
 * Python's `int(str)` accepts an optional sign, surrounding whitespace, and
 * (since 3.6) single underscores between digits; anything else raises
 * `ValueError`. Returns `null` when Python would raise, so the caller keeps the
 * field at its default (mirroring `parse_options` swallowing the `ValueError`).
 */
function parsePythonInt(value: string): number | null {
  const trimmed = value.trim();
  // Python: leading `+`/`-`, decimal digits, optional single `_` separators
  // (never leading/trailing/doubled). No decimal point, no exponent.
  if (!/^[+-]?\d+(?:_\d+)*$/.test(trimmed)) return null;
  const parsed = Number(trimmed.replace(/_/g, ""));
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export type CustomDirective = Extract<DirectiveJson, { type: "custom" }>;

/**
 * Whether Python's `re.compile(pattern)` compiles `pattern`, as Fava's
 * `set_collapse_pattern` needs; it raises `NotARegularExpressionError`
 * otherwise and the pattern is dropped. Read with `python-pattern.ts`,
 * Python 3.12's own parser ported, not with `new RegExp`: the dialects
 * differ, so `(?P<name>…)` and `(?i)` compile in Python and not in
 * JavaScript, and `(?<=a+)` and `\p{L}` the other way round. A construct
 * Python compiles that the port cannot write for JavaScript (a possessive
 * repeat) still compiles. Nesting deeper than the port's stack is refused:
 * Python's parser runs out of recursion long before (w31-routine/427).
 */
function compilesInPython(pattern: string): boolean {
  try {
    translatePythonPattern(pattern, { ignoreCase: false });
  } catch (error) {
    if (error instanceof UnsupportedPatternError) return true;
    if (error instanceof PythonPatternError || error instanceof RangeError) {
      return false;
    }
    throw error;
  }
  return true;
}

/** The most `collapse-pattern` entries read from one ledger. */
const MAX_COLLAPSE_PATTERNS = 32;

/**
 * Whether the dashboard, which matches the pattern against account names in
 * JavaScript, would find it too complex to run. It matches the pattern with
 * Fava's idiom for a depth, `.*:.*:.*`, written as `[^:]*:[^:]*:.*`: the same
 * accounts, read one way only. Keep the rewrite equal to the one in
 * `dashboard/src/features/reports/balance-sheet/collapsed-accounts.ts`. A
 * pattern JavaScript cannot compile is no cost: the dashboard skips it.
 */
function tooComplexToCollapse(pattern: string): boolean {
  const matched = pattern.includes("[")
    ? pattern
    : pattern.replace(/(?<!\\)\.\*:(?=\.\*)/gu, "[^:]*:");
  try {
    new RegExp(matched);
  } catch {
    return false;
  }
  return patternRefusal(matched, "", pattern) !== undefined;
}

/**
 * Parse Fava's ledger options out of a parsed rustledger snapshot. Scans every
 * `Custom` directive whose type is `"fava-option"` and produces the
 * `FavaOptionsPublic` DTO the `getLedgerFavaOptions` endpoint returns.
 *
 * @param directives - The full directive list from a rustledger parse
 *   (`getDirectives()` / `parseLedgerFiles(...).directives`). Non-custom and
 *   non-fava directives are ignored.
 * @param defaultUnrealized - The fallback when no legacy `unrealized` option is
 *   present. Reports use Beancount's default. The options endpoint uses Fava's.
 *
 * Residual behavior vs. Python: `parse_options` collects `OptionError`s (unknown
 * key, non-string value, bad int, bad regex, bad FYE) that the
 * `getLedgerFavaOptions` endpoint discards — it only returns the options. This
 * function likewise drops those errors and leaves each affected field at its
 * default (a refused `collapse_pattern` adds no pattern), so every reader —
 * the `fava-options` read on MCP, REST and GraphQL, the column and indent of
 * every structured write, the account journal's default — sees the options
 * Fava 1.31 applies. Valid-but-non-public keys (`default_file`, `import_config`,
 * `import_dirs`, `insert_entry`) never appear in `FavaOptionsPublic`, so they are
 * accepted as known keys (no error) but have no effect on the output.
 */
export function parseFavaOptions(
  directives: DirectiveJson[],
  defaultUnrealized = "Unrealized",
): FavaOptionsPublic {
  const options = defaultFavaOptions(defaultUnrealized);
  let collapsePatterns = 0;

  directives.forEach((directive) => {
    if (directive.type !== "custom") return;
    if (directive.custom_type !== FAVA_CUSTOM_TYPE) return;

    const values = directive.values ?? [];
    // Python: `if not entry.values: raise MissingOptionError` — a fava custom
    // with no positional values is an error, so no option is set.
    if (values.length === 0) return;

    // Python: `str(entry.values[0].value).replace("-", "_")`.
    const key = String(values[0].value).replace(/-/g, "_");

    // Python: `entry.values[1].value if len(entry.values) > 1 else ""`, then
    // `if not isinstance(value, str): raise NotAStringOptionError`.
    const rawValue = optionValue(directive);
    if (rawValue === undefined) return;

    if (key === "collapse_pattern") {
      // Python compiles the regex then appends it, and the endpoint returns
      // the raw pattern strings (`[p.pattern for p in ...]`). A pattern
      // Python cannot compile raises `NotARegularExpressionError`.
      collapsePatterns += 1;
      if (
        collapsePatterns <= MAX_COLLAPSE_PATTERNS &&
        compilesInPython(rawValue) &&
        !tooComplexToCollapse(rawValue)
      ) {
        options.collapse_pattern.push(rawValue);
      }
      return;
    }

    if (key === "fiscal_year_end") {
      const fye = parseFyeString(rawValue);
      // Invalid -> Python raises InvalidFiscalYearEndOptionError; keep default.
      if (fye) options.fiscal_year_end = fye;
      return;
    }

    if (key === "language") {
      options.language = rawValue;
      return;
    }

    if (key === "locale") {
      options.locale = rawValue;
      return;
    }

    if (key === "conversion_currencies") {
      // Python (TUPLE_OPTS): `tuple(value.strip().split(" "))`.
      options.conversion_currencies = rawValue.trim().split(" ");
      return;
    }

    if (STR_KEY_SET.has(key)) {
      options[key as StrKey] = rawValue;
      return;
    }

    if (BOOL_KEY_SET.has(key)) {
      // Python (BOOL_OPTS): `value.lower() == "true"`.
      options[key as BoolKey] = rawValue.toLowerCase() === "true";
      return;
    }

    if (INT_KEY_SET.has(key)) {
      // Python (INT_OPTS): `int(value)`; a ValueError keeps the default.
      const parsed = parsePythonInt(rawValue);
      if (parsed !== null) options[key as IntKey] = parsed;
      return;
    }

    // Any remaining key is either a valid-but-non-public FavaOption
    // (`default_file`, `import_config`, `import_dirs`, `insert_entry`) or an
    // unknown key (Python: UnknownOptionError). Neither affects the returned
    // public DTO, so this is a no-op.
  });

  return options;
}

/** Fava 1.31's `All_OPTS`: every option name `parse_options` knows. */
const FAVA_OPTION_NAMES: ReadonlySet<string> = new Set([
  "account_journal_include_children",
  "auto_reload",
  "collapse_pattern",
  "conversion_currencies",
  "currency_column",
  "default_file",
  "default_page",
  "fiscal_year_end",
  "import_config",
  "import_dirs",
  "indent",
  "insert_entry",
  "invert_gains_losses_colors",
  "invert_income_liabilities_equity",
  "language",
  "locale",
  "show_accounts_with_zero_balance",
  "show_accounts_with_zero_transactions",
  "show_closed_accounts",
  "show_metadata_indicators",
  "sidebar_show_queries",
  "upcoming_events",
  "uptodate_indicator_grey_lookback_days",
  "use_external_editor",
]);

/** The ledger's `fava-option` entries that name an option, in stream order. */
function favaOptionEntries(directives: DirectiveJson[]): CustomDirective[] {
  return directives.filter(
    (directive): directive is CustomDirective =>
      directive.type === "custom" &&
      directive.custom_type === FAVA_CUSTOM_TYPE &&
      (directive.values ?? []).length > 0,
  );
}

/** `str(entry.values[0].value).replace("-", "_")`. */
function optionName(entry: CustomDirective): string {
  return String(entry.values![0].value).replace(/-/g, "_");
}

/**
 * difflib's `SequenceMatcher(None, a, b).ratio()`: twice the characters its
 * matching blocks hold, over both lengths. Each block is the longest common
 * run, the first one found on a tie, and the runs left and right of it are
 * matched the same way.
 */
function sequenceRatio(a: string, b: string): number {
  const matched = (
    alo: number,
    ahi: number,
    blo: number,
    bhi: number,
  ): number => {
    let [besti, bestj, bestsize] = [alo, blo, 0];
    let runs = new Map<number, number>();
    for (let i = alo; i < ahi; i += 1) {
      const next = new Map<number, number>();
      for (let j = blo; j < bhi; j += 1) {
        if (a[i] !== b[j]) continue;
        const size = (runs.get(j - 1) ?? 0) + 1;
        next.set(j, size);
        if (size > bestsize) {
          [besti, bestj, bestsize] = [i - size + 1, j - size + 1, size];
        }
      }
      runs = next;
    }
    if (bestsize === 0) return 0;
    return (
      bestsize +
      matched(alo, besti, blo, bestj) +
      matched(besti + bestsize, ahi, bestj + bestsize, bhi)
    );
  };
  const total = a.length + b.length;
  return total === 0 ? 1 : (2 * matched(0, a.length, 0, b.length)) / total;
}

/**
 * Whether an unknown option name misspells `fiscal-year-end`: `bea`'s rule
 * (w5/807), its letters and digits case-folded (upper then lower case, as
 * `str.casefold` folds `ß` and `ſ`) and a ratio of at least 0.8.
 */
function nearFiscalYearEnd(name: string): boolean {
  const letters = name
    .toUpperCase()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return sequenceRatio(letters, "fiscalyearend") >= 0.8;
}

/**
 * Fava 1.31's `parse_options` error for an entry that declares
 * `fiscal-year-end` and cannot set it, or names an unknown option that
 * misspells it (w31-routine/326); `undefined` for any other entry. Its other errors
 * (other unknown names, other values) are not this one's to report.
 */
function fiscalYearEndOptionError(entry: CustomDirective): string | undefined {
  const name = optionName(entry);
  if (name !== "fiscal_year_end") {
    return FAVA_OPTION_NAMES.has(name) || !nearFiscalYearEnd(name)
      ? undefined
      : `Unknown option \`${name}\``;
  }
  const value = optionValue(entry);
  if (value === undefined) {
    return "Expected string value for option `fiscal_year_end`";
  }
  return parseFyeString(value)
    ? undefined
    : `Invalid 'fiscal_year_end' option: '${value}'.`;
}

/**
 * A `fava-option` header as written: `<date> custom "<type>" "<name>"`
 * (with or without spaces after the date or adjacent to the quoted strings,
 * its type unescaped in {@link locateEntries}, w31-routine/551, w31-routine/568).
 */
const WRITTEN_OPTION = withStockLines(
  new RegExp(
    String.raw`^(${SOURCE_DATE})[ \t\r]*custom[ \t\r]*"((?:[^"\\]|\\.)*)"[ \t\r]*"((?:[^"\\]|\\.)*)"`,
    "u",
  ),
);

/** Where a `custom` entry is written: its file and its header's line. */
type WrittenAt = { file: string; line: number };

/**
 * One way to pair entries with the headers written for them: the key a
 * dated block's text gives (`undefined` for a block that is none of them),
 * and the key an entry gives.
 */
export type CustomEntryKey = {
  written: (header: string) => string | undefined;
  entry: (entry: CustomDirective) => string;
};

/**
 * Where each `custom` entry is written, parallel to `entries` (in stream
 * order): the next dated block of the loaded files with the entry's key,
 * taken in the order Beancount sorts a day's entries, by line and then by
 * load order. The engine's entries carry no source position, so a key holds
 * the date and whatever else tells a day's entries apart. Each of `keys` is
 * tried in turn for the entries and blocks still unpaired, so a precise key
 * can go first and a looser one place what it could not. `undefined` where
 * no block is left.
 */
export function locateCustomEntries(
  entries: readonly CustomDirective[],
  files: FileMap,
  entryPoint: string,
  keys: readonly CustomEntryKey[],
): Array<WrittenAt | undefined> {
  const blocks = loadedFiles(files, entryPoint).flatMap((file) =>
    probeBlocks(readCrossFileSource(files[file] ?? ""))
      .filter((block) => block.isDated)
      .map((block) => ({
        text: block.text,
        at: { file, line: block.startLine + 1 },
      })),
  );
  const located: Array<WrittenAt | undefined> = entries.map(() => undefined);
  const taken = new Set<WrittenAt>();
  for (const key of keys) {
    const written = new Map<string, WrittenAt[]>();
    for (const { text, at } of blocks) {
      const found = taken.has(at) ? undefined : key.written(text);
      if (found === undefined) continue;
      const places = written.get(found) ?? [];
      places.push(at);
      written.set(found, places);
    }
    written.forEach((places) =>
      places.sort((left, right) => left.line - right.line),
    );
    entries.forEach((entry, index) => {
      if (located[index] !== undefined) return;
      const at = written.get(key.entry(entry))?.shift();
      if (at === undefined) return;
      located[index] = at;
      taken.add(at);
    });
  }
  return located;
}

/**
 * Where each entry is written, parallel to `entries` (the ledger's
 * `fava-option` entries, in stream order): the header of the same date and
 * option name.
 */
function locateEntries(
  entries: CustomDirective[],
  files: FileMap,
  entryPoint: string,
): Array<WrittenAt | undefined> {
  return locateCustomEntries(entries, files, entryPoint, [
    {
      written: (text) => {
        const header = WRITTEN_OPTION.exec(text);
        if (header === null) return undefined;
        if (unescapeStringLiteral(header[2]!) !== FAVA_CUSTOM_TYPE)
          return undefined;
        const name = unescapeStringLiteral(header[3]!).replace(/-/g, "_");
        return `${sourceDateOf(header[1]!)}\u0000${name}`;
      },
      entry: (entry) => `${entry.date}\u0000${optionName(entry)}`,
    },
  ]);
}

const OPTION_ERROR_PREFIX = "Failed to parse fava-option entry: ";

/**
 * The `fiscal-year-end` errors Fava 1.31 lists among the ledger's (its
 * `fava_options_errors`): `Failed to parse fava-option entry: Invalid
 * 'fiscal_year_end' option: '06-31'.` at the line of each declaration that
 * does not parse, and ``Unknown option `fiscal_year_ends` `` at a near miss
 * of the name. Stock `bean-check` reads no custom value, so hosted said
 * nothing while `FY2026` reported calendar 2026 (w31-routine/326).
 */
export function fiscalYearEndOptionErrors(
  directives: DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const entries = favaOptionEntries(directives);
  const faults = entries.map(fiscalYearEndOptionError);
  if (faults.every((fault) => fault === undefined)) return [];
  const places = locateEntries(entries, files, entryPoint);
  return faults.flatMap((fault, index) => {
    if (fault === undefined) return [];
    const at = places[index];
    return [
      {
        message: `${OPTION_ERROR_PREFIX}${fault}`,
        code: "FAVA_OPTION",
        phase: "validate",
        hint: null,
        file: at?.file ?? null,
        line: at?.line ?? null,
        column: at === undefined ? null : 1,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ];
  });
}

/**
 * The ledger's `fiscal-year-end` as the fiscal periods read it, `bea`'s rule
 * (`fiscal_year_end_refusal`): the last declaration's year end as `MM-DD`,
 * or why it cannot be read. A readable earlier line does not stand in for an
 * unreadable last one, where Fava keeps the last valid value. With no
 * declaration, a near miss of the name is read as one that failed; with
 * neither, the year is the calendar year.
 */
export function ledgerFiscalYearEnd(
  directives: DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): FiscalYearEndOption {
  const entries = favaOptionEntries(directives);
  const declared = entries.filter(
    (entry) => optionName(entry) === "fiscal_year_end",
  );
  const faults = (declared.length > 0 ? declared.slice(-1) : entries).flatMap(
    (entry) => {
      const fault = fiscalYearEndOptionError(entry);
      return fault === undefined ? [] : [{ entry, fault }];
    },
  );
  if (faults.length === 0) {
    return formatFiscalYearEnd(parseFavaOptions(directives).fiscal_year_end);
  }
  const places = locateEntries(entries, files, entryPoint);
  const reasons = faults.map(({ entry, fault }) => {
    const at = places[entries.indexOf(entry)];
    const where = at === undefined ? "" : `${at.file}:${at.line}: `;
    const reason = `${where}${OPTION_ERROR_PREFIX}${fault}`;
    // Without a declaration, each fault is an unknown name.
    return declared.length > 0
      ? reason
      : `${reason}. It looks like fiscal-year-end.`;
  });
  return {
    problem: declared.length > 0 ? "is invalid" : "looks misspelled",
    reasons,
  };
}
