import type { BeancountError, FileMap } from "@rustledger/wasm";
import { scanDirectives } from "./plugins/collect-plugins";
import { loadedFiles } from "./source-slice";

/**
 * Stock's errors for the `option` lines of an included file (w31-routine/335).
 *
 * Stock parses each file with its own `Builder`, whose `option()`
 * (`beancount/parser/grammar.py`, 3.2.3) checks every option line it reads,
 * in every file, though the loader keeps only the entry point's options (and
 * every file's `operating_currency`). The engine is handed an included file
 * without its option lines (`neutralizeIncludedOptionsAndPlugins`), since it
 * would apply them to the whole ledger, so it never checked one: an unknown
 * name, a read-only one, a value stock's converter refuses and a deprecated
 * one all read clean there. This reports each at its line, in stock's words,
 * with the code the engine gives the same error in the entry point.
 *
 * The rest of `option()`'s errors in an included file are reported where the
 * option is read for that file: a `name_*` or leaf account value
 * (`stock-account-names.ts`, w31-routine/251), a `booking_method`
 * (`stock-booking-methods.ts`, w31-routine/246), and text after the value, which is
 * a syntax error (`stockSyntaxErrors`, w31-routine/184). The entry point's options
 * are the engine's to check.
 */

/** Every name stock's `Builder` takes (`options.OPTIONS`, 3.2.3). */
const STOCK_OPTIONS: ReadonlySet<string> = new Set([
  "filename",
  "include",
  "input_hash",
  "dcontext",
  "commodities",
  "plugin",
  "title",
  "name_assets",
  "name_liabilities",
  "name_equity",
  "name_income",
  "name_expenses",
  "account_previous_balances",
  "account_previous_earnings",
  "account_previous_conversions",
  "account_current_earnings",
  "account_current_conversions",
  "account_unrealized_gains",
  "account_rounding",
  "conversion_currency",
  "display_precision",
  "inferred_tolerance_default",
  "tolerance_multiplier",
  "inferred_tolerance_multiplier",
  "infer_tolerance_from_cost",
  "documents",
  "operating_currency",
  "render_commas",
  "plugin_processing_mode",
  "long_string_maxlines",
  "booking_method",
  "allow_pipe_separator",
  "allow_deprecated_none_for_tags_and_links",
  "use_precise_interpolation",
  "insert_pythonpath",
]);

/** `options.READ_ONLY_OPTIONS`. */
const READ_ONLY: ReadonlySet<string> = new Set(["filename", "plugin"]);

/** Each deprecated option's notice, and the name it is renamed to. */
const DEPRECATED: Readonly<
  Record<string, { message: string; alias?: string }>
> = {
  inferred_tolerance_multiplier: {
    message: "Renamed to 'tolerance_multiplier'.",
    alias: "tolerance_multiplier",
  },
  allow_pipe_separator: {
    message:
      "Allowing pipe separator temporarily; this will go away eventually.",
  },
  allow_deprecated_none_for_tags_and_links: {
    message: "Allowing None for tags and link will go away eventually.",
  },
};

/** Python's `str.isspace()` characters, which `Decimal()` strips at each end. */
const PY_SPACE =
  "\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const PY_STRIP_RE = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, "gu");
const DIGIT_RE = /\p{Nd}/u;
/** `Decimal()`'s numeric string, once every digit is ASCII. */
const DECIMAL_RE =
  /^[+-]?(?:inf(?:inity)?|s?nan\d*|(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?)$/iu;
/** libmpdec's `MAX_EMAX` and `MIN_ETINY`, which bound an exact conversion. */
const MAX_EMAX = BigInt("999999999999999999");
const MIN_ETINY = BigInt("-1999999999999999997");

/**
 * A decimal digit's value. Unicode encodes each script's digits as runs of
 * ten from zero, so it is the distance from where its run starts, modulo ten.
 */
function digitValue(char: string): number {
  let start = char.codePointAt(0)!;
  while (start > 0 && DIGIT_RE.test(String.fromCodePoint(start - 1))) {
    start -= 1;
  }
  return (char.codePointAt(0)! - start) % 10;
}

/**
 * `D(text)` from `beancount.core.number`: its `ValueError`, or `null` when it
 * converts. `D` takes `""` as zero and drops commas and spaces; Python's
 * `Decimal()` then strips whitespace at each end, ignores underscores and
 * reads any script's digits, and refuses an exponent its context cannot hold
 * exactly with `InvalidOperation` rather than `ConversionSyntax`.
 */
function decimalError(text: string): string | null {
  if (text === "") return null;
  const failed = (signal: string) =>
    `Impossible to create Decimal instance from ${text}: [<class 'decimal.${signal}'>]`;
  let ascii = "";
  for (const char of text
    .replace(/[, ]/gu, "")
    .replace(PY_STRIP_RE, "")
    .replaceAll("_", "")) {
    if (DIGIT_RE.test(char)) ascii += String(digitValue(char));
    else if (char.charCodeAt(0) < 0x80) ascii += char;
    else return failed("ConversionSyntax");
  }
  const match = DECIMAL_RE.exec(ascii);
  if (match === null) return failed("ConversionSyntax");
  const [, whole, fraction, bare, exponent] = match;
  if (whole === undefined && bare === undefined) return null;
  const digits = `${whole ?? ""}${fraction ?? bare ?? ""}`;
  const exp = BigInt(exponent ?? 0) - BigInt((fraction ?? bare ?? "").length);
  const significant = digits.replace(/^0+/u, "").length;
  const adjusted = exp + BigInt(Math.max(significant - 1, 0));
  return adjusted > MAX_EMAX || exp < MIN_ETINY
    ? failed("InvalidOperation")
    : null;
}

/** `options_validate_tolerance_map`: `<currency>:<number>`. */
function toleranceMapError(value: string): string | null {
  const match = /^([^\n]*):([\p{Nd}.]+)/u.exec(value);
  return match === null ? `Invalid value '${value}'` : decimalError(match[2]!);
}

/**
 * The converters `option()` runs that can refuse a value, but the ones whose
 * errors are reported elsewhere (see the file comment). The booleans' never
 * refuses one.
 */
const CONVERTERS: Readonly<Record<string, (value: string) => string | null>> = {
  display_precision: toleranceMapError,
  inferred_tolerance_default: toleranceMapError,
  tolerance_multiplier: decimalError,
  plugin_processing_mode: (value) =>
    value === "raw" || value === "default" ? null : `Invalid value '${value}'`,
};

/** What stock's `option()` reports for one line, in order, with codes. */
function optionErrors(
  name: string,
  value: string,
): { code: string; message: string }[] {
  if (!STOCK_OPTIONS.has(name)) {
    return [{ code: "E7001", message: `Invalid option: '${name}'` }];
  }
  if (READ_ONLY.has(name)) {
    return [{ code: "E7005", message: `Option '${name}' may not be set` }];
  }
  const found: { code: string; message: string }[] = [];
  const deprecated = DEPRECATED[name];
  if (deprecated !== undefined) {
    found.push({ code: "E7004", message: deprecated.message });
  }
  const key = deprecated?.alias ?? name;
  const refused = CONVERTERS[key]?.(value);
  if (refused !== undefined && refused !== null) {
    found.push({
      code: "E7002",
      message: `Error for option '${key}': ${refused}`,
    });
  }
  return found;
}

/**
 * `errors` with stock's for each `option` line of every file the entry point
 * includes (see the file comment), at the line of its keyword.
 */
export function withIncludedOptionErrors(
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const found: BeancountError[] = [];
  for (const file of loadedFiles(files, entryPoint)) {
    const source = files[file]!;
    if (file === entryPoint || !source.includes("option")) continue;
    for (const { name, value, line } of scanDirectives(source).options) {
      for (const { code, message } of optionErrors(name, value)) {
        found.push({
          message,
          code,
          phase: "parse",
          hint: null,
          file,
          line,
          column: 1,
          end_line: null,
          end_column: null,
          severity: "error",
        });
      }
    }
  }
  return found.length === 0 ? [...errors] : [...errors, ...found];
}
