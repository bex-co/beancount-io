import BigNumber from "bignumber.js";
import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  divideWithPythonDecimalContext,
  roundWithPythonDecimalContext,
} from "./decimal-context";
import { isSkippedLine } from "./parseable-files";
import { beancountPluginRuns } from "./plugins/collect-plugins";
import { STOCK_ACCOUNT } from "./posting-syntax-errors";
import { SOURCE_DATE } from "./source-date";
import { endsInsideString } from "./source-slice";
import { withStockLines } from "./stock-lines";
import { withStrayQuotesMasked } from "./stray-quotes";

/**
 * A transaction's first line: a date, optional horizontal whitespace
 * (including stray `\r`, w31-routine/347), then `txn` or a flag (`*`, `!`,
 * `&`, `#`, `?`, `%`, or any uppercase ASCII letter `[A-Z]`; w31-routine/606).
 */
const TRANSACTION_HEADER = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*(?:(?:txn|[*!&#?%])(?=[ \t\r"^;|]|#[A-Za-z0-9_/.-]|$)|[A-Z](?=[ \t]|$))`,
  "u",
);
/**
 * An indented posting line: an optional flag (`*`, `!`, `&`, `?`, `%`, `#`
 * not starting a tag, or any uppercase ASCII letter `[A-Z]` followed by
 * horizontal whitespace), then an account (w31-routine/606).
 */
const POSTING_LINE = new RegExp(
  String.raw`^[ \t]+(?:[*!&?%][ \t\r]*|#(?![A-Za-z0-9_/.-])[ \t\r]*|[A-Z][ \t]+)?${STOCK_ACCOUNT}`,
  "u",
);
/**
 * An indented `closing` metadata line: the key, then its value as written,
 * a comment holding U+2028 or U+2029 included (w31-routine/402).
 */
const CLOSING_LINE = withStockLines(/^([ \t]+closing:)(.*)$/u);
/** One string value on its line, then only space or a comment. */
const STRING_VALUE = withStockLines(
  /^[ \t]*"((?:[^"\\]|\\.)*)"[ \t]*(?:;.*)?$/u,
);
/** A trailing comment. */
const COMMENT = withStockLines(/;.*$/u);
/** Only space or a comment. */
const NOTHING_LIVE = withStockLines(/^[ \t]*(?:;.*)?$/u);
const DATE_VALUE = new RegExp(`^${SOURCE_DATE}$`, "u");
const TAG_VALUE = /^#[A-Za-z0-9\-_/.]+$/u;
const ACCOUNT_VALUE =
  /^[A-Z\P{ASCII}][A-Za-z0-9\-\P{ASCII}]*(?::[A-Z0-9\P{ASCII}][A-Za-z0-9\-\P{ASCII}]*)+$/u;
/** A currency as Beancount's lexer reads one. */
export const CURRENCY = String.raw`\/?[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?`;
const CURRENCY_VALUE = new RegExp(`^${CURRENCY}$`, "u");
const AMOUNT_VALUE = withStockLines(
  new RegExp(`^(.*?)[ \\t]*${CURRENCY}$`, "u"),
);
/** A number as Beancount lexes it: `5`, `1,000.50`, `5.`. */
const NUMBER_TOKEN = /^(?:\d[\d,]*\d|\d)(?:\.\d*)?/u;
const DATE_TOKEN = new RegExp(`^${SOURCE_DATE}`, "u");

/**
 * The value of a number expression as Beancount's grammar reads one
 * (`1,000`, `-5`, `(2-2)`, `1/3`), each operation under Python's 28-digit
 * decimal context, or `undefined` when `text` is not one or divides by zero.
 */
export function numberValue(text: string): BigNumber | undefined {
  let rest = text.trim();
  const skip = () => {
    rest = rest.trimStart();
  };
  const factor = (): BigNumber | undefined => {
    skip();
    const next = rest[0];
    if (next === "-" || next === "+") {
      rest = rest.slice(1);
      const operand = factor();
      return next === "-" ? operand?.negated() : operand;
    }
    if (next === "(") {
      rest = rest.slice(1);
      const inner = sum();
      skip();
      if (inner === undefined || rest[0] !== ")") return undefined;
      rest = rest.slice(1);
      return inner;
    }
    const number = NUMBER_TOKEN.exec(rest);
    if (number === null || DATE_TOKEN.test(rest)) return undefined;
    rest = rest.slice(number[0].length);
    return new BigNumber(number[0].replace(/,/gu, ""));
  };
  const product = (): BigNumber | undefined => {
    let value = factor();
    for (skip(); value !== undefined && /^[*/]/u.test(rest); skip()) {
      const operator = rest[0];
      rest = rest.slice(1);
      const operand = factor();
      if (operand === undefined || (operator === "/" && operand.isZero())) {
        return undefined;
      }
      value =
        operator === "*"
          ? roundWithPythonDecimalContext(value.times(operand))
          : divideWithPythonDecimalContext(value, operand);
    }
    return value;
  };
  const sum = (): BigNumber | undefined => {
    let value = product();
    for (skip(); value !== undefined && /^[+-]/u.test(rest); skip()) {
      const operator = rest[0];
      rest = rest.slice(1);
      const operand = product();
      if (operand === undefined) return undefined;
      value = roundWithPythonDecimalContext(
        operator === "+" ? value.plus(operand) : value.minus(operand),
      );
    }
    return value;
  };
  const value = sum();
  return value !== undefined && rest.trim() === "" ? value : undefined;
}

/**
 * Whether Python reads the single-line metadata value written after
 * `closing:` as true, as `check_closing`'s `posting.meta.get("closing")`
 * does: a non-empty string, a date, an account, a currency or a tag, `TRUE`,
 * a number or amount that is not zero. `FALSE`, `NULL`, no value, `""` and a
 * zero are false. `undefined` for text that is no value Beancount reads.
 */
function truthy(written: string): boolean | undefined {
  const string = STRING_VALUE.exec(written);
  if (string !== null) return string[1] !== "";
  if (written.includes('"')) return undefined;
  const value = written.replace(COMMENT, "").trim();
  if (value === "" || value === "FALSE" || value === "NULL") return false;
  if (value === "TRUE") return true;
  if (
    DATE_VALUE.test(value) ||
    TAG_VALUE.test(value) ||
    ACCOUNT_VALUE.test(value) ||
    CURRENCY_VALUE.test(value)
  ) {
    return true;
  }
  const number =
    numberValue(value) ?? numberValue(AMOUNT_VALUE.exec(value)?.[1] ?? "");
  return number === undefined ? undefined : !number.isZero();
}

/**
 * Whether `line`, inside a string at its start, closes it with only space or
 * a comment after.
 */
function closesStringCleanly(line: string): boolean {
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "\\") i += 1;
    else if (line[i] === '"') return NOTHING_LIVE.test(line.slice(i + 1));
  }
  return false;
}

interface ClosingMarker {
  /** The `closing:` line's 0-based index and its key as written. */
  index: number;
  key: string;
  /** The index of the value's last line, later for a string that runs on. */
  end: number;
  /** `TRUE` as written, another true value, or a false one. */
  kind: "TRUE" | "true" | "false";
}

/**
 * Each `closing` key a posting carries in `source`: one written after a
 * posting line in its transaction, which Beancount gives that posting
 * whatever its indent. A value that is no value Beancount reads is skipped,
 * so its syntax error stays the engine's.
 */
function closingMarkers(source: string): ClosingMarker[] {
  if (!source.includes("closing:")) return [];
  const markers: ClosingMarker[] = [];
  let open: { index: number; key: string } | undefined;
  let inString = false;
  let transaction = false;
  let posting = false;
  // Read with the strings stock reads (w31-routine/266, w31-routine/269).
  const lines = withStrayQuotesMasked(source).split(/\r?\n/u);
  lines.forEach((line, index) => {
    if (inString) {
      inString = endsInsideString(line, true);
      if (open !== undefined && !inString) {
        if (closesStringCleanly(line)) {
          markers.push({ ...open, end: index, kind: "true" });
        }
        open = undefined;
      }
      return;
    }
    // A blank line, a line Beancount skips and any other column-0 line end
    // the transaction.
    if (isSkippedLine(line) || line.trim() === "") {
      transaction = false;
      return;
    }
    inString = endsInsideString(line, false);
    if (!/^[ \t]/u.test(line)) {
      transaction = TRANSACTION_HEADER.test(line);
      posting = false;
      return;
    }
    if (!transaction) return;
    if (POSTING_LINE.test(line)) {
      posting = true;
      return;
    }
    const closing = posting ? CLOSING_LINE.exec(line) : null;
    if (closing === null) return;
    const [, key = "", written = ""] = closing;
    if (inString) {
      // A string that runs on is never empty: it holds a line break.
      if (/^[ \t]*"/u.test(written)) open = { index, key };
      return;
    }
    const value = truthy(written);
    if (value === undefined) return;
    markers.push({
      index,
      key,
      end: index,
      kind: !value ? "false" : written.trim() === "TRUE" ? "TRUE" : "true",
    });
  });
  return markers;
}

const runsCheckClosing = (files: FileMap, entryPoint: string) =>
  beancountPluginRuns(files[entryPoint], "check_closing").length > 0;

/**
 * Whether the entry point runs `check_closing` and a posting carries a
 * `closing` value Python reads as true, so the plugin checks a balance after
 * it and takes the key off it.
 */
export function marksClosingPostings(
  files: FileMap,
  entryPoint: string,
): boolean {
  return (
    runsCheckClosing(files, entryPoint) &&
    Object.values(files).some((source) =>
      closingMarkers(source).some((marker) => marker.kind !== "false"),
    )
  );
}

/**
 * The files the engine reads with each posting's true `closing` value written
 * `TRUE`. Beancount's `check_closing` adds a zero balance the day after any
 * posting whose `closing` Python reads as true: a non-empty string, a
 * non-zero number or amount, a date, an account, a currency or a tag.
 * rustledger 0.24's matches only `TRUE`, so a loan marked `closing: "TRUE"`
 * or `"yes"` and repaid only in part read clean where bean-check fails it
 * (w31-routine/191). Its balance is then the engine's own, as for `TRUE`. A string
 * that runs on keeps its lines as indented comments, so no line moves;
 * `FALSE`, `NULL`, `""` and zeros stay as written. Upstream fixed the plugin
 * after 0.24 (rustledger#2642); `verify:rustledger` shows when the engine no
 * longer needs this.
 */
export function withStockClosingMarkers(
  files: FileMap,
  entryPoint: string,
): FileMap {
  if (!runsCheckClosing(files, entryPoint)) return files;
  let changed = false;
  const result: FileMap = { ...files };
  for (const [path, source] of Object.entries(files)) {
    const markers = closingMarkers(source).filter(
      (marker) => marker.kind === "true",
    );
    if (markers.length === 0) continue;
    const lines = source.split(/\r?\n/u);
    for (const { index, key, end } of markers) {
      lines[index] = `${key} TRUE`;
      for (let line = index + 1; line <= end; line += 1) lines[line] = "  ;";
    }
    result[path] = lines.join("\n");
    changed = true;
  }
  return changed ? result : files;
}

/** A posting `check_closing` marked: a zero balance follows the day after. */
export interface ClosingPosting {
  /** The transaction's date. */
  date: string;
  account: string;
  currency: string;
}

/**
 * Take the `closing` key off each posting `check_closing` marked, as
 * Beancount's plugin deletes it, so BQL's `meta('closing')` and the journal
 * read nothing there; the engine keeps it. Every true marker reads `TRUE`
 * after {@link withStockClosingMarkers}, and a false one keeps its key, as in
 * Beancount. In place, so each directive keeps its identity. Returns the
 * marked postings, which nothing in the stream records once the key is gone.
 */
export function dropClosingMarkers(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): ClosingPosting[] {
  if (!runsCheckClosing(files, entryPoint)) return [];
  const marked: ClosingPosting[] = [];
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const posting of directive.postings) {
      if (posting.meta?.closing !== true) continue;
      delete posting.meta.closing;
      if (Object.keys(posting.meta).length === 0) delete posting.meta;
      const currency = posting.units?.currency;
      if (currency !== undefined) {
        marked.push({
          date: directive.date,
          account: posting.account,
          currency,
        });
      }
    }
  }
  return marked;
}
