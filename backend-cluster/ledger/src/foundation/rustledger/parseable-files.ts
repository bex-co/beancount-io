import type { DirectiveJson, FileMap, QueryResult } from "@rustledger/wasm";
import { UNDECODABLE_SOURCE } from "./file-map-loader";
import { withCostCurrencies } from "./cost-currency";
import { withCustomStringsRead } from "./custom-strings";
import { deepExpressions } from "./deep-expressions";
import { withGlobIncludesListed } from "./glob-includes";
import { withoutCostsReadShort } from "./cost-read-short";
import { withoutDirectivesAboveRefusedLines } from "./parse-refused-directives";
import { STOCK_CURRENCY } from "./posting-syntax-errors";
import { withRepeatedHeaderTagsBlank } from "./repeated-header-tags";
import { decodeStringLiteral } from "./plugins/collect-plugins";
import { lowercaseBoolOffsets } from "./lowercase-bools";
import { refusedDates } from "./refused-dates";
import {
  endsInsideString,
  probeBlocks,
  splitIntoBlocks,
  strayQuoteLineRanges,
} from "./source-slice";
import {
  interpolationOptions,
  withStockCompoundUnits,
  withStockInterpolation,
} from "./interpolation-rounding";
import { DATE_TOKEN_START, engineSpelling, SOURCE_DATE } from "./source-date";
import { withStockRootOptions } from "./stock-account-names";
import { withStockLotCosts } from "./stock-lot-costs";
import { withStockBookingMethods } from "./stock-booking-methods";
import { withDoubleCommasRead } from "./stock-numbers";
import { withStockCustomValues, withStockQuotients } from "./stock-quotients";
import { withoutUnreadableAccounts } from "./unreadable-accounts";
import { withoutUnreadableCurrencies } from "./unreadable-currencies";
import { declarationRead, stockRefusesStatement } from "./stock-statements";
import {
  columnZeroStop,
  indentedLineRecovery,
  opensTransaction,
  mayHoldDeclaration,
  SKIPPED_LINE,
  STATEMENT_KEYWORD_RE,
  type TagLineStop,
} from "./tag-lines";
import { withStockLines } from "./stock-lines";

/**
 * Beancount skips a whole line that starts with `*`, `#`, `:`, `!`, `&`, `?`
 * or `%` (org-mode headings and other non-directives). rustledger 0.24 reads a
 * `"` on a `*` or `#` line as the start of a string, which swallows every
 * entry after it with no error, and fails to parse a `:`, `!`, `&` or `?` line
 * (w21/654). As `;` comments they read the same to both engines. Strings and
 * `;` comments are matched first so a line inside a multi-line string is left
 * as it is, and a `"` in a comment opens nothing.
 *
 * Stock's lexer skips such a line only when another character follows, and
 * reads `#` and a tag character as a tag, so `#TODO` and a line holding only
 * `#` or `*` are its syntax errors (`stockSyntaxErrors` reports them,
 * w31-routine/244). A lone character is commented here all the same. A tag line is
 * no line it skips (`SKIPPED_LINE`, w31-routine/269): a `"` on it opens a string, and
 * a directive after the tag is read, so {@link withDeclarationsRecovered}
 * hands the engine what stock reads of it.
 */
export const SKIPPED_LINE_OR_TOKEN_RE = withStockLines(
  new RegExp(String.raw`^${SKIPPED_LINE}|"(?:[^"\\]|\\.)*"|;[^\n]*`, "gmu"),
);
const SKIPPED_LINE_START_RE = withStockLines(
  new RegExp(`^${SKIPPED_LINE}`, "mu"),
);
const SKIPPED_LINE_RE = new RegExp(`^${SKIPPED_LINE}`, "u");

/**
 * Whether Beancount skips `line` whole, so a `"` on it opens no string. The
 * one rule every line scanner here applies (w31-routine/099): a tag line (`#TODO …`)
 * is read, as stock's lexer reads it (w31-routine/269). Only meaningful for a line
 * that starts outside a string: inside one, the first character is the
 * string's content.
 */
export function isSkippedLine(line: string): boolean {
  return SKIPPED_LINE_RE.test(line);
}

/** `source` with every line Beancount skips turned into a `;` comment. */
export function commentSkippedLines(source: string): string {
  if (!SKIPPED_LINE_START_RE.test(source)) return source;
  return source.replace(SKIPPED_LINE_OR_TOKEN_RE, (token) =>
    token.startsWith('"') || token.startsWith(";")
      ? token
      : `;${token.slice(1)}`,
  );
}

const STATEMENT_KEYWORDS =
  "option|plugin|include|pushtag|poptag|pushmeta|popmeta";
const STOCK_DATE_START = String.raw`\d{4,}[-/]\d+[-/]\d`;
/**
 * A line on which stock's parser may read a declaration past an error: a
 * column-0 line that starts with no date, no statement's keyword and nothing
 * a blank, `;`, skipped line or byte-order mark starts with, or with a tag;
 * a statement's line with another keyword or a date later on it; a dated
 * line with a keyword or another date later on it (w31-routine/287); or an indented
 * line with a statement's keyword, or a date and what may be a flag or a
 * keyword, on it, first or later (w31-routine/289). The cheap test before a file's
 * lines are read (w31-routine/285).
 */
const MAY_RECOVER_RE = withStockLines(
  new RegExp(
    String.raw`^(?:(?!(?:${STATEMENT_KEYWORDS})(?:[ \t\r;]|$))[^\d \t\r\n;*:!&?%#\uFEFF]|#[A-Za-z0-9_/.-]|\d(?!${STOCK_DATE_START})|(?:${STATEMENT_KEYWORDS})[ \t][^\n;]*?(?:${STATEMENT_KEYWORDS}|${STOCK_DATE_START})|${STOCK_DATE_START}[^\n]*?(?:${STATEMENT_KEYWORDS}|${STOCK_DATE_START})|[ \t]+(?:[^ \t\r\n;][^\n]*?)?(?:${STATEMENT_KEYWORDS}|\d{4,}[-/]\d+[-/]\d+[ \t]*[*!&#?%A-Za-z]))`,
    "mu",
  ),
);
const TAG_LINE_START_RE = /^#[A-Za-z0-9_/.-]/u;
const DATED_LINE_RE = new RegExp(String.raw`^${SOURCE_DATE}\b`, "u");

/**
 * `source` (after {@link withoutStrayQuoteDirectives}) with each declaration
 * stock's parser reads past an error written from its line's start, the
 * columns before it moved to after its date or keyword, so the line keeps its
 * length (w31-routine/269, w31-routine/285, see `tag-lines.ts`). Stock's parser, recovering
 * from a syntax error, drops each token up to a date and the flag or keyword
 * after it, or a statement's keyword, and reads the directive or statement
 * that starts there with its indented lines. So it books the coffee on
 * `#review 2026-08-30 * "Coffee"`, `// 2026-08-30 * "Coffee"` or `old
 * 2026-08-30 * "Coffee"`, loads the file of `// include "2024.bean"` and
 * `option "title" "x" include "2024.bean"`, and applies `TODO: pushtag
 * #trip`; an indented `include` or date in a dated directive, first on its
 * line or after a posting's or a metadata line's fields (`  Assets:Cash
 * -5.00 USD 2026-08-30 * "Coffee"`, a lost line break, w31-routine/289), drops the
 * directive, which the engine is then handed as spaces. A statement stock
 * refuses in turn (`// include "x" junk`) is read as no declaration. Every
 * line and every offset stays where it was. rustledger 0.24 refuses
 * each such line, and the postings below it with it. Any other tag line is
 * written as a `;` comment; any other line is left as it is. A string a tag
 * line opens before any declaration, which runs on into the lines below, is
 * already blank.
 */
export function withDeclarationsRecovered(source: string): string {
  if (!MAY_RECOVER_RE.test(source)) return source;
  const lines = source.split("\n");
  let inString = false;
  let changed = false;
  /** The first line of the dated directive the line read goes on, or -1. */
  let dated = -1;
  /** Whether that directive is a transaction, whose lines may be postings or tags. */
  let transaction = false;
  lines.forEach((line, index) => {
    if (inString) {
      inString = endsInsideString(line, true);
      return;
    }
    const indented = line[0] === " " || line[0] === "\t";
    if (line.trim() === "") {
      dated = -1;
      return;
    }
    let stop: TagLineStop | undefined;
    if (indented) {
      stop =
        dated === -1
          ? undefined
          : indentedLineRecovery(line, transaction)?.stop;
    } else {
      stop = columnZeroStop(line);
    }
    const read = declarationRead(line, stop);
    if (read === undefined) {
      if (!indented) {
        // A dated line whose declaration stock refuses in turn (`2026-08-30
        // * "a" include "x" junk`) still holds the lines indented under it.
        dated = DATED_LINE_RE.test(line) ? index : -1;
        transaction = dated !== -1 && opensTransaction(line);
      }
      if (stop !== undefined && TAG_LINE_START_RE.test(line)) {
        lines[index] = `;${line.slice(1)}`;
        changed = true;
      } else if (!isSkippedLine(line)) {
        inString = endsInsideString(line, false);
      }
      return;
    }
    // Stock's parser drops the directive a declaration is indented in. Its
    // lines are blanked with spaces, so every offset stays where it was.
    if (indented) {
      for (let at = dated; at < index; at += 1) {
        lines[at] = " ".repeat(lines[at]!.length);
      }
    }
    changed = true;
    lines[index] = read.line;
    dated = read.dated ? index : -1;
    transaction = read.dated && opensTransaction(read.line);
    inString = endsInsideString(read.line, false);
  });
  return changed ? lines.join("\n") : source;
}

/**
 * `source` with its declarations where {@link parseableFiles} hands them to
 * the engine, every line where it was: a directive with a stray quote or an
 * expression nested too deep blanked, and each declaration stock's parser
 * reads past an error, indented or on another's line, written from its
 * line's start, the directive it drops blank ({@link withDeclarationsRecovered}).
 * The source probe reads its blocks and pushed tags from it (w31-routine/295).
 */
export function withDeclarationsAsRead(source: string): string {
  return withDeclarationsRecovered(
    withoutDeepExpressions(withoutStrayQuoteDirectives(source)),
  );
}

/**
 * A posting flag written against its account (`!Assets:Cash`), its indent and
 * flag captured: first on an indented line, a flag stock's lexer reads as a
 * token of its own, then a capital or a non-ASCII character, which start an
 * account. `#` is left out: stock reads `#Assets` as a tag. Strings and `;`
 * comments are matched whole and left alone.
 */
const FLAG_AGAINST_ACCOUNT_OR_TOKEN_RE = withStockLines(
  /^([ \t]+)([*!&?%])(?=[A-Z]|\P{ASCII})|"(?:[^"\\]|\\.)*"|;[^\n]*/gmu,
);
const FLAG_AGAINST_ACCOUNT_RE = withStockLines(
  /^[ \t]+[*!&?%](?:[A-Z]|\P{ASCII})/mu,
);

/**
 * `source` (after {@link commentSkippedLines}) with a space between each
 * posting flag and the account written against it. Stock's lexer reads `!`,
 * `*`, `&`, `?` and `%` as tokens of their own, so `  !Assets:Cash  -5.00 USD`
 * is a `!` posting, as `  ! Assets:Cash` is. rustledger 0.24 needs the space:
 * it refused the line `parse error: unexpected input` and dropped the posting,
 * so the transaction read unbalanced and each later `balance` on the account
 * failed where `bean-check` reads clean (w31-routine/256). The space is taken from the
 * indent, so the flag moves one column left and the rest of the line keeps its
 * columns; a one-character indent has none to give, and its line grows by one.
 */
export function withFlagsSpacedFromAccounts(source: string): string {
  if (!FLAG_AGAINST_ACCOUNT_RE.test(source)) return source;
  return source.replace(
    FLAG_AGAINST_ACCOUNT_OR_TOKEN_RE,
    (token, indent: string | undefined, flag: string | undefined) =>
      indent === undefined
        ? token
        : `${indent.length > 1 ? indent.slice(1) : indent}${flag} `,
  );
}

/**
 * A date as stock's lexer reads one ({@link SOURCE_DATE}), where no account,
 * tag, link, currency or number runs into it ({@link DATE_TOKEN_START}).
 * Strings and `;` comments are matched whole and left alone.
 */
const STOCK_DATE_OR_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`${DATE_TOKEN_START}(${SOURCE_DATE})|"(?:[^"\\]|\\.)*"|;[^\n]*`,
    "gu",
  ),
);
/** A date part longer than the engine reads: the cheap test first. */
const LONG_DATE_PART_RE = /\d{5}[-/]\d+[-/]\d|\d{4}[-/](?:\d{3}|\d+[-/]\d{3})/u;

/**
 * `source` (after {@link commentSkippedLines}) with each date the engine's
 * lexer cannot read written as one it reads ({@link engineSpelling}). Stock
 * reads the year from four digits or more and the month and day from any
 * number, each with `int()`, so `2026-01-005`, `2026-001-05` and
 * `02026-01-05` are 2026-01-05, and `bean-check` 3.2.3 reads them clean.
 * rustledger 0.24 reads a four-digit year and a month and day of one or two
 * digits only: a directive so dated was `parse error: unexpected input` and
 * lost, a cost date lost its transaction, and a metadata or `custom` value
 * read as the number 5 (w31-routine/258). The date is padded with spaces to its
 * length, so no other column moves.
 */
export function withStockDates(source: string): string {
  if (!LONG_DATE_PART_RE.test(source)) return source;
  return source.replace(
    STOCK_DATE_OR_TOKEN_RE,
    (token, date: string | undefined) =>
      date === undefined ? token : engineSpelling(date).padEnd(token.length),
  );
}

/**
 * A `%` where Beancount's lexer reads a flag, what comes before it captured:
 * right after a dated line's date, or first on an indented line, where it is
 * a posting's flag or stock's syntax error. Strings and `;` comments are
 * matched whole and left alone; a column-0 `%` line is already a comment.
 */
const PERCENT_FLAG_OR_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`^((?:${SOURCE_DATE})?[ \t]+)%|"(?:[^"\\]|\\.)*"|;[^\n]*`,
    "gmu",
  ),
);
/** What a dated line's date, or an indented line's indent, is followed by. */
const FLAG_SLOT_RE = withStockLines(
  new RegExp(String.raw`^(?:${SOURCE_DATE})?[ \t]+(\S)`, "gmu"),
);
/**
 * Flags the engine reads in place of `%`. A capital only where every `%` is
 * followed by a space, a tab, a line break or the end of its file, once a
 * posting's `%` written against its account is spaced
 * ({@link withFlagsSpacedFromAccounts}), since `QAssets:Cash` is an account;
 * none of `PSTCURM`, which Beancount gives meanings. The engine reads a bare
 * `2026-01-17 Q` header, at the end of its line or its file, as flag `Q`
 * (w31-routine/303).
 */
const PERCENT_STAND_INS = ["&", "?", ..."QXYZWVKJHGFDBNOL"];
/** What may follow a `%` a capital stands in for: nothing it would join. */
const SPACED_AFTER_FLAG = new Set([" ", "\t", "\r", "\n"]);
const standIns = new WeakMap<FileMap, string | null>();

function freeStandIn(files: FileMap): string | null {
  const sources = Object.values(files).filter(
    (content) => content !== UNDECODABLE_SOURCE,
  );
  let spaced = true;
  let written = false;
  for (const source of sources) {
    if (!source.includes("%")) continue;
    const commented = withFlagsSpacedFromAccounts(
      commentSkippedLines(
        withDeclarationsRecovered(withoutStrayQuoteDirectives(source)),
      ),
    );
    for (const match of commented.matchAll(PERCENT_FLAG_OR_TOKEN_RE)) {
      if (match[1] === undefined) continue;
      written = true;
      // The end of the file ends a `%` as a line break does.
      const after = commented[match.index + match[0].length] ?? "\n";
      if (!SPACED_AFTER_FLAG.has(after)) spaced = false;
    }
  }
  if (!written) return null;
  const used = new Set<string>();
  for (const source of sources) {
    for (const match of source.matchAll(FLAG_SLOT_RE)) used.add(match[1]!);
  }
  return (
    PERCENT_STAND_INS.find(
      (flag) => !used.has(flag) && (spaced || flag === "&" || flag === "?"),
    ) ?? null
  );
}

/**
 * The flag the engine is handed for each `%` flag in `files`, or `undefined`
 * when none is written or every stand-in is a flag the files use. Beancount's
 * lexer reads `%` as a flag, as it reads `!`, `&`, `#` and `?`; rustledger
 * 0.24 reads it as a comment, so an indented `% Assets:Cash -10 USD` posting
 * was dropped without a word, and a `2026-08-30 % "payee"` transaction was
 * refused `parse error: unexpected input` (w31-routine/192). The stand-in is a flag
 * no dated or indented line of `files` starts with, so reading it back as `%`
 * never takes a real flag for one.
 */
export function percentFlagStandIn(files: FileMap): string | undefined {
  let standIn = standIns.get(files);
  if (standIn === undefined) {
    standIn = freeStandIn(files);
    standIns.set(files, standIn);
  }
  return standIn ?? undefined;
}

/**
 * `source` (after {@link commentSkippedLines}) with each `%` flag written as
 * `standIn`, one character for one, so no line or column moves. An indented
 * `%` line that is no posting becomes the engine's parse error, as it is
 * stock's, instead of a comment.
 */
export function withPercentFlags(source: string, standIn: string): string {
  if (!source.includes("%")) return source;
  return source.replace(
    PERCENT_FLAG_OR_TOKEN_RE,
    (token, head: string | undefined) =>
      head === undefined ? token : `${head}${standIn}`,
  );
}

/**
 * `directives` with each transaction or posting flag the engine read as
 * `standIn` read as the `%` written, in place.
 */
function withPercentFlagsRead(
  directives: DirectiveJson[],
  standIn: string | undefined,
): DirectiveJson[] {
  if (standIn === undefined) return directives;
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    if (directive.flag === standIn) directive.flag = "%";
    for (const posting of directive.postings) {
      if (posting.flag === standIn) posting.flag = "%";
    }
  }
  return directives;
}

/** BQL's flag columns, as the engine names them: a transaction's and a posting's. */
const FLAG_COLUMNS = new Set(["flag", "posting_flag", "entry.flag"]);

/**
 * `result` with each `flag` or `posting_flag` cell the engine read as
 * `standIn` read as the `%` written, in place. An aliased or computed flag
 * keeps the stand-in, and a filter on `'%'` matches nothing.
 */
export function withPercentFlagCells(
  result: QueryResult,
  standIn: string | undefined,
): QueryResult {
  if (standIn === undefined) return result;
  const at = result.columns.flatMap((column, index) =>
    FLAG_COLUMNS.has(column.toLowerCase()) ? [index] : [],
  );
  for (const row of result.rows) {
    for (const index of at) if (row[index] === standIn) row[index] = "%";
  }
  return result;
}

const LEADING_DOT_NUMBER_RE = /(?<![\w.:#^])\.\d/u;
const LEADING_DOT_OR_TOKEN_RE = withStockLines(
  /"(?:[^"\\]|\\.)*"|;[^\n]*|(?<![\w.:#^])\.(?=\d)/gu,
);

/**
 * `source` with a number written without its leading zero (`.5`, `-.5`,
 * `+.5`) given one. Beancount's lexer refuses `.5`: its number rule needs a
 * leading digit, so it answers `Invalid token: '.5'` and drops the directive,
 * and `stockSyntaxErrors` reports that error at each dot found here (w31-routine/121).
 * rustledger 0.24 rejects the dot too, then keeps the posting with the number
 * 5 and drops the sign, so Home, Accounts and Reports totalled ten times the
 * amount written (w21/969); with the zero, the figure is the one the writer
 * meant while the error says the text is wrong. Strings and `;` comments are
 * matched first and left as they are, and a dot after a letter, digit, `:`,
 * `#` or `^` is part of something else.
 */
export function withLeadingZeros(source: string): string {
  if (!LEADING_DOT_NUMBER_RE.test(source)) return source;
  return source.replace(LEADING_DOT_OR_TOKEN_RE, (token) =>
    token === "." ? "0." : token,
  );
}

/** The offset of each dot {@link withLeadingZeros} gives a zero, in order. */
export function leadingDotOffsets(source: string): number[] {
  if (!LEADING_DOT_NUMBER_RE.test(source)) return [];
  const offsets: number[] = [];
  for (const match of source.matchAll(LEADING_DOT_OR_TOKEN_RE)) {
    if (match[0] === ".") offsets.push(match.index);
  }
  return offsets;
}

/**
 * `source` with each block that holds a stray quote, and each other line that
 * holds one with the indented lines below it, blanked, line breaks kept, so
 * no line moves (w31-routine/266, see `stray-quotes.ts`). Stock's lexer reads a `"`
 * inside an invalid token (`"Dell 27" Monitor"`) as part of that token, and
 * its parser drops the directive; the engine opened a string there that ran
 * to the next `"` in the file, so each later directive was lost.
 * `stockSyntaxErrors` reports stock's lexer errors on the lines blanked, so
 * none leaves without a word. It runs first, so every scanner after it reads
 * the strings stock reads.
 */
export function withoutStrayQuoteDirectives(source: string): string {
  const ranges = strayQuoteLineRanges(source);
  if (ranges.length === 0) return source;
  const lines = source.split("\n");
  for (const [start, end] of ranges) lines.fill("", start, end);
  return lines.join("\n");
}

/** A line that starts with a statement's keyword (at column 0, behind a BOM, or indented), as stock's lexer reads one. */
const STATEMENT_LINE_RE = withStockLines(
  new RegExp(
    String.raw`^\uFEFF?[ \t]*${STATEMENT_KEYWORD_RE.source.slice(1)}`,
    "mu",
  ),
);

/**
 * `source` with each `option`, `include`, `plugin` and tag or metadata stack
 * statement stock refuses blanked, its line breaks kept (w31-routine/243,
 * w31-routine/286, w31-routine/604).
 * Stock drops a statement at its syntax error or at a token its lexer cannot
 * read (`stockSyntaxErrors` reports either, `stockRefusesStatement`), so
 * `include "2024.bean" "2025.bean"`, `include "2024.bean" # archived`,
 * `include "2024.bean" archived`, or standalone indented `  include "2024.bean"
 * extra` loads no file, `plugin "…" extra` runs nothing, `pushmeta trip: "a"
 * "b"` pushes nothing and a `popmeta trip:` below pops a key never pushed. The
 * engine loaded the file, ran the plugin and pushed `"a"` onto every entry
 * under it. A statement with a bool spelled `true`, `True`, `false` or `False`
 * (`pushmeta reviewed: true`, w31-routine/248) or a date that is no calendar
 * day (`pushmeta due: 2026-02-30`, w31-routine/259) is one stock refuses too,
 * and so is one with a token written against its keyword (`includes
 * "2024.bean"`, `pushtag1 #trip`, `options "booking_method" "LIFO"`,
 * w31-routine/294), which the engine read as the statement: it loaded the file,
 * set the option, and pushed or popped the tag.
 */
export function withoutRefusedStatements(source: string): string {
  if (!STATEMENT_LINE_RE.test(source)) return source;
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = bom === "" ? source : source.slice(1);
  let lines: string[] | undefined;
  for (const block of probeBlocks(body)) {
    // A block with no date starts with a statement's keyword (column-0 or
    // standalone indented outside any dated directive, w31-routine/604).
    if (block.isDated) continue;
    if (!stockRefusesStatement(block.text.split("\n", 1)[0]!)) continue;
    lines ??= body.split("\n");
    // Its indented lines go with it: stock's parser, quiet after its error,
    // drops them unheard, where the engine refused each one left alone. Lines
    // a declaration may start on, which stock may read, are left as they are.
    // For a standalone indented block, `probeBlocks` already caps `endLine` at
    // `headerEndLine + 1`, so only the refused statement line(s) are blanked.
    const tail = lines.slice(block.headerEndLine + 1, block.endLine);
    lines.fill(
      "",
      block.startLine,
      tail.some(mayHoldDeclaration) ? block.headerEndLine + 1 : block.endLine,
    );
  }
  return lines === undefined ? source : bom + lines.join("\n");
}

/**
 * `source` with each dated directive that holds a bool spelled `true`,
 * `True`, `false` or `False` blanked, its line breaks kept, so no line moves
 * (w31-routine/248, see `lowercase-bools.ts`). Stock's lexer refuses the word and its
 * parser drops the directive, so its postings, its `open` and its
 * check_closing marker count nowhere; the engine read it as a bool.
 * `stockSyntaxErrors` reports `Invalid token` at the same offsets, so the
 * directive never leaves without a word; the engine's own errors in it leave
 * with it.
 */
export function withoutLowercaseBoolDirectives(source: string): string {
  return withoutDirectivesHolding(source, lowercaseBoolOffsets(source));
}

/**
 * `source` with each dated directive that holds a date stock's lexer refuses
 * blanked, its own date included, line breaks kept, so no line moves
 * (w31-routine/259, see `refused-dates.ts`). Stock's parser drops the directive, so
 * its postings count nowhere; the engine read a metadata or `custom` value
 * as `null` or a difference of numbers, and a cost's date as the
 * transaction's. `stockSyntaxErrors` reports stock's `ValueError` at the
 * same offsets, so the directive never leaves without a word; the engine's
 * own errors in it leave with it.
 */
export function withoutRefusedDateDirectives(source: string): string {
  return withoutDirectivesHolding(
    source,
    refusedDates(source).map(({ offset }) => offset),
  );
}

/**
 * `source` with each directive or statement that holds a number expression
 * nested past `MAX_EXPRESSION_DEPTH` blanked, with its indented lines, and
 * any other line that holds one, line breaks kept, so no line moves
 * (w31-routine/293, see `deep-expressions.ts`). The engine's parser overflows its
 * stack on one, and the whole load failed. `stockSyntaxErrors` reports each,
 * so the directive never leaves without a word.
 */
export function withoutDeepExpressions(source: string): string {
  const deep = deepExpressions(source);
  if (deep.length === 0) return source;
  const held = new Set(deep.map(({ line }) => line));
  const lines = source.split("\n");
  for (const block of splitIntoBlocks(source)) {
    for (let at = block.startLine; at < block.endLine; at += 1) {
      if (!held.has(at)) continue;
      lines.fill("", block.startLine, block.endLine);
      break;
    }
  }
  for (const line of held) lines[line] = "";
  return lines.join("\n");
}

/**
 * `source` with each dated directive that holds one of `offsets` (in order)
 * blanked, its line breaks kept.
 */
function withoutDirectivesHolding(source: string, offsets: number[]): string {
  if (offsets.length === 0) return source;
  const heldLines = new Set<number>();
  let line = 0;
  let lineStart = 0;
  for (const offset of offsets) {
    for (
      let newline = source.indexOf("\n", lineStart);
      newline !== -1 && newline < offset;
      newline = source.indexOf("\n", lineStart)
    ) {
      line += 1;
      lineStart = newline + 1;
    }
    heldLines.add(line);
  }
  let lines: string[] | undefined;
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated) continue;
    for (let at = block.startLine; at < block.endLine; at += 1) {
      if (!heldLines.has(at)) continue;
      lines ??= source.split("\n");
      lines.fill("", block.startLine, block.endLine);
      break;
    }
  }
  return lines === undefined ? source : lines.join("\n");
}

/** Two signs, or one and a blank, before a number or a `(`. */
const SIGN_RUN = String.raw`[-+](?:[ \t]*[-+][ \t]*|[ \t]+)(?:[\d(]|\.\d)`;
const SIGN_RUN_RE = new RegExp(SIGN_RUN, "u");
const SIGN_RUN_OR_QUOTED_RE = withStockLines(
  new RegExp(String.raw`"(?:[^"\\]|\\.)*"|;[^\n]*|(${SIGN_RUN})`, "gu"),
);
/**
 * A string, a comment, a date, a word a `-` can be part of (an account, a
 * currency, a tag, a link, a key) or a number, matched whole; or the signs
 * before a number or a `(`: after a number or `)` with the first of them, the
 * binary operator, captured apart, or otherwise two or more of them, or one
 * and a blank, not first on a line, which would then be indented.
 */
const SIGN_RUN_OR_TOKEN_RE = withStockLines(
  new RegExp(
    [
      String.raw`"(?:[^"\\]|\\.)*"`,
      String.raw`;[^\n]*`,
      String.raw`\d{4,}[-/]\d+[-/]\d+`,
      String.raw`[\p{L}_#^][\p{L}\p{M}\p{N}_#^'./:-]*`,
      String.raw`((?:\d[\d,]*(?:\.\d*)?|\))[ \t]*[-+])((?:[ \t]*[-+])*[ \t]*)(?=[\d(]|\.\d)`,
      String.raw`(?<=[^\n])(?<![-+][ \t]*)((?:[-+][ \t]*){2,}|[-+][ \t]+)(?=[\d(]|\.\d)`,
      String.raw`\d[\d,]*(?:\.\d*)?`,
    ].join("|"),
    "gu",
  ),
);

/**
 * Whether `source` has two signs, or one and a blank, before a number outside
 * its strings and comments: a narration's `- 5` alone costs no full scan.
 */
function mayHoldSignRun(source: string): boolean {
  if (!SIGN_RUN_RE.test(source)) return false;
  for (const match of source.matchAll(SIGN_RUN_OR_QUOTED_RE)) {
    if (match[1] !== undefined) return true;
  }
  return false;
}

/** `signs` written as the one sign they come to, against what follows. */
function oneSign(signs: string): string {
  const minuses = signs.split("-").length - 1;
  const sign = signs.trim() === "" ? "" : minuses % 2 === 1 ? "-" : "+";
  return " ".repeat(signs.length - sign.length) + sign;
}

/**
 * `source` with each run of unary signs written as the one sign it comes to,
 * `-` for an odd number of minuses and `+` otherwise, against its number:
 * `--5.00` is ` +5.00`, `- -5.00` is `  +5.00`, `-+5` is ` -5`, `5 - --2` is
 * `5 -  +2` and `5 * - 2` is `5 *  -2`. Beancount's grammar reads a sign as a
 * unary operator over any number expression, so signs stack and may stand
 * apart from their number: an importer that negates a cell already written
 * `-42.10` writes a 42.10 refund. rustledger 0.24 refuses a second sign at the
 * start of an amount or after an operator, and a sign set apart from its
 * number after an operator, then keeps the posting with only the sign nearest
 * its number, or with the number before the operator, so the refund counted as
 * a 42.10 charge (w31-routine/227). Strings, `;` comments, dates and words
 * (`Assets:A--B`, a `X--5` currency, `#a--b`) are matched first and left as
 * they are; the signs become spaces, so no line or column moves. The live
 * check is `scripts/stacked-signs.ts`.
 */
export function withCollapsedSigns(source: string): string {
  if (!mayHoldSignRun(source)) return source;
  return source.replace(
    SIGN_RUN_OR_TOKEN_RE,
    (
      token,
      operand: string | undefined,
      after: string | undefined,
      run: string | undefined,
    ) => {
      if (operand !== undefined) return operand + oneSign(after!);
      return run === undefined ? token : oneSign(run);
    },
  );
}

/** `"infer_tolerance_from_cost"` as written in a string literal, with any non-control escape (`\o`, `\_`, …). */
const ESCAPED_TOLERANCE_FROM_COST_NAME = [..."infer_tolerance_from_cost"]
  .map((ch) =>
    ch === "n" || ch === "r" || ch === "t" ? ch : String.raw`\\?${ch}`,
  )
  .join("");
const TOLERANCE_FROM_COST_RE = withStockLines(
  new RegExp(
    String.raw`^[ \t]*option[ \t]*"${ESCAPED_TOLERANCE_FROM_COST_NAME}"`,
    "mu",
  ),
);
const TOLERANCE_FROM_COST_OR_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`^([ \t]*option[ \t]*"((?:[^"\\\n]|\\[^\n])*)"[ \t]*)"((?:[^"\\\n]|\\[^\n])*)"(?=[ \t\r]*(?:;[^\n]*)?$)|"(?:[^"\\]|\\.)*"|;[^\n]*`,
    "gmu",
  ),
);

/**
 * `source` with each `option "infer_tolerance_from_cost"` value the engine
 * refuses written as the `TRUE` or `FALSE` Beancount reads it as. Beancount
 * has no converter for this option: its `option()` reads `true` or `on` in
 * any case, or `1`, as true and every other value as false, with no error.
 * rustledger 0.24 takes `true` or `false` in any case, `1` or `0`, and
 * leaves the flag off for anything else, so `on` lost the cost tolerance a
 * buy needs to balance (w31-routine/139). Both strings' Beancount escapes are
 * decoded and spacing around the string tokens is optional (w31-routine/561),
 * so `option "infer_t\olerance_from_cost" "on"`,
 * `option "infer_tolerance_from_cost" "\on"` and `option"…""…"` are rewritten
 * too, while `"o\n"` (decoded `"o\n"`, not `"on"`) becomes `"FALSE"`. Strings
 * and `;` comments are matched whole, so an option line inside a multi-line
 * string is left as it is; a value with a line break is not rewritten, so no
 * line moves.
 */
export function withStockToleranceFromCost(source: string): string {
  if (!TOLERANCE_FROM_COST_RE.test(source)) return source;
  return source.replace(
    TOLERANCE_FROM_COST_OR_TOKEN_RE,
    (
      token,
      head: string | undefined,
      rawName: string | undefined,
      rawValue: string | undefined,
    ) => {
      if (
        head === undefined ||
        rawName === undefined ||
        rawValue === undefined
      ) {
        return token;
      }
      if (decodeStringLiteral(rawName) !== "infer_tolerance_from_cost") {
        return token;
      }
      const lower = decodeStringLiteral(rawValue).toLowerCase();
      if (["true", "false", "1", "0"].includes(lower)) return token;
      return `${head}"${lower === "on" ? "TRUE" : "FALSE"}"`;
    },
  );
}

/** An `option` line's keyword, name and value, each string on the line. */
const OPTION_HEAD = String.raw`[ \t]*option[ \t]*"(?:[^"\\\r\n]|\\.)*"[ \t]*"(?:[^"\\\r\n]|\\.)*"`;
/**
 * Something other than a comment after the value, made of whole strings and
 * other text, then any comment: a string that runs on to the next line is
 * left alone, so blanking the line can open no string.
 */
const OPTION_TRAILER = String.raw`[ \t]*(?=[^\s;])(?:[^"\r\n;]|"(?:[^"\\\r\n]|\\.)*")*(?:;[^\r\n]*)?$`;

/**
 * One line holding an `option` with text after its value
 * (`option "operating_currency" "EUR" "USD"`), the option's part captured.
 * Read it only on a line that starts outside a string.
 */
export const OPTION_WITH_TRAILER_RE = withStockLines(
  new RegExp(`^(${OPTION_HEAD})${OPTION_TRAILER}`, "u"),
);
const OPTION_WITH_TRAILER_ANYWHERE_RE = withStockLines(
  new RegExp(`^${OPTION_HEAD}${OPTION_TRAILER}`, "mu"),
);
const OPTION_WITH_TRAILER_OR_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`^${OPTION_HEAD}${OPTION_TRAILER}|"(?:[^"\\]|\\.)*"|;[^\n]*`,
    "gmu",
  ),
);

/** Whether `source` may hold an option line with text after its value. */
export function mayHoldOptionWithTrailer(source: string): boolean {
  return OPTION_WITH_TRAILER_ANYWHERE_RE.test(source);
}

/**
 * `source` with each `option` line that has text after its value blanked.
 * Beancount's grammar ends an option at its value, so the line is a syntax
 * error (`stockSyntaxErrors` reports it) and the option is not applied, in
 * the entry file or an included one. rustledger 0.24 applies it, with or
 * without an error, so `option "operating_currency" "EUR" "USD"` added EUR
 * to the operating currencies stock and `bea` read without it (w31-routine/184).
 * Strings and `;` comments are matched whole, so a line inside a multi-line
 * string is left as it is; the line break stays, so no line moves.
 */
export function withoutOptionsWithTrailers(source: string): string {
  if (!mayHoldOptionWithTrailer(source)) return source;
  return source.replace(OPTION_WITH_TRAILER_OR_TOKEN_RE, (token) =>
    token.startsWith('"') || token.startsWith(";") ? token : "",
  );
}

/**
 * A total cost, its labels matched whole (including multiline quoted labels,
 * w31-routine/592) and with no `#` or `;` outside them: `{{500 USD, "lotA"}}`,
 * its inside captured. Unquoted newlines remain excluded.
 */
const TOTAL_COST = String.raw`\{\{((?:[^{}#;"\n]|"(?:[^"\\]|\\.)*")*)\}\}`;
const TOTAL_COST_OR_TOKEN_RE = withStockLines(
  new RegExp(String.raw`"(?:[^"\\]|\\.)*"|;[^\n]*|${TOTAL_COST}`, "gu"),
);
/** A label or a date read whole, a number with its thousands commas, or a comma. */
const COST_COMMA_RE = withStockLines(
  /"(?:[^"\\]|\\.)*"|\d{4,}[-/]\d+[-/]\d+|\d[\d,]*\d|(,)/gu,
);
/** A cost's label, date or merge `*`, alone between its commas. */
const COST_OTHER_PART_RE = withStockLines(
  /^\s*(?:"(?:[^"\\]|\\.)*"|\d{4,}[-/]\d+[-/]\d+|\*)\s*$/u,
);
/** A date, which Beancount's lexer prefers to a number it starts with. */
const DATE_TOKEN_RE = /^\d{4,}[-/]\d+[-/]\d+/u;
/** A number as Beancount lexes it: `5`, `1,000.50`, `5.`. */
const NUMBER_TOKEN_RE = /^(?:\d[\d,]*\d|\d)(?:\.\d*)?/u;

/**
 * Whether `text` is one number or one expression of numbers, signs, `+ - * /`
 * and balanced parentheses, as Beancount's grammar reads a cost number, so a
 * malformed one is never rewritten or blanked out of its syntax error.
 */
function isNumberExpression(text: string): boolean {
  let rest = text.trim();
  let depth = 0;
  let operand = true;
  while (rest !== "") {
    const next = rest[0];
    if (operand && (next === "-" || next === "+" || next === "(")) {
      if (next === "(") depth += 1;
      rest = rest.slice(1);
    } else if (operand) {
      const number = NUMBER_TOKEN_RE.exec(rest);
      if (number === null || DATE_TOKEN_RE.test(rest)) return false;
      rest = rest.slice(number[0].length);
      operand = false;
    } else if (next === ")" && depth > 0) {
      depth -= 1;
      rest = rest.slice(1);
    } else if ("+-*/".includes(next)) {
      operand = true;
      rest = rest.slice(1);
    } else {
      return false;
    }
    rest = rest.trimStart();
  }
  return !operand && depth === 0;
}

type CostPartKind = "other" | "full" | "number" | "currency" | "invalid";

/** Keywords stock's lexer reads as bool/null, never as a cost currency. */
const COST_KEYWORDS = new Set(["TRUE", "FALSE", "NULL"]);
/** A stock currency or lone capital, as Beancount's cost grammar accepts it. */
const COST_CURRENCY = String.raw`(?:${STOCK_CURRENCY}|[A-Z])`;
const COST_CURRENCY_PART_RE = new RegExp(
  String.raw`^\s*(${COST_CURRENCY})\s*$`,
  "u",
);
/**
 * A cost's amount: a number expression followed by a currency, the space
 * between them optional (`500 USD`, `500USD`, `( 250 * 2 ) USD`,
 * `+ ( 500 ) USD`), its expression captured for {@link isNumberExpression}
 * (w31-routine/581).
 */
const COST_AMOUNT_PART_RE = new RegExp(
  String.raw`^\s*([\d,.+\-*/() \t\r]*?)(${COST_CURRENCY})\s*$`,
  "u",
);

/** Classify one comma-separated part of a total-cost spec without `#`. */
function classifyCostPart(part: string): CostPartKind {
  if (COST_OTHER_PART_RE.test(part)) return "other";
  const amount = COST_AMOUNT_PART_RE.exec(part);
  if (
    amount !== null &&
    !COST_KEYWORDS.has(amount[2]!) &&
    isNumberExpression(amount[1]!)
  ) {
    return "full";
  }
  const currency = COST_CURRENCY_PART_RE.exec(part);
  if (currency !== null && !COST_KEYWORDS.has(currency[1]!)) {
    return "currency";
  }
  if (isNumberExpression(part)) return "number";
  return "invalid";
}

/** Prefix `0 # ` onto an amount part after its leading whitespace. */
function withZeroPerUnit(part: string): string {
  const lead = part.length - part.trimStart().length;
  return `${part.slice(0, lead)}0 # ${part.slice(lead)}`;
}

/**
 * The compound `{… 0 # T C …}` Beancount reads the total cost `{{…}}` with
 * inside `inner` as, or `undefined` when `inner` is a syntax error, has no
 * amount, or has a single amount missing a number or currency. When a total
 * cost repeats amount components (`{{500 USD, 500 USD}}`, `{{USD, 500 USD}}`),
 * stock keeps only the first amount and reports `Duplicate cost` for the rest
 * (`postingSyntaxErrors` on the original source); dropping the duplicate amount
 * parts here keeps raw `{{…}}` from reaching rustledger 0.24 and panicking on
 * short covers or misbooking long sales (w31-routine/592).
 */
function compoundTotalCost(inner: string): string | undefined {
  const commas = [...inner.matchAll(COST_COMMA_RE)]
    .filter((match) => match[1] !== undefined)
    .map((match) => match.index);
  const starts = [0, ...commas.map((at) => at + 1)];
  const parts = starts.map((start, at) =>
    inner.slice(start, commas[at] ?? inner.length),
  );
  const kinds = parts.map(classifyCostPart);
  if (kinds.includes("invalid")) return undefined;
  const amounts = kinds.flatMap((kind, at) => (kind !== "other" ? [at] : []));
  if (amounts.length === 0) return undefined;
  const first = amounts[0]!;
  if (amounts.length === 1 && kinds[first] !== "full") return undefined;
  const rewritten = parts.flatMap((part, at) => {
    if (kinds[at] === "other") return [part];
    if (at !== first) return [];
    return [kinds[first] === "currency" ? part : withZeroPerUnit(part)];
  });
  return `{${rewritten.join(",")}}`;
}

/**
 * `source` with each total cost (`{{500 USD}}`, `{{500 USD, "lotA"}}`,
 * `{{500USD}}`, `{{(250*2) USD}}`, `{{ ( 500 ) USD }}`) written as the
 * compound `{0 # 500 USD}` with its labels, dates and `*` kept in place.
 * Beancount reads the two as one `CostSpec(number_per=0, number_total=500)`.
 * rustledger 0.24 books a reduction written the first way against the sale's
 * date, so `-5 VTI {{500 USD}}` found no lot, was refused `No matching lot`
 * and left out of every balance, and a positive one that covers a short
 * panicked the engine, failing the whole load; the compound books the lot
 * whose per-unit cost is the total over the units, and refuses a total that
 * matches none, as stock does (w31-routine/187, w31-routine/188,
 * w31-routine/581, w31-routine/592). Multiline quoted lot labels stay intact
 * with their line breaks, and repeated amount components keep only the first
 * amount (while `postingSyntaxErrors` reports `Duplicate cost` on the original
 * text). A buy books the same either way. A total that is already a
 * compound, has a single amount with no currency or number, or is a syntax
 * error (`{{500 USD,}}`) stays as written. Strings and `;` comments are matched
 * whole and left as they are; no line moves. Upstream fixed the booking after
 * 0.24 (rustledger#2306, #2325); the live check in
 * `scripts/bare-total-cost-sale.ts` (`verify:rustledger`) shows when the
 * engine no longer needs this.
 */
export function withCompoundTotalCosts(source: string): string {
  if (!source.includes("{{")) return source;
  return source.replace(
    TOTAL_COST_OR_TOKEN_RE,
    (token, inner: string | undefined) =>
      (inner === undefined ? undefined : compoundTotalCost(inner)) ?? token,
  );
}

/**
 * A per-unit cost on one line holding one `#`, its labels matched whole and
 * with no `;` outside them: `{# 5 USD, "c1"}`, its inside captured. A total
 * `{{…}}` is not one.
 */
const COMPOUND_COST = String.raw`(?<!\{)\{(?!\{)((?:[^{}#;"\n]|"(?:[^"\\\n]|\\.)*")*#(?:[^{}#;"\n]|"(?:[^"\\\n]|\\.)*")*)\}(?!\})`;
const COMPOUND_COST_OR_TOKEN_RE = withStockLines(
  new RegExp(String.raw`"(?:[^"\\]|\\.)*"|;[^\n]*|${COMPOUND_COST}`, "gu"),
);
/** `#` as Beancount lexes it: not the start of a tag (`#5`, `#USD`). */
const HASH = String.raw`#(?![A-Za-z0-9_\-/.])`;
/**
 * A compound amount with one number left out, `# 5 USD` or `100 # USD`: what
 * comes before the currency, then the number written, captured.
 */
const ONE_NUMBER_COMPOUND_RE = new RegExp(
  String.raw`^(\s*(?:${HASH}([^#]*?)|([^#]*?)${HASH})\s*)\/?[A-Z][A-Z0-9'._-]*\s*$`,
  "u",
);

/**
 * The cost `{…}` with inside `inner` with its compound amount's number and
 * `#` blanked, or `undefined` when `inner` is not one compound amount with
 * exactly one number written and any labels, dates or `*` between single
 * commas.
 */
function currencyOnlyCompoundCost(inner: string): string | undefined {
  const commas = [...inner.matchAll(COST_COMMA_RE)]
    .filter((match) => match[1] !== undefined)
    .map((match) => match.index);
  const starts = [0, ...commas.map((at) => at + 1)];
  const parts = starts.map((start, at) =>
    inner.slice(start, commas[at] ?? inner.length),
  );
  const compounds = parts.map((part) => ONE_NUMBER_COMPOUND_RE.exec(part));
  const amount = compounds.findIndex((compound) => compound !== null);
  const compound = compounds[amount];
  if (
    !compound ||
    !isNumberExpression(compound[2] ?? compound[3]) ||
    parts.some((part, at) => at !== amount && !COST_OTHER_PART_RE.test(part))
  ) {
    return undefined;
  }
  const head = compound[1].length;
  const start = starts[amount];
  return `{${inner.slice(0, start)}${" ".repeat(head)}${inner.slice(start + head)}}`;
}

/**
 * `source` with each compound cost that leaves one of its two numbers out
 * (`{# 5 USD}`, `{100 # USD, "c1"}`) written as the currency-only cost
 * `{USD}`, its labels, dates and `*` kept in place. Beancount leaves the
 * number out (`MISSING`) and fills it from the transaction's balance: a buy of
 * `10 VTI {# 5 USD}` paid with 1005 USD is a 100.50 USD lot, as `{USD}` is,
 * and a sale matches its lot by currency, date and label only, as `{USD}`
 * does. rustledger 0.24 reads the missing number as zero (upstream keeps that
 * on purpose, rustledger#1943), so that buy booked a 0.50 USD lot and was
 * refused `Transaction does not balance`, and such a sale found no lot
 * (w31-routine/189). The number and `#` become spaces, so no line or column moves.
 *
 * Left as written: `{# USD}` with both numbers out, a full `{100 # 5 USD}`, a
 * `#` Beancount lexes as a tag (`{#5 USD}`, `{100 #USD}`), a malformed number,
 * a second amount, and strings and `;` comments. A short opened with the form
 * (`-10 VTI {# 5 USD}`) reads at the cost its proceeds give, where Beancount
 * refuses it unbalanced by twice the total written: the text cannot tell it
 * from a sale. The live check is `scripts/compound-cost-interpolation.ts`.
 */
export function withCurrencyOnlyCompoundCosts(source: string): string {
  if (!source.includes("#")) return source;
  return source.replace(
    COMPOUND_COST_OR_TOKEN_RE,
    (token, inner: string | undefined) =>
      (inner === undefined ? undefined : currencyOnlyCompoundCost(inner)) ??
      token,
  );
}

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

/** `posting` with a compound `{0 # T C}` cost read as the total `{{T C}}`. */
function totalCostRead(posting: Posting): Posting {
  const number = posting.cost?.number;
  if (number?.kind !== "compound" || number.per_unit !== "0") return posting;
  return {
    ...posting,
    cost: { ...posting.cost, number: { kind: "total", value: number.total } },
  };
}

/**
 * `directives` with each cost the engine kept as the compound `{0 # T C}`
 * read as the total `{{T C}}`, Beancount's one reading of both. Only a
 * posting the engine did not book keeps its cost as written, so a sale that
 * {@link withCompoundTotalCosts} rewrote and that still finds no lot reads in
 * the journal, its entry ID and its context as it did before the rewrite.
 */
export function withTotalCostsRead(
  directives: DirectiveJson[],
): DirectiveJson[] {
  return directives.map((directive) => {
    if (directive.type !== "transaction") return directive;
    const postings = directive.postings.map(totalCostRead);
    return postings.every((posting, at) => posting === directive.postings[at])
      ? directive
      : { ...directive, postings };
  });
}

/**
 * The files the engine parses: undecodable sources read as empty files, a
 * directive or line that holds a stray quote ({@link withoutStrayQuoteDirectives}),
 * a directive that writes an account part the engine cannot start (`:١٢`, see
 * `unreadable-accounts.ts`), a futures currency it reads as a division
 * (`/6E`, see `unreadable-currencies.ts`) or a cost it reads short (`{1 500.00 USD}`, see
 * `cost-read-short.ts`), a bool spelled `true`, `True`, `false` or `False`
 * ({@link withoutLowercaseBoolDirectives}) or a date that is no calendar day
 * (`2026-02-30`, {@link withoutRefusedDateDirectives}) read as blank lines, a
 * directive or line that holds a number expression nested past the engine's
 * stack (`((((…`, {@link withoutDeepExpressions}) read as blank lines, an
 * `include`, `plugin` or stack statement stock refuses (`include "x" "y"`,
 * `plugin "…" extra`, `pushmeta k: "a" "b"`, `pushmeta k: true`,
 * {@link withoutRefusedStatements}) read as a blank line, a
 * declaration stock's parser reads past an error on its line (`#review
 * 2026-08-30 * …`, `// include "x"`, an indented `include` in a transaction)
 * written from the line's start ({@link withDeclarationsRecovered}), a tag
 * line with none read as a comment, a dated directive straight
 * above a column-0 line whose first token stock's lexer refuses
 * (`remember …`, `withoutDirectivesAboveRefusedLines`) read as blank lines,
 * lines Beancount skips
 * read as comments, a posting flag written against its account given a space after it
 * ({@link withFlagsSpacedFromAccounts}), a date the engine's lexer cannot read
 * (`2026-01-005`) written as one it reads ({@link withStockDates}), an option with text after its value
 * read as a blank line, a `name_*` option whose value stock refuses read as a blank line, so the
 * root stays the one stock keeps ({@link withStockRootOptions}), a number without its leading zero given one,
 * a number with two commas after its first digit written as the number stock reads ({@link withDoubleCommasRead}),
 * a run of signs written as the one sign it comes to ({@link withCollapsedSigns}),
 * a number expression that divides written as the number stock gives it
 * ({@link withStockQuotients}), a `custom` value written as an expression
 * (`40 + 10 USD`, `(300) USD`) written as the number stock gives it
 * ({@link withStockCustomValues}),
 * `infer_tolerance_from_cost` spelled as Beancount reads it, a booking method
 * written as the `Booking` name Beancount applies there
 * ({@link withStockBookingMethods}), a cost currency
 * left out written in where the transaction's text gives it
 * ({@link withCostCurrencies}), an elided posting given the number stock
 * books for it where the engine would round it otherwise
 * ({@link withStockInterpolation}), the units a posting leaves out at a
 * compound cost given the number stock books ({@link withStockCompoundUnits}),
 * a total cost written as the compound Beancount reads it as, a compound cost with a number
 * left out written as the currency-only cost Beancount books it as, a `%`
 * flag written as a flag the engine reads ({@link percentFlagStandIn}), each
 * repeat of a tag or a link on a transaction's header read as blanks, a
 * recovered declaration's included, where stock reads a set
 * ({@link withRepeatedHeaderTagsBlank}, w31-routine/417), and, last, after
 * declaration recovery and refused-statement blanking, each glob `include`
 * written as the files Beancount's glob loads for it
 * ({@link withGlobIncludesListed}), since the engine's matches
 * `txns/2025/b.bean` and `y/.draft.bean` for `include "txns/*.bean"` and
 * `include "y/*.bean"` where Beancount's does not (w21/657, w31-routine/247,
 * w31-routine/560).
 * {@link readAsWritten} reads the engine's directives back.
 */
export function parseableFiles(files: FileMap, entryPoint: string): FileMap {
  const standIn = percentFlagStandIn(files);
  const interpolation = interpolationOptions(files[entryPoint]);
  let changed = false;
  const parseable = Object.create(null) as FileMap;
  for (const [path, content] of Object.entries(files)) {
    const commented =
      content === UNDECODABLE_SOURCE
        ? ""
        : withStockDates(
            withFlagsSpacedFromAccounts(
              commentSkippedLines(
                withoutUnreadableCurrencies(
                  withoutUnreadableAccounts(
                    withoutRefusedStatements(
                      withoutCostsReadShort(
                        withoutRefusedDateDirectives(
                          withoutLowercaseBoolDirectives(
                            withoutDirectivesAboveRefusedLines(
                              withDeclarationsAsRead(content),
                              content,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
    const text =
      content === UNDECODABLE_SOURCE
        ? ""
        : withRepeatedHeaderTagsBlank(
            withCurrencyOnlyCompoundCosts(
              withCompoundTotalCosts(
                withStockLotCosts(
                  withStockCompoundUnits(
                    withStockInterpolation(
                      withCostCurrencies(
                        withStockBookingMethods(
                          withStockToleranceFromCost(
                            withStockQuotients(
                              withStockCustomValues(
                                withCollapsedSigns(
                                  withLeadingZeros(
                                    withDoubleCommasRead(
                                      withStockRootOptions(
                                        withoutOptionsWithTrailers(
                                          standIn === undefined
                                            ? commented
                                            : withPercentFlags(
                                                commented,
                                                standIn,
                                              ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                      interpolation,
                    ),
                    files[entryPoint],
                  ),
                ),
              ),
            ),
          );
    if (text !== content) changed = true;
    parseable[path] = text;
  }
  return withGlobIncludesListed(changed ? parseable : files, entryPoint);
}

/**
 * The engine's `directives` for {@link parseableFiles}`(files)` as Beancount
 * reads `files`: a compound cost written for a total read as the total, each
 * `%` flag's stand-in read as `%`, and each `custom` string value's escapes
 * read ({@link withCustomStringsRead}).
 */
export function readAsWritten(
  directives: DirectiveJson[],
  files: FileMap,
): DirectiveJson[] {
  return withPercentFlagsRead(
    withCustomStringsRead(withTotalCostsRead(directives)),
    percentFlagStandIn(files),
  );
}
