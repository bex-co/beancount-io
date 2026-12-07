import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { UNDECODABLE_SOURCE } from "./file-map-loader";
import {
  directivesAboveRefusedLines,
  mayRefuseALineStart,
} from "./parse-refused-directives";
import {
  isSkippedLine,
  parseableFiles,
  withDeclarationsAsRead,
} from "./parseable-files";
import { loadedFiles } from "./source-slice";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { isEngineSyntaxError } from "./stock-syntax-errors";

/** The engine's one-per-file summary of a syntax error: no file, no line. */
const LOAD_PARSE_SUMMARY = /^parse errors in /;

/** Whether `error` is the engine's located-nowhere summary of a file's syntax errors. */
export const isParseSummary = (error: BeancountError): boolean =>
  error.code === "LOAD" && LOAD_PARSE_SUMMARY.test(error.message);

type LocatingModule = {
  parseMultiFile?: (
    files: FileMap,
    entryPoint: string,
  ) => { errors?: BeancountError[] } | BeancountError[];
};

/**
 * The engine's parse errors in `files`, each with its file and line, as
 * {@link locateParseErrors} reports them; `undefined` when the module cannot
 * locate them or finds none.
 */
export function locatedParseErrors(
  files: FileMap,
  entryPoint: string,
  engine: LocatingModule,
): BeancountError[] | undefined {
  if (typeof engine.parseMultiFile !== "function") return undefined;
  let located: BeancountError[];
  try {
    const result = engine.parseMultiFile(files, entryPoint);
    located = (Array.isArray(result) ? result : (result.errors ?? [])).filter(
      (error) => error.severity === "error" && error.file !== null,
    );
  } catch {
    return undefined;
  }
  if (located.length === 0) return undefined;
  const linesOf = fileLines(files);
  const unprefixed = located.map((error) => ({
    ...readLine(error, linesOf),
    message: error.file
      ? error.message.replace(`${error.file}: `, "")
      : error.message,
  }));
  const seen = new Set<string>();
  return unprefixed.filter((error) => {
    const key = JSON.stringify([error.file, error.line, error.message]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The engine's parse errors on the lines of each dated directive
 * `parseableFiles` hands it blank for the column-0 line straight below it
 * that stock's lexer refuses (`remember to ask for a receipt`, w31-routine/270), as
 * it raises them reading the directive alone: each file `entryPoint` loads
 * that holds one is handed to it with only those directives' lines written,
 * every other line blank, so the lines stay where they are.
 *
 * Stock's parser reaches the directive's own first syntax error before the
 * line below drops it, and reports it: a posting's `4.50 USD 2.00` or an
 * unclosed `{`, which only the engine reports, was lost with the directive
 * (w31-routine/344). These errors stand as they do for the same directive with no
 * line below it, and `stockSyntaxErrors` reads them as the engine's refusals
 * there. Only its syntax errors on the directive's first line the engine
 * refuses are kept, as stock reports nothing from its later lines; a check
 * stock makes only once it has read the directive (`Too many strings on
 * transaction description`, an `open`'s booking method) it never makes of
 * one it drops. The directive stays blank in what the engine loads.
 */
export function directivesAboveRefusedLineErrors(
  files: FileMap,
  entryPoint: string,
  engine: LocatingModule,
): BeancountError[] {
  const errors: BeancountError[] = [];
  for (const file of loadedFiles(files, entryPoint)) {
    const written = files[file]!;
    if (written === UNDECODABLE_SOURCE || !mayRefuseALineStart(written)) {
      continue;
    }
    const ranges = directivesAboveRefusedLines(
      withDeclarationsAsRead(written),
      written,
    );
    if (ranges.length === 0) continue;
    const lines = written.split("\n");
    const alone: string[] = new Array<string>(lines.length).fill("");
    /** Each 0-based line's directive, by its first line; -1 outside them. */
    const directiveOf = new Array<number>(lines.length).fill(-1);
    for (const [start, end] of ranges) {
      for (let at = start; at < end; at += 1) {
        alone[at] = lines[at]!;
        directiveOf[at] = start;
      }
    }
    const located = (
      locatedParseErrors(
        parseableFiles({ [file]: alone.join("\n") }, file),
        file,
        engine,
      ) ?? []
    ).filter(isEngineSyntaxError);
    // Stock's parser drops a directive at its first syntax error, so it
    // reports none from the directive's later lines.
    const firstLine = new Map<number, number>();
    for (const error of located.sort((a, b) => (a.line ?? 0) - (b.line ?? 0))) {
      const { line } = error;
      const directive = line === null ? -1 : (directiveOf[line - 1] ?? -1);
      if (line === null || directive < 0) continue;
      if (!firstLine.has(directive)) firstLine.set(directive, line);
      if (firstLine.get(directive) === line) errors.push(error);
    }
  }
  return errors;
}

/**
 * Replace the engine's located-nowhere "parse errors in main.bean" summaries
 * with the parse errors themselves, each with its file and line. A syntax
 * error in any file collapsed to one `LOAD` error per file with `file: null`
 * and `line: null`, so no client could show or jump to the bad line (w21/187).
 * `parseMultiFile` returns the same errors located (`P0012`, the file, line
 * and column); its messages lead with the file name, which is a field here.
 *
 * The engine can report one bad line twice with the same message, which read
 * as several problems and counted several times on the bell: an error repeating
 * a file, line and message goes once (w21/899). Its recovery error spans from
 * the first line after the previous directive, so after a blank or comment
 * line it started there, on a line with nothing to fix, and survived the
 * dedupe. It moves to the first line of its span Beancount reads, the bad
 * directive's line, where stock reports it (w31-routine/239). The tag and metadata
 * stack errors span the same way, so a `poptag` or `popmeta` of nothing pushed
 * and an unclosed `pushtag` or `pushmeta` move to their own line too (w31-routine/241),
 * as does an `open`'s booking method the engine refuses (`P0025`), where the
 * parse still hands it one (w31-routine/246).
 *
 * Errors stay as they were when there is no summary, when the module cannot
 * locate, or when it finds nothing to replace them with.
 *
 * `known` is the located list a load already found for the same text, before
 * it handed the engine each directive with a parse error blank (w31-routine/255):
 * those errors stand, with or without a summary left to replace.
 */
export function locateParseErrors(
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
  engine: LocatingModule,
  known?: readonly BeancountError[],
): BeancountError[] {
  const summaries = errors.filter(isParseSummary);
  if (summaries.length === 0 && known === undefined) return [...errors];
  const located = known ?? locatedParseErrors(files, entryPoint, engine);
  if (located === undefined) return [...errors];
  const rest = errors.filter((error) => !summaries.includes(error));
  return [...located, ...rest];
}

/**
 * The engine's errors that span from the first line after the previous
 * directive: its recovery error for a bad dated line, a `poptag` or `popmeta`
 * of nothing pushed and a `pushtag` or `pushmeta` never popped, and an
 * invalid booking method.
 */
const DIRECTIVE_SPAN_CODES = new Set([
  "P0012",
  "P0020",
  "P0021",
  "P0022",
  "P0023",
  "P0025",
]);

/** A blank line, a `;` comment, or another line Beancount skips whole. */
function isUnreadLine(line: string): boolean {
  return /^\s*(?:;|$)/u.test(line) || isSkippedLine(line);
}

/**
 * Each file of `files` split into its lines, split once on first use. A
 * ledger can raise an error on every line, so a split per error made a load
 * take errors × file size: 20,000 refused lines took 30 s (w31-routine/336).
 */
function fileLines(files: FileMap): (file: string) => string[] | undefined {
  const split = new Map<string, string[] | undefined>();
  return (file) => {
    if (!split.has(file)) split.set(file, files[file]?.split(/\r?\n/u));
    return split.get(file);
  };
}

/**
 * `error` on the first line of its span Beancount reads, column 1, when it
 * starts on a line Beancount skips. A span ending at column 1 ends before
 * its last line. An error with no such line in its span stays where it is.
 */
function readLine(
  error: BeancountError,
  linesOf: (file: string) => string[] | undefined,
): BeancountError {
  const { file, line, end_line: endLine } = error;
  if (
    !DIRECTIVE_SPAN_CODES.has(error.code ?? "") ||
    !file ||
    !line ||
    !endLine
  ) {
    return error;
  }
  const lines = linesOf(file);
  const text = lines?.[line - 1];
  if (!lines || text === undefined || !isUnreadLine(text)) return error;
  const last = error.end_column === 1 && endLine > line ? endLine - 1 : endLine;
  for (let at = line + 1; at <= last && at <= lines.length; at++) {
    if (!isUnreadLine(lines[at - 1]!)) return { ...error, line: at, column: 1 };
  }
  return error;
}

const TRANSACTION_HEADER = new RegExp(String.raw`^${SOURCE_DATE}\s+[*!]`, "u");

/**
 * Drop the half-parsed transactions of a header that failed to parse. The
 * engine's error recovery keeps the header it could read (`2026-10-22 * "Joe"s"`
 * gives payee "Joe") and loses its postings, so a transaction the ledger never
 * accepted was listed with no amount while the error pointed at the same line.
 * Beancount drops such an entry: only its error remains (w21/900).
 *
 * A directive goes only when a located parse error sits on a transaction header
 * line of its date, it has no postings, and its payee or narration is written
 * on that line. A transaction written with no postings elsewhere stays.
 */
export function dropUnparsedTransactions(
  directives: DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
): DirectiveJson[] {
  const dropped = new Set<DirectiveJson>();
  const linesOf = fileLines(files);
  let postingless: Map<string, Transaction[]> | undefined;
  for (const error of errors) {
    if (error.code !== "P0012" || error.file === null || error.line === null) {
      continue;
    }
    const text = linesOf(error.file)?.[error.line - 1];
    // The engine's date, however the header spells it (w31-routine/107).
    const date =
      text === undefined || !TRANSACTION_HEADER.test(text)
        ? null
        : sourceDateOf(text);
    if (text === undefined || !date) continue;
    // The transactions with no postings by date, in directive order, so each
    // error reads its own day's few rather than every directive (w31-routine/336).
    postingless ??= postinglessByDate(directives);
    const half = postingless
      .get(date)
      ?.find(
        (directive) =>
          !dropped.has(directive) &&
          [directive.payee, directive.narration].some(
            (name) => !!name && text.includes(name),
          ),
      );
    if (half) dropped.add(half);
  }
  return dropped.size === 0
    ? directives
    : directives.filter((directive) => !dropped.has(directive));
}

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** Each date's transactions with no postings, in `directives`' order. */
function postinglessByDate(
  directives: readonly DirectiveJson[],
): Map<string, Transaction[]> {
  const byDate = new Map<string, Transaction[]>();
  for (const directive of directives) {
    if (directive.type !== "transaction" || directive.postings.length > 0) {
      continue;
    }
    const day = byDate.get(directive.date);
    if (day) day.push(directive);
    else byDate.set(directive.date, [directive]);
  }
  return byDate;
}
