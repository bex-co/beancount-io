import type { BeancountError, FileMap } from "@rustledger/wasm";
import { withDeclarationsRecovered } from "./parseable-files";
import { decodeStringLiteral } from "./plugins/collect-plugins";
import { STOCK_ACCOUNT, STOCK_CURRENCY } from "./posting-syntax-errors";
import { pythonStringRepr } from "./python-literal";
import { SOURCE_DATE } from "./source-date";
import { loadedFiles, splitIntoBlocks } from "./source-slice";
import { withStockLines } from "./stock-lines";
import { withStrayQuotesMasked } from "./stray-quotes";
import { SKIPPED_LINE } from "./tag-lines";

/**
 * Beancount's `Booking` names: the only spellings it reads as a booking
 * method, in an `option "booking_method"` or on an `open`.
 */
export const BOOKING_METHODS: ReadonlySet<string> = new Set([
  "STRICT",
  "STRICT_WITH_SIZE",
  "NONE",
  "AVERAGE",
  "FIFO",
  "LIFO",
  "HIFO",
]);

/** A one-line string's text, its escapes as written. */
const LITERAL = String.raw`"((?:[^"\\\n]|\\[^\n])*)"(?=[ \t\r]*(?:;[^\n]*)?$)`;
/** An `open` currency: a lone capital only before a blank, as stock lexes it. */
const OPEN_CURRENCY = String.raw`(?:${STOCK_CURRENCY}|[A-Z](?=[ \t]))`;
/** `"booking_method"` as written in a string literal, with any non-control escape (`\m`, `\_`, …). */
const ESCAPED_BOOKING_METHOD_NAME = [..."booking_method"]
  .map((ch) => (ch === "n" || ch === "t" ? ch : String.raw`\\?${ch}`))
  .join("");
/**
 * A line Beancount skips, a string or a comment, matched whole so a quote on
 * one opens nothing; or an `option` line (an indented one too, which stock
 * applies — filtered to decoded `"booking_method"` in {@link writtenMethods})
 * or an `open` line that ends at its quoted method, the text before the method
 * and the method captured.
 */
const BOOKING_METHOD_OR_TOKEN_RE = withStockLines(
  new RegExp(
    [
      String.raw`^${SKIPPED_LINE}`,
      String.raw`(^[ \t]*option[ \t]*"((?:[^"\\\n]|\\[^\n])*)"[ \t]*)${LITERAL}`,
      String.raw`(^${SOURCE_DATE}[ \t]+open[ \t]+(?:${STOCK_ACCOUNT})(?:[ \t]+${OPEN_CURRENCY}(?:[ \t]*,[ \t]*${OPEN_CURRENCY})*)?[ \t]*)${LITERAL}`,
      String.raw`"(?:[^"\\]|\\.)*"`,
      String.raw`;[^\n]*`,
    ].join("|"),
    "gmu",
  ),
);
/**
 * An option's or an `open`'s string that is not a `Booking` name as written:
 * a ledger whose every method is one is left unread.
 */
const MAY_HOLD_UNREAD_METHOD_RE = new RegExp(
  String.raw`(?:"${ESCAPED_BOOKING_METHOD_NAME}"[ \t]*|${SOURCE_DATE}[ \t]+open[ \t][^\n;"]*)"(?!(?:${[...BOOKING_METHODS].join("|")})")`,
  "u",
);

/** A booking method written in a file. */
interface WrittenMethod {
  kind: "option" | "open";
  /** The method's line, from 0. */
  line: number;
  /** Where its quoted string starts and how long it is. */
  at: number;
  length: number;
  /** The method as stock reads it. */
  value: string;
  /**
   * The method stock applies there: the value when it is a `Booking` name,
   * else the one the file's options set above it (`STRICT` by default), and
   * on an `open`, none for `""`.
   */
  applied: string | null;
}

/**
 * Each booking method `source` writes, in order, as stock reads it. Stock
 * reads a method only by its exact `Booking` name (`Booking[value]`). An
 * option with another value (`fifo`, `Lifo`, `BOGUS`, `""`) is its error,
 * and the method stays as the file's options above it set it. An `open` with
 * another one is its error too, and the account opens with the method those
 * options set; an `open` with `""` names none (`beancount/parser/grammar.py`,
 * `open()`). A line with text after the method is a syntax error, which
 * stock reads no method from, and is not one.
 */
function* writtenMethods(source: string): Generator<WrittenMethod> {
  if (!MAY_HOLD_UNREAD_METHOD_RE.test(source)) return;
  const bom = source.startsWith("\uFEFF") ? 1 : 0;
  const body = bom === 1 ? source.slice(1) : source;
  const read = withDeclarationsRecovered(withStrayQuotesMasked(body));
  let line = 0;
  let scanned = 0;
  let option = "STRICT";
  for (const match of read.matchAll(BOOKING_METHOD_OR_TOKEN_RE)) {
    const isOption = match[1] !== undefined;
    const head = isOption ? match[1] : match[4];
    if (head === undefined) continue;
    if (isOption && decodeStringLiteral(match[2]!) !== "booking_method") {
      continue;
    }
    for (; scanned < match.index; scanned += 1) {
      if (read.charCodeAt(scanned) === 10) line += 1;
    }
    const value = decodeStringLiteral(isOption ? match[3]! : match[5]!);
    const known = BOOKING_METHODS.has(value);
    const kind = isOption ? "option" : "open";
    if (kind === "option" && known) option = value;
    yield {
      kind,
      line,
      at: bom + match.index + head.length,
      length: match[0].length - head.length,
      value,
      applied: known ? value : kind === "open" && value === "" ? null : option,
    };
  }
}

/**
 * `source` with each booking method written as the `Booking` name stock
 * applies there (w31-routine/246): `option "booking_method" "fifo"` as the method the
 * options above it set, `open Assets:Broker "fifo"` as that method too, and
 * `open Assets:Broker ""` with no method. rustledger 0.24 reads the option's
 * name in any case and applies it, so a `{}` sale stock refuses as ambiguous
 * booked FIFO, and applies `BOGUS` as STRICT where stock keeps the method set
 * before it; it refuses such an `open`, `""` included (`P0025`), and drops it,
 * so every use of the account read `was never opened` and its currencies were
 * not enforced. {@link withStockBookingMethodErrors} reports stock's errors. Only the
 * method's string changes, so no line moves.
 *
 * Stock reads an included file's options for that file alone, so an `open`
 * there takes the method its own options set. The engine is handed included
 * files without their options, so `neutralizeIncludedOptionsAndPlugins` writes
 * such a method in before it blanks them.
 */
export function withStockBookingMethods(source: string): string {
  let rewritten: string | undefined;
  let end = 0;
  for (const method of writtenMethods(source)) {
    const written =
      method.applied === null
        ? " ".repeat(method.length)
        : `"${method.applied}"`;
    if (source.slice(method.at, method.at + method.length) === written) {
      continue;
    }
    rewritten = `${rewritten ?? ""}${source.slice(end, method.at)}${written}`;
    end = method.at + method.length;
  }
  return rewritten === undefined ? source : rewritten + source.slice(end);
}

/** A syntax error, which ends what stock reads of a directive. */
const SYNTAX_ERROR_CODES = new Set(["P0012", "SYNTAX"]);
/** A line's end stock's grammar could not take, reported on the next line. */
const UNEXPECTED_EOL = /^syntax error, unexpected EOL\b/u;
/** The engine's refusal of an `open`'s booking method. */
const ENGINE_REFUSAL = "P0025";

const error = (
  message: string,
  code: string,
  file: string,
  line: number,
): BeancountError => ({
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

/**
 * Whether stock's parser drops the directive that starts on each line, from
 * the syntax errors among `errors`: one in its block, but for a line's end
 * reported on its first line, which is the line above's, or the end of its
 * last line, reported on the line below. Stock then reports nothing of its
 * booking method.
 */
function droppedDirectives(
  errors: readonly BeancountError[],
  files: FileMap,
): (file: string, line: number) => boolean {
  const syntax = new Map<string, BeancountError[]>();
  for (const found of errors) {
    if (!SYNTAX_ERROR_CODES.has(found.code ?? "") || !found.file) continue;
    const inFile = syntax.get(found.file);
    if (inFile === undefined) syntax.set(found.file, [found]);
    else inFile.push(found);
  }
  const ends = new Map<string, Map<number, number>>();
  return (file, line) => {
    const fileErrors = syntax.get(file);
    if (fileErrors === undefined) return false;
    let blocks = ends.get(file);
    if (blocks === undefined) {
      blocks = new Map(
        splitIntoBlocks(files[file] ?? "").map((block) => [
          block.startLine + 1,
          block.endLine,
        ]),
      );
      ends.set(file, blocks);
    }
    const end = blocks.get(line) ?? line;
    return fileErrors.some(({ line: at, message }) =>
      at === line
        ? !UNEXPECTED_EOL.test(message)
        : at !== null &&
          ((at > line && at <= end) ||
            (at === end + 1 && UNEXPECTED_EOL.test(message))),
    );
  };
}

/**
 * `errors` with stock's for each booking method it does not read, in every
 * file `entryPoint` loads (w31-routine/246, see {@link withStockBookingMethods}):
 * `Error for option 'booking_method': 'fifo'` (the value as Python's `repr`
 * writes it) at the option's line, and `Invalid booking method: fifo` at the
 * `open`'s. An `open` stock's parser drops for a syntax error (one among
 * `errors`, see {@link droppedDirectives}) has neither, nor the engine's
 * refusal of its method, which is left where the parse could not hand the
 * engine the method stock applies (`open Assets:Broker USD, "fifo"`).
 */
export function withStockBookingMethodErrors(
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const dropped = droppedDirectives(errors, files);
  const found = errors.filter(
    ({ code, file, line }) =>
      code !== ENGINE_REFUSAL || !file || !line || !dropped(file, line),
  );
  for (const file of loadedFiles(files, entryPoint)) {
    for (const method of writtenMethods(files[file]!)) {
      if (BOOKING_METHODS.has(method.value)) continue;
      if (method.kind === "option") {
        found.push(
          error(
            `Error for option 'booking_method': ${pythonStringRepr(method.value)}`,
            "E7002",
            file,
            method.line + 1,
          ),
        );
      } else if (method.value !== "" && !dropped(file, method.line + 1)) {
        found.push(
          error(
            `Invalid booking method: ${method.value}`,
            ENGINE_REFUSAL,
            file,
            method.line + 1,
          ),
        );
      }
    }
  }
  return found;
}
