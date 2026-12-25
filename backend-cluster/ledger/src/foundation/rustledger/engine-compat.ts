import type {
  BeancountError,
  FileMap,
  Ledger,
  QueryResult,
} from "@rustledger/wasm";
import { BOOK_ENTRY } from "./book-errors";
import type { RustledgerModule } from "./loader";
import { SOURCE_DATE } from "./source-date";

/**
 * The engine as the service's stock rewrites read it (w6/m14).
 *
 * Every rewrite in this folder was checked against stock beancount over what
 * `@rustledger/wasm` 0.24 reported. 0.25 reports the same findings in other
 * shapes, and the rewrites, which match those findings to stock's, would miss
 * them: a refused sale read as clean, a parse error left in the source the
 * query reads. This module hands the service 0.24's shapes, so each rewrite
 * keeps the answer its check pins. A rewrite the engine has made redundant
 * leaves with its own check, never here.
 *
 * - A load's parse errors: 0.25 lists each one, located; 0.24 one summary per
 *   file, `parse errors in <file>`, which `locateParseErrors` replaces with the
 *   located errors of `parseMultiFile`, blanking the directives stock drops.
 * - An include it cannot read: 0.25 says `failed to read included file`, on the
 *   include's line; `url-include-errors.ts` places 0.24's unlocated
 *   `failed to read file` where stock does. A file loaded again: 0.25 codes
 *   it `E0004` on the file's first line; `url-include-errors.ts` places
 *   0.24's unlocated `LOAD` on the include that loads it again. A glob that
 *   matches nothing: 0.25 codes it `E0005` on its line, and lists it located
 *   among `parseMultiFile`'s errors too; `url-include-errors.ts` places and
 *   hints 0.24's unlocated `LOAD` (w6/m14).
 * - A refused sale: 0.25 codes `E4001` to `E4003` and lines it, and lines a
 *   `BOOK` interpolation failure; `book-errors.ts` reads 0.24's unlocated
 *   `BOOK`, whose message ends with the entry's date and narration, and places
 *   it on the transaction's first line, as stock does.
 * - A transaction with two postings it has no amount for: 0.25 places `E3002`
 *   on the second one, where 0.24 placed it on the transaction's first line,
 *   where `auto-postings.ts` finds the transaction by it.
 * - `parseMultiFile`: 0.25 lists every bad token on a line, where stock's parser
 *   stops at the line's first; 0.24 listed that one. It also lists an include
 *   it cannot read among the parse errors, and one that closes a cycle,
 *   unlocated in 0.24. The load reports both itself (w23-routine/534).
 * - An error on a directive a plugin made: 0.25 names the plugin as its file
 *   (`<check_closing>`) on line 0, and check_drained's balance the close's
 *   line; 0.24 left it unlocated, with a note the served message keeps.
 *   `check-drained.ts` and `check-closing.ts` tell the plugins' balances from
 *   the written ones by it.
 * - An account used before its open: 0.25 says it "is inactive on D (not
 *   opened until O)"; `pre-open-uses.ts` and `inactive-account-errors.ts` read
 *   0.24's "used on D but not opened until O", and a pad target's or
 *   source's "was never opened" (w31-routine/659).
 * - An `option` line refused or set twice: 0.25 files it under the parse
 *   phase, 0.24 under none.
 * - A query: 0.25 answers over the load's other errors and lists them beside
 *   its columns (#2861), and before a failed query's own. The service reports
 *   the load's errors through validation, never as a query's.
 * - Checks 0.25 added that the service already makes as stock makes them, on
 *   stock's lines and across files in stock's order: 0.24 made none of them,
 *   and each of 0.25's gives way ({@link SUPPLIED}).
 */

/**
 * The findings 0.25 began to report that a service check reports itself,
 * each beside the check that does.
 */
const SUPPLIED: ReadonlyArray<(error: BeancountError) => boolean> = [
  // `duplicate-balances.ts`, check_drained's and check_closing's zeros too.
  (error) => error.code === "E2006",
  // `stock-syntax-errors.ts`, the copy stock reads second.
  (error) => error.code === "E5004",
  // `pad-at-cost.ts`.
  (error) => error.code === "E2005",
  // `noduplicates.ts`: every directive but a transaction, which keeps its own.
  (error) =>
    error.code === "PLUGIN" &&
    /^Duplicate entry: \S+ [a-z]/u.test(error.message),
  // `generated-closes.ts`: stock's "Unopened account … is being closed" for
  // a close close_tree made before the account's open.
  (error) =>
    error.code === "E1001" &&
    error.file !== null &&
    PLUGIN_FILE.test(error.file) &&
    error.message.endsWith(" was never opened"),
  // `inactivePads` in `generated-closes.ts`, in stock's words, for either
  // account of the pad (w31-routine/659).
  (error) =>
    error.code === "E1003" &&
    /^Pad (?:target|source) account \S+ is inactive on \S+ \(closed on \S+\)$/u.test(
      error.message,
    ),
  // `price-at-cost.ts`, on the posting's line; stock books the posting.
  (error) =>
    error.code === "BOOK" &&
    error.message.startsWith(
      "interpolation failed: cannot infer the price of the ",
    ),
  // `sell-gains.ts`.
  (error) =>
    error.code === "PLUGIN" &&
    error.message.startsWith("Invalid price vs. proceeds/gains: "),
  // `zero-units-at-cost.ts`, in stock's words.
  (error) => error.code === "E4006",
];

/** 0.25's codes for a sale it refuses (no lot, too few units, two lots). */
const BOOK_CODES = new Set(["E4001", "E4002", "E4003"]);
const INCLUDED_READ_FAILURE = "failed to read included file ";
/** 0.25's file for a directive a plugin made: the plugin's name. */
const PLUGIN_FILE = /^<[^>]*>$/u;
/** 0.24's note on an error about a directive a plugin made. */
const SYNTHESIZED_NOTE =
  '\n  note: directive was synthesized by a plugin (no source location in your files); the responsible plugin is either an enabled auto-plugin (e.g. `auto_accounts`, or document discovery via `option "documents"`) or one of your `plugin "…"` declarations';
const READ_FAILURE = "failed to read file ";

const unlocated = {
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
} as const;

/** 0.25's words for an account used before its open. */
const NOT_YET_OPENED =
  /^(Pad target account|Pad source account|Account) (\S+) is inactive on (\S+) \(not opened until (\S+)\)$/u;

/** 0.24's words for what {@link NOT_YET_OPENED} matched, else `message`. */
function as024Words(message: string): string {
  const match = NOT_YET_OPENED.exec(message);
  if (match === null) return message;
  const [, subject, account, used, opened] = match;
  return subject === "Account"
    ? `Account ${account} used on ${used} but not opened until ${opened}`
    : `${subject} ${account} was never opened`;
}

/** A line that starts a directive: a date at column 0, any spelling the lexer reads. */
const DATED = new RegExp(String.raw`^${SOURCE_DATE}`, "u");

/**
 * The 1-based line of the directive header at or above `line` of a file's
 * `lines`, or `undefined` when none is found.
 */
function headerLine(
  lines: readonly string[] | undefined,
  line: number | null,
): number | undefined {
  if (lines === undefined || line === null) return undefined;
  for (let index = Math.min(line, lines.length) - 1; index >= 0; index -= 1) {
    if (DATED.test(lines[index]!)) return index + 1;
  }
  return undefined;
}

/**
 * Each file's lines, split once on first use: a ledger with thousands of
 * failed balances would otherwise split its file once per error (w6/m14).
 */
function linesReader(
  files: FileMap | undefined,
): (file: string) => readonly string[] | undefined {
  const split = new Map<string, readonly string[]>();
  return (file) => {
    let lines = split.get(file);
    if (lines === undefined) {
      const source = files?.[file];
      if (source === undefined) return undefined;
      lines = source.split("\n");
      split.set(file, lines);
    }
    return lines;
  };
}

/** A `close` directive's first line. */
const CLOSE_LINE = /^\S+[ \t]+close[ \t]/u;

/**
 * Whether `error` is about a directive a plugin made: 0.25 names the plugin
 * as its file, or, for check_drained's balance, places it on the close.
 */
function isAboutSynthesized(
  error: BeancountError,
  linesOf: (file: string) => readonly string[] | undefined,
): boolean {
  if (error.file === null) return false;
  if (PLUGIN_FILE.test(error.file)) return error.line === 0;
  if (error.code !== "E2001" || error.line === null) return false;
  const line = linesOf(error.file)?.[error.line - 1];
  return line !== undefined && CLOSE_LINE.test(line);
}

/**
 * `errors` as 0.24 reported them; 0.24's own come back unchanged. `files`,
 * the source loaded, tells check_drained's balances.
 */
export function asLoadErrors(
  errors: BeancountError[],
  files?: FileMap,
): BeancountError[] {
  const out: BeancountError[] = [];
  const summarized = new Set<string>();
  const linesOf = linesReader(files);
  for (const error of errors) {
    if (SUPPLIED.some((supplied) => supplied(error))) continue;
    if (isLocatedParseError(error)) {
      const file = error.file!;
      if (summarized.has(file)) continue;
      summarized.add(file);
      out.push({
        ...error,
        ...unlocated,
        code: "LOAD",
        hint: null,
        message: `parse errors in ${file}`,
      });
    } else if (error.message.startsWith(INCLUDED_READ_FAILURE)) {
      out.push({
        ...error,
        ...unlocated,
        code: "LOAD",
        phase: "parse",
        message:
          READ_FAILURE + error.message.slice(INCLUDED_READ_FAILURE.length),
      });
    } else if (error.code === "E0004" || error.code === "E0005") {
      out.push({ ...error, ...unlocated, code: "LOAD", hint: null });
    } else if (isAboutSynthesized(error, linesOf)) {
      out.push({
        ...error,
        ...unlocated,
        message: as024Words(error.message) + SYNTHESIZED_NOTE,
      });
    } else if (
      error.code !== null &&
      (BOOK_CODES.has(error.code) || error.code === "BOOK") &&
      BOOK_ENTRY.test(error.message.trim())
    ) {
      out.push({ ...error, ...unlocated, code: "BOOK" });
    } else if (error.code === "E3002" && files && error.file !== null) {
      const header = headerLine(linesOf(error.file), error.line);
      out.push(header === undefined ? error : { ...error, line: header });
    } else if (error.phase === "parse" && isOptionError(error)) {
      out.push({ ...error, phase: null });
    } else if (error.code === "E1001") {
      out.push({ ...error, message: as024Words(error.message) });
    } else {
      out.push(error);
    }
  }
  return out;
}

/**
 * An `option` line the engine refuses or warns about (a deprecated name, an
 * option set twice). 0.25 files it under the parse, which it is no part of:
 * the rest of the source is read, and a BQL copy that holds the ledger's
 * option lines is no partial one.
 */
function isOptionError(error: BeancountError): boolean {
  return /^E70\d\d$/u.test(error.code ?? "");
}

/** A syntax error 0.25 locates, which 0.24 summarized per file. */
function isLocatedParseError(error: BeancountError): boolean {
  return (
    error.phase === "parse" &&
    error.file !== null &&
    typeof error.code === "string" &&
    error.code.startsWith("P")
  );
}

/** A glob include that matches no file, which 0.25 places on its line. */
const UNMATCHED_GLOB = /^include pattern ".*" does not match any files$/su;
/** An include of a file loaded already, which 0.25 places where it closes a cycle. */
const LOADED_AGAIN = "Duplicate filename parsed: ";

/**
 * `parseMultiFile`'s errors as 0.24 listed them: the first syntax error of
 * each line, and an include it cannot read, or that repeats a file, unlocated.
 */
export function asParseErrors(errors: BeancountError[]): BeancountError[] {
  const lines = new Set<string>();
  const out: BeancountError[] = [];
  for (const error of errors) {
    if (
      error.message.startsWith(READ_FAILURE) ||
      error.message.startsWith(LOADED_AGAIN) ||
      UNMATCHED_GLOB.test(error.message)
    ) {
      out.push({ ...error, ...unlocated, code: null, phase: null });
      continue;
    }
    if (isLocatedParseError(error)) {
      const key = `${error.file}\u0000${error.line}`;
      if (lines.has(key)) continue;
      lines.add(key);
    }
    out.push(error);
  }
  return out;
}

/**
 * A query's errors are its own: 0.25 lists the ledger's load errors,
 * `loadErrors`, before them, with an answer's columns too, so a syntax error
 * beside a failed balance read `Balance failed …; … syntax error …` (w6/m14).
 * The service reports the load's errors through validation, so an answer
 * keeps only errors of its own, and a refusal whose errors are the load's
 * alone keeps them, as the reason it answered nothing.
 */
export function asQueryResult(
  result: QueryResult,
  loadErrors: () => readonly BeancountError[],
): QueryResult {
  if (result.errors.length === 0) return result;
  const loaded = new Set(loadErrors().map((error) => error.message));
  const own = result.errors.filter((error) => !loaded.has(error.message));
  return own.length > 0 || result.columns.length > 0
    ? { ...result, errors: own }
    : result;
}

const compatLedgers = new WeakSet<Ledger>();

/**
 * `ledger` with its errors and queries read as 0.24's. A ledger's errors are
 * fixed at its load, so they are converted once, on first read, and each read
 * gets its own copy of the list: the service reads them on every query of a
 * cached ledger (w6/m14).
 */
function compatLedger(ledger: Ledger, files: FileMap): Ledger {
  if (compatLedgers.has(ledger)) return ledger;
  const read = ledger.getErrors.bind(ledger);
  const query = ledger.query.bind(ledger);
  let raw: readonly BeancountError[] | undefined;
  const getErrors = () => (raw ??= read());
  let converted: readonly BeancountError[] | undefined;
  Object.defineProperties(ledger, {
    getErrors: {
      value: () => [...(converted ??= asLoadErrors([...getErrors()], files))],
    },
    query: {
      value: (text: string) => asQueryResult(query(text), getErrors),
    },
  });
  compatLedgers.add(ledger);
  return ledger;
}

/**
 * `mod` with its ledgers and `parseMultiFile` read as 0.24's. Its own `query`
 * stays 0.25's, a source's load errors listed with an answer's: the service
 * runs it over an empty source alone, for a query's column names.
 */
export function compatModule(mod: RustledgerModule): RustledgerModule {
  const fromFiles = mod.Ledger.fromFiles.bind(mod.Ledger);
  const LedgerClass = new Proxy(mod.Ledger, {
    get(target, property, receiver) {
      if (property === "fromFiles") {
        return (files: FileMap, entryPoint: string) =>
          compatLedger(fromFiles(files, entryPoint), files);
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
  return new Proxy(mod, {
    get(target, property, receiver) {
      switch (property) {
        case "Ledger":
          return LedgerClass;
        case "parseMultiFile":
          return (files: FileMap, entryPoint: string) => {
            const result = target.parseMultiFile(files, entryPoint) as
              { errors?: BeancountError[] } | BeancountError[];
            if (Array.isArray(result)) return asParseErrors(result);
            return result.errors === undefined
              ? result
              : { ...result, errors: asParseErrors(result.errors) };
          };
        default:
          return Reflect.get(target, property, receiver) as unknown;
      }
    },
  });
}
