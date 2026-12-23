import type { BeancountError, FileMap } from "@rustledger/wasm";
import { midCurrencyTolerancesInLines } from "./balance-tolerance-syntax";
import { indexBlocks } from "./block-index";
import { UNDECODABLE_SOURCE } from "./file-map-loader";
import { costReadShortLine, mayReadCostShort } from "./cost-read-short";
import {
  DEEP_EXPRESSION_HINT,
  DEEP_EXPRESSION_MESSAGE,
  deepExpressions,
} from "./deep-expressions";
import { lowercaseBoolOffsets } from "./lowercase-bools";
import { type RefusedDate, refusedDates } from "./refused-dates";
import {
  commentSkippedLines,
  isSkippedLine,
  leadingDotOffsets,
  mayHoldOptionWithTrailer,
  OPTION_WITH_TRAILER_RE,
} from "./parseable-files";
import { scanDirectives } from "./plugins/collect-plugins";
import {
  postingCurrencyMinus,
  postingKeywordCurrency,
  postingStrayToken,
  postingSyntaxErrors,
  STOCK_ACCOUNT,
  STOCK_CURRENCY,
  stockTokenAt,
} from "./posting-syntax-errors";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import {
  endsInsideString,
  loadedFiles,
  type SourceBlock,
  stockLoadOrder,
  strayQuoteLineRanges,
} from "./source-slice";
import {
  KEPT_DUPLICATE_KEY,
  refusesLineStart,
} from "./parse-refused-directives";
import {
  type DeclarationRead,
  declarationRead,
  statementHint,
  statementSyntaxError,
  stockRefusesStatement,
} from "./stock-statements";
import { misgroupedNumbers } from "./stock-numbers";
import {
  stockLexerErrors,
  strayQuoteTokens,
  withStrayQuotesMasked,
} from "./stray-quotes";
import {
  datedLineError,
  datedLineStop,
  declarationOf,
  indentedLineError,
  indentedLineRecovery,
  refusedLineStop,
  STATEMENT_KEYWORD_RE,
  statementTrailerStop,
  strayIndentStop,
  tagLineStop,
} from "./tag-lines";
import {
  END_OF_LINE,
  SPACE,
  stockTokens,
  type LexedToken,
  type TokenWalk,
  unexpectedAt,
} from "./stock-token-walk";
import { withStockLines } from "./stock-lines";

/**
 * What stock `bean-check` refuses that rustledger 0.24.0 loads without a word
 * (w23-routine/240), reported at their line the way the mid-currency balance
 * tolerance is (w23-routine/197), so every surface that reads the ledger's errors
 * (`checkLedger`, the post-write report, the entry-write gates) sees what
 * `bea check` or a Fava load would:
 *
 *  - an unquoted booking method on `open` (`open Assets:Stock ABC STRICT`;
 *    stock's grammar wants `"STRICT"`: `syntax error, unexpected CURRENCY`);
 *  - a second `commodity` directive for one currency
 *    (`Duplicate commodity directives for 'ZZZ'`, on the later one);
 *  - the same metadata key twice on one transaction or on one posting
 *    (`Duplicate metadata field on entry`, `Duplicate posting metadata field`,
 *    on the transaction's line). Stock checks transactions only: a duplicate
 *    key on an `open` or `commodity` is accepted there, so it is here;
 *  - a posting's negative price, merge cost `{*}`, or second amount, date or
 *    label in one cost spec (w31-routine/120), and its cost and price in two
 *    currencies, per-unit cost inside a total cost, or total price with no
 *    units (w31-routine/148), on the posting's line: see `posting-syntax-errors.ts`;
 *  - a line of tags or links after a transaction's first posting
 *    (`Tags or links not allowed after first Posting`, on the transaction's
 *    line, w31-routine/148). Stock does not apply them; the engine files the
 *    transaction under them;
 *  - a `|` between a transaction header's strings (`Pipe symbol is
 *    deprecated.`, on the header's line, w31-routine/148), unless the file has set
 *    `option "allow_pipe_separator"` true above it. Stock reads that option
 *    per file, in order, so an included file gets no such pass. A `|` after
 *    the header's tags is stock's syntax error instead (`syntax error,
 *    unexpected PIPE`), which the engine loads clean;
 *  - three spellings stock's lexer and grammar refuse (w31-routine/121): an account
 *    with a colon after it (`Assets:Cash:`, `syntax error, unexpected COLON`,
 *    with the tokens stock expected there), which the engine books to
 *    `Assets:Cash`; a string where a dated line's flag goes (`2026-09-02 "x"`,
 *    `syntax error, unexpected STRING`), which the engine reads as a `*`
 *    transaction; and a number with no leading digit (`.50`,
 *    `Invalid token: '.50'`), which `withLeadingZeros` reads as 0.50, where
 *    stock drops the directive (w31-routine/274, below);
 *  - a currency that ends in `.`, `_`, `'` or `-` (`1 QAB.`, `commodity
 *    QAB-`, w31-routine/154). Stock's currency ends in a capital or a digit, so its
 *    lexer reads `QAB` and then `Invalid token: '.'` (the token runs to the
 *    next whitespace, as with `.50`), or a `-` its grammar cannot take
 *    (`syntax error, unexpected MINUS`, with the tokens stock expected there,
 *    at a posting's units, cost or price, an `open` currency list, a
 *    `commodity`, a `price`'s quoted currency, a `balance` or a metadata
 *    value). A `custom` value reads the `-` as the next value's sign, so the
 *    error is at the token after it, and `price QAB- 1.00 USD` is `price QAB
 *    -1.00 USD`, clean. A lone capital is a currency only before whitespace:
 *    `X.` and `X-` are one invalid token each. The engine reads one currency
 *    named `QAB.` and books it;
 *  - three more spellings stock refuses (w31-routine/157). A keyword where a currency
 *    goes (`1 TRUE-`, `ref: 1 TRUE`, `open Assets:Cash NULL`) is `syntax
 *    error, unexpected BOOL` (`NONE` for `NULL`), since stock's lexer reads
 *    the keyword before a currency; the engine books a currency named
 *    `TRUE-`. A lone capital before anything but whitespace (`{1 X}`, `1 X,`,
 *    `X` ending a file, `X` before a CRLF's `\r`) is `Invalid token: 'X}'`;
 *    the engine reads currency `X`. A token after a line's last field (`close
 *    Assets:Cash USD`, `event "a" "b" 1`, `1 QAB -`, `ref: "x" ,`) is `syntax
 *    error, unexpected <TOKEN>`, with the tokens stock expected there, on a
 *    `close`, `commodity`, `pad`, `event`, `query`, `note`, `document`,
 *    `price`, `balance` or `open` line, a metadata value or a posting's
 *    amount, cost or price; the engine skips the token. These lines are read
 *    as stock's lexer reads them, token by token (`stockTokenAt`), and a token
 *    the engine refuses itself there (a tag on a `close`, a link after a
 *    metadata value, a number after a posting's amount) is left alone. A tag
 *    after a metadata value the engine reads clean, so it is reported
 *    (w31-routine/305);
 *  - text after an `option` line's value (`option "operating_currency" "EUR"
 *    "USD"`, `… "EUR" extra`, w31-routine/184): `syntax error, unexpected STRING,
 *    expecting end of file or EOL` at its first token, or `Invalid token:
 *    'extra'`, in any file the entry point loads. Stock does not apply the
 *    option; the engine did, so `parseableFiles` blanks the line and these
 *    errors are the only ones it gets;
 *  - an indented `;` comment or `*` org-mode line that no dated directive's
 *    block holds (w31-routine/240): after a blank or whitespace-only line, a column-0
 *    comment or org-mode line, a non-dated line (`option`, `plugin`,
 *    `include`, `pushtag`, …) or on a file's first line. Stock's grammar takes
 *    an indented line only inside a dated directive's block, so it is `syntax
 *    error, unexpected INDENT` there; the engine skips it. Every other
 *    indented line out there the engine refuses itself;
 *  - a cost the engine reads short (w31-routine/242): a second number in one of its
 *    amounts (`2 QAR {1 500.00 USD}`, a thousands group written with a
 *    space: `syntax error, unexpected NUMBER, expecting RCURL or COMMA`, or
 *    `CAPITAL or CURRENCY` after a `#` number), which the engine skips, and a
 *    second cost or one after the price (`{1 USD} {1500 USD}`, `unexpected
 *    LCURL`), which it reads as the cost or skips. Stock drops the
 *    transaction, so the engine is handed none of it (`cost-read-short.ts`),
 *    and where the first error in it is one only the engine reports, stock's
 *    at the short cost stands in for it;
 *  - a token stock's `cost_spec` refuses before the cost's close (w31-routine/291,
 *    `posting-syntax-errors.ts`): `2 QAR {10.00 | USD}`, `{10.0)0 USD}`,
 *    `{~10.00 USD}`, `{10.00 USD, #lot}`, `{10.00 * USD}`. Stock drops the
 *    transaction; the engine skipped the token and booked the lot. Where it
 *    refuses the token itself (one after the cost's currency), its error
 *    stands (`unlessEngineRefuses`);
 *  - a posting's units or price that end in an operator, a sign or a `(`
 *    (w31-routine/292, `posting-syntax-errors.ts`): `-5.00 +`, `@ 1.10 *`,
 *    `3 @@ 7 -`, `syntax error, unexpected EOL, expecting PLUS or MINUS or
 *    LPAREN or NUMBER` on the next line (`end of file` on a file's last
 *    line), and an operator stock's grammar finds no operand after
 *    (`5 - @ 1 USD`, `unexpected AT`). Stock drops the transaction; the
 *    engine read past the operator, and the scan handed it the transaction
 *    blank without a word. Where it refuses the line itself (`- (`,
 *    `-5.00 + USD`), its error stands (`unlessEngineRefuses`);
 *  - a token after a posting's number that has no currency, in its units or
 *    its price (w31-routine/297, `posting-syntax-errors.ts`): `-3.00 #food`,
 *    `-3.00 ,`, `@ 1 ~`, `syntax error, unexpected TAG, expecting end of file
 *    or EOL or ATAT or AT`, as after a currency. Stock drops the transaction;
 *    the engine skipped the token and booked the leg with its currency
 *    inferred. Where it refuses the line itself (`-3.00 7`, `4.50 , USD`),
 *    its error stands (`unlessEngineRefuses`);
 *  - a token where stock's grammar needs another (w31-routine/243): after an `open`
 *    currency list's comma (`USD,`, `USD,,EUR`, `USD, "FIFO"`), between a
 *    `balance` or `price` amount's number and its currency (`49.75 ~ 0.01,
 *    USD`), and after a number expression's operator or in place of its `)`
 *    (`ref: 1 +`). The engine reads past most; where it raises its own parse
 *    error on the line, that error stands alone (`unlessEngineRefuses`);
 *  - a token in place of a dated directive's field (w31-routine/290): a doubled
 *    keyword (`open open Assets:Bank`, or `openopen`, which stock's lexer
 *    reads as two tokens), a date typed twice, a number, a bool or
 *    punctuation between the keyword and its first field, or before a later
 *    fixed field (`pad Assets:Cash pad Equity:Opening`). Stock's grammar takes
 *    only the account, string or currency there (`syntax error, unexpected
 *    OPEN, expecting ACCOUNT`) and drops the directive; the engine read past
 *    the token, so the account opened and the balance was checked. Where the
 *    engine refuses the token itself (a tag after `open`), its error stands
 *    (`unlessEngineRefuses`);
 *  - an `option`, `plugin`, `include`, `pushtag`, `poptag`, `pushmeta` or
 *    `popmeta` line short of its fields or with one too many (w31-routine/243,
 *    `stock-statements.ts`): `option "title"`, a bare `plugin`, `pushmeta k:
 *    "a" "b"`. Stock drops the statement, so a stack statement it refused is
 *    handed to the engine blank and pushes or pops nothing;
 *  - a column-0 line stock's lexer does not skip (w31-routine/244). It skips a line
 *    that starts with `*`, `#`, `:`, `!`, `&`, `?` or `%` only when another
 *    character follows, and a `#` followed by a tag character is a tag:
 *    `#TODO` is `syntax error, unexpected TAG`, a line holding only `#` is
 *    `unexpected HASH` (`ASTERISK`, `COLON`, `FLAG`), and each invalid token
 *    after the tag is reported too. The engine reads a lone character as a
 *    comment (`commentSkippedLines`). A tag line is read as stock reads it
 *    (w31-routine/269, `tag-lines.ts`): a dated directive or a statement after the
 *    tag is handed to the engine (`withDeclarationsRecovered`), and a string
 *    the line opens before one runs on into the lines below, where stock's
 *    lexer reports each token it cannot read after the string closes
 *    (`stray-quotes.ts`);
 *  - a declaration stock's parser reads past an error on its line (w31-routine/285,
 *    `tag-lines.ts`), which the engine is handed (`withDeclarationsRecovered`):
 *    after a column-0 token it refuses (`// 2026-08-30 * "Coffee"`, `old
 *    include "x"`), what stock says of the line is said before the
 *    declaration, and its parser is heard again once it has read the
 *    declaration clean; after a statement's fields (`option "title" "x"
 *    include "y"`) the statement's error stands; and an indented line of a
 *    dated directive that starts one (`  include "x"`, `  2026-08-30 * …`)
 *    is `syntax error, unexpected INCLUDE, expecting end of file or EOL or
 *    TAG or LINK` (`… or KEY` outside a transaction), where stock drops the
 *    directive, which the engine is handed blank. One run onto a posting's,
 *    a metadata line's or a tags line's fields (`  Assets:Cash -5.00 USD
 *    2026-08-30 * …`, w31-routine/289) is stock's error at the first token it
 *    refuses on the line, the same way;
 *  - a bool spelled `true`, `True`, `false` or `False` (w31-routine/248, see
 *    `lowercase-bools.ts`): stock's bools are `TRUE` and `FALSE`, so its
 *    lexer reads `Invalid token: 'true'` (to the next whitespace: `true,`,
 *    `trueX`) and drops the directive or statement. The engine read a bool,
 *    so it is handed no dated directive or stack statement that holds one;
 *  - a date that is no calendar day (w31-routine/259, see `refused-dates.ts`):
 *    stock's lexer builds each date with `datetime.date`, so `due:
 *    2026-02-30`, a `custom` value `2026-13-01`, a cost's `{6 USD,
 *    2026-13-05}` and a directive's own `2026-02-30` are its `ValueError:
 *    day is out of range for month` (`month must be in 1..12`, `year 0 is
 *    out of range`), and it drops the directive or statement. The engine
 *    read a metadata or `custom` value as `null` or a difference of numbers
 *    and a cost's date as the transaction's, so it is handed no dated
 *    directive or stack statement that holds one;
 *  - a line of a dated directive the engine refuses with its own parse error
 *    (w31-routine/255, see {@link refusedLineErrors}): stock's lexer's `Invalid
 *    token` at each token it cannot read there (`source: bank`, `10.00 usd`,
 *    `$10.00`, `10,00 USD`), and its parser's error on a transaction's body
 *    line no posting, key or tags line starts with (`- note`). These stand in
 *    for the engine's `parse error: unexpected input` on the line
 *    ({@link restatesEngineParseError}); the engine is handed the directive
 *    blank (`parse-refused-directives.ts`), as stock drops it;
 *  - a column-0 line of text that starts no entry (w31-routine/270, see
 *    {@link outerLines}): its lexer's `Invalid token` at each token it cannot
 *    read (`remember to ask`, `$4.50 paid`) and its parser's `syntax error,
 *    unexpected <TOKEN>` at a first token it reads (`TODO`, `12`, `- x`)
 *    where it is not quiet. These stand in for the engine's `parse error:
 *    unexpected input` on the line ({@link linesRestated}). Where the lexer
 *    refuses the first token, stock's parser drops the dated directive
 *    straight above the line too, so the engine is handed it blank
 *    (`withoutDirectivesAboveRefusedLines`), its keys, tags and commodity go
 *    unchecked here, and each token stock's lexer refuses in it is reported.
 *    The engine's errors in it are those it raises reading it alone
 *    (`directivesAboveRefusedLineErrors`, w31-routine/344), which stand where the
 *    scan has no words of stock's for them;
 *  - a token after a transaction's flag that the engine reads past (w31-routine/274):
 *    a second flag, `txn`, a lone `#`, a capital or a date, spaced or
 *    written against the flag (`2026-02-01 ** "Cafe"`, `* !`, `txn *`,
 *    `*txn`, `* #`, `* X`), at the token, as stock's lexer reads the flag
 *    (`tokenAfterDate`). Any token the header's strings, tags and links do
 *    not account for is stock's `syntax error, unexpected <TOKEN>, expecting
 *    end of file or EOL or TAG or LINK`; where the engine raises its own
 *    error on the line (a number, an account), that error stands. A token
 *    where the flag goes that starts no entry (`2026-02-01 @ "x"`, `Ptxn`) is
 *    stock's one error, in place of the engine's on the line and below it.
 *
 * Stock drops a directive at its first syntax error and reports nothing more
 * from it: no later syntax error in it, no repeated key on it, no posting
 * error below the bad line, and no duplicate of a commodity it would have
 * been, so the engine's parse errors on its later lines give way. Every such
 * directive is handed to the engine blank, whoever reports its error
 * (`directivesStockDrops`, w31-routine/274), so none of its postings count, as in
 * stock. An invalid token is the lexer's and is reported wherever it is. After
 * an error stock's parser stays quiet until it has shifted three tokens (see
 * {@link outerLines}), so a flagless header on the line straight after a
 * failed directive or a stray indented line is dropped without a word; one
 * blank or comment line between them and it is reported. So is any dated line
 * stock refuses at the token after its date, written against it or not, or at
 * its end (w31-routine/337): of a bank export pasted below a ledger
 * (`2026-08-30,COFFEE SHOP 0,-1.50` row after row) stock reports the first
 * row alone, and the engine's error on each later row gives way.
 *
 * Syntactic and abstaining on doubt, like the tolerance scan: each rule reads
 * a block's own lines (strings are tracked, so a line inside a multi-line
 * narration is never a key), and a line that does not match a rule's exact
 * shape is left alone. A header's date is any spelling stock's lexer reads
 * (`2026-09-01`, `2026/09/01`, `2026-9-1`), so a ledger converted from
 * ledger-cli is checked too (w31-routine/107). The engine's rc.18 reports the first
 * (its parse error); it still loads the other two. Remove a rule when the
 * engine rejects its construct; the live checks in
 * `scripts/verify-rustledger.ts` show when.
 */

const CURRENCY = String.raw`(?:[A-Z]|/[0-9'._-]*[A-Z])[A-Z0-9'._-]*`;
const BOOKING_METHODS = "STRICT_WITH_SIZE|STRICT|FIFO|LIFO|HIFO|AVERAGE|NONE";
/** `open <account> <currencies> <BOOKING>`: a bare word after a currency list. */
const OPEN_WITH_BARE_BOOKING = withStockLines(
  new RegExp(
    String.raw`^${SOURCE_DATE}[ \t]+open[ \t]+\S+[ \t]+${CURRENCY}(?:[ \t]*,[ \t]*${CURRENCY})*[ \t]+(${BOOKING_METHODS})[ \t]*(?:;.*)?$`,
    "u",
  ),
);
const COMMODITY = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t]+commodity[ \t]+([^\s;]+)`,
  "u",
);
/** A dated line's date and the whitespace after it, up to its next token. */
const DATE_THEN_SPACE = new RegExp(String.raw`^${SOURCE_DATE}[ \t]+`, "u");
/**
 * The same, or the date alone where its next token is written against it,
 * as in a pasted CSV row (`2026-08-30,COFFEE SHOP,-1.50`, w31-routine/337): stock's
 * lexer reads that token straight after the date.
 */
const DATE_THEN_TOKEN = new RegExp(
  String.raw`^${SOURCE_DATE}(?:[ \t]+|(?![\d \t\r]))`,
  "u",
);
/** A dated line with nothing after its date but whitespace or a comment (`2026-08-30`, `2026-08-30 ; x`). */
const DATE_ALONE = new RegExp(
  String.raw`^${SOURCE_DATE}(?!\d)[ \t\r]*(?:;[^\n]*)?$`,
  "u",
);
/**
 * The tokens stock's grammar takes as a transaction's flag after its date:
 * `txn`, `*`, `#`, a lone capital, or `!`, `&`, `?` or `%` (its FLAG).
 */
const FLAG_TOKENS: ReadonlySet<string> = new Set([
  "TXN",
  "ASTERISK",
  "HASH",
  "CAPITAL",
  "FLAG",
]);
/**
 * What else a dated line goes on with: a directive's keyword, or a flagless
 * header's string (its own error, see {@link FLAGLESS_HEADER}). A statement's
 * keyword is stock's error, and its parser reads the statement on from there
 * (w31-routine/287, `datedLineStop`).
 */
const DATED_LINE_GOES_ON: ReadonlySet<string> = new Set([
  "OPEN",
  "CLOSE",
  "COMMODITY",
  "PAD",
  "EVENT",
  "QUERY",
  "CUSTOM",
  "PRICE",
  "NOTE",
  "DOCUMENT",
  "BALANCE",
  "STRING",
]);
/**
 * Whether stock's grammar refuses `name`, the token after a dated line's
 * date: one that starts no transaction or directive. A flagless header's
 * string is its own error (see {@link FLAGLESS_HEADER}).
 */
const refusedAfterDate = (name: string) =>
  !FLAG_TOKENS.has(name) && !DATED_LINE_GOES_ON.has(name);
/** What a transaction's header goes on with after its flag (w31-routine/274). */
const HEADER_HINT =
  "a transaction's header is its date, one flag (* or !) or txn, its payee and narration, then only tags and links";
/** What a dated line goes on with after its date (w31-routine/274). */
const DATED_LINE_HINT =
  "a date starts a transaction with its flag (* or !) or txn, or a directive with its keyword (open, balance, price, …)";

/**
 * The token stock's lexer reads after a dated line's date and whitespace, by
 * its grammar name (`undefined` where it reads an invalid token), and where it
 * starts; `null` when no whitespace follows the date, or, read from
 * {@link DATE_THEN_TOKEN}, when nothing but whitespace does.
 */
function tokenAfterDate(
  header: string,
  endsFile: boolean,
  date = DATE_THEN_SPACE,
): { name: string | undefined; start: number; end: number } | null {
  const start = date.exec(header)?.[0].length;
  if (start === undefined || start >= header.length) return null;
  const token = stockTokenAt(header, start, endsFile);
  return { name: token?.name, start, end: token?.end ?? start };
}
/** A key line: `key:` then a space, a quote or the end of the line (`k:"v"` is a key). */
const META_KEY = /^[ \t]+([a-z][A-Za-z0-9_-]*):(?=[ \t"]|$)/u;
/** A line that starts with a tag or a link: `#` alone is a posting's flag. */
const TAGS_LINE = /^[ \t]+[#^][A-Za-z0-9_/.-]/u;
/** A line of tags and links only, as stock's lexer reads them (`#a#b ^c ; x`). */
const TAGS_LINKS_ONLY = withStockLines(
  /^[ \t]+((?:[#^][A-Za-z0-9_/.-]+[ \t\r]*)+)(?:;.*)?$/u,
);
const TAG_OR_LINK = /([#^])([A-Za-z0-9_/.-]+)/gu;
/**
 * The engine's own error for a header's `|` (`P0024`). It is raised only when
 * the file fails to parse, then for some pipes and not others, and past
 * `allow_pipe_separator`; the scan's pipe errors take its place.
 */
export const ENGINE_PIPE_ERROR = /^Pipe symbol is deprecated$/u;
/** Stock's `options_validate_boolean` values for `allow_pipe_separator`. */
const ALLOW_PIPE_TRUE: ReadonlySet<string> = new Set(["1", "true", "yes"]);
/** A dated line whose next token is a string: no flag, `txn` or keyword. */
const FLAGLESS_HEADER = new RegExp(String.raw`^${SOURCE_DATE}[ \t]*"`, "u");

/**
 * Where an account is written with a colon after it, so stock's lexer reads
 * the account and then a `:` its grammar cannot take. `before` is what puts
 * the account where it stands, which decides the tokens stock says it
 * expected instead (`null`: too many to list). A capital, a digit or a
 * non-ASCII letter after the colon continues the account; the engine already
 * refuses a lowercase letter or a second colon there, and stock adds an
 * invalid token for a dot, so those are left alone.
 */
const COLON_AFTER_ACCOUNT = String.raw`:(?![A-Za-z0-9:.]|[^\x00-\x7f])`;
const colonRule = (before: string, expecting: string | null) => ({
  pattern: withStockLines(
    new RegExp(
      String.raw`^(?:${before})(${STOCK_ACCOUNT})${COLON_AFTER_ACCOUNT}`,
      "u",
    ),
  ),
  expecting,
});
const HEADER_COLON_RULES = [
  colonRule(
    String.raw`${SOURCE_DATE}[ \t]+(?:open|close)[ \t]+`,
    "expecting end of file or EOL",
  ),
  colonRule(String.raw`${SOURCE_DATE}[ \t]+pad[ \t]+`, "expecting ACCOUNT"),
  colonRule(
    String.raw`${SOURCE_DATE}[ \t]+pad[ \t]+${STOCK_ACCOUNT}[ \t]+`,
    "expecting end of file or EOL",
  ),
  colonRule(
    String.raw`${SOURCE_DATE}[ \t]+balance[ \t]+`,
    "expecting PLUS or MINUS or LPAREN or NUMBER",
  ),
  colonRule(
    String.raw`${SOURCE_DATE}[ \t]+(?:note|document)[ \t]+`,
    "expecting STRING",
  ),
  // Any value of a custom directive, after its type string.
  colonRule(String.raw`${SOURCE_DATE}[ \t]+custom[ \t]+".*?[ \t]`, null),
];
const KEY_VALUE_COLON_RULES = [
  colonRule(
    String.raw`[ \t]+[a-z][A-Za-z0-9_-]+:[ \t]+`,
    "expecting end of file or EOL",
  ),
];
const POSTING_COLON_RULES = [
  colonRule(
    String.raw`[ \t]+(?:[*!&?%][ \t]*|[#A-Z][ \t]+)?`,
    "expecting end of file or EOL or ATAT or AT",
  ),
];
/** A number as stock's lexer reads one, and an expression of them (loosely: the engine refuses a malformed one). */
const NUMBER = String.raw`(?:\d[\d,]*\d|\d)(?:\.\d*)?`;
const NUMBER_EXPR = String.raw`(?:[-+(][ \t]*)*${NUMBER}(?:[ \t]*(?:[-+*/][ \t]*(?:[-+(][ \t]*)*${NUMBER}|\)))*`;
/**
 * Not one of stock's keywords where a currency could stand: `TRUE` and
 * `TRUE-` are a bool (and a `-`), `TRUEX` and `TRUE-1` are currencies.
 */
const keywordless = (keywords: string) =>
  String.raw`(?!(?:${keywords})(?![A-Z0-9'._-]*[A-Z0-9]))`;
const NOT_KEYWORD = keywordless("TRUE|FALSE|NULL");
const CURRENCY_TOKEN = String.raw`${NOT_KEYWORD}(?:${STOCK_CURRENCY})`;
/**
 * A currency stock's lexer ends before a `-` that the engine reads as part of
 * it: `QAB-` is `QAB` and then a `-`, `QAB-1` and `QAB-.X` are currencies, and
 * `AB-:Cash` is an account. `VALUE_THEN_MINUS` takes a keyword too, for the
 * places a bool or `NULL` is a value (`ref: TRUE-` is refused at the `-`).
 */
const VALUE_THEN_MINUS = String.raw`(${STOCK_CURRENCY})(?=-[-'._]*(?![\w'.:-]|[^\x00-\x7f]))`;
const CURRENCY_THEN_MINUS = NOT_KEYWORD + VALUE_THEN_MINUS;
/** What stock expects after a currency that ends a directive's amounts or a metadata value. */
const AT_EOL = "expecting end of file or EOL";
const minusRule = (
  before: string,
  expecting: string,
  value = CURRENCY_THEN_MINUS,
) => ({
  pattern: new RegExp(String.raw`^(?:${before})${value}`, "u"),
  expecting,
});
const HEADER_MINUS_RULES = [
  minusRule(
    String.raw`${SOURCE_DATE}[ \t]+open[ \t]+${STOCK_ACCOUNT}[ \t]+(?:${CURRENCY_TOKEN}[ \t]*,[ \t]*)*`,
    AT_EOL,
  ),
  minusRule(String.raw`${SOURCE_DATE}[ \t]+commodity[ \t]+`, AT_EOL),
  // The quoted currency only: a `-` after the base is the price's sign.
  minusRule(
    String.raw`${SOURCE_DATE}[ \t]+price[ \t]+${CURRENCY_TOKEN}[ \t]*${NUMBER_EXPR}[ \t]*`,
    AT_EOL,
  ),
  minusRule(
    String.raw`${SOURCE_DATE}[ \t]+balance[ \t]+${STOCK_ACCOUNT}[ \t]+${NUMBER_EXPR}(?:[ \t]*~[ \t]*${NUMBER_EXPR})?[ \t]*`,
    AT_EOL,
  ),
];
// A value alone may be a keyword; after a number, `TRUE` is stock's bool
// where a currency goes, its other syntax error.
const KEY_VALUE = String.raw`[ \t]+[a-z][A-Za-z0-9_-]+:[ \t]+`;
const KEY_VALUE_MINUS_RULES = [
  minusRule(KEY_VALUE, AT_EOL, VALUE_THEN_MINUS),
  minusRule(String.raw`${KEY_VALUE}${NUMBER_EXPR}[ \t]*`, AT_EOL),
];
/**
 * An amount among a `custom` directive's values whose currency runs into a
 * `-`; not a date's digits. After the number, `TRUE` is a bool value of its
 * own and the `-` the next value's sign all the same; `NULL` is no value there.
 */
const CUSTOM_AMOUNT_MINUS = withStockLines(
  new RegExp(
    String.raw`^${SOURCE_DATE}[ \t]+custom[ \t]+"[^"]*".*?[ \t](?!\d{4,}[-/]\d+[-/]\d+)${NUMBER_EXPR}[ \t]*${keywordless("NULL")}${VALUE_THEN_MINUS}`,
    "u",
  ),
);
/**
 * The token after that `-` stock refuses, since a custom value's `-` is the
 * next number's sign: a number there is a negative value and clean.
 */
const CUSTOM_AFTER_MINUS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^"[^"]*"/u, "STRING"],
  [/^\d{4,}[-/]\d+[-/]\d+/u, "DATE"],
  [/^(?:TRUE|FALSE)(?![A-Z0-9'._-])/u, "BOOL"],
  [new RegExp(`^${STOCK_ACCOUNT}`, "u"), "ACCOUNT"],
];
const CUSTOM_EXPECTING = "expecting PLUS or MINUS or LPAREN or NUMBER";
/** A capital or a digit that a `-` follows, not into a currency: the cheap test before a block's lines are read. */
const MAYBE_CURRENCY_MINUS = /[A-Z0-9]-[-'._]*(?![\w'.:-]|\P{ASCII})/u;
const minusMessage = (unexpected: string, expecting: string, written: string) =>
  `syntax error, unexpected ${unexpected}, ${expecting}: "${written}" is not a currency; a currency ends in a capital letter or a digit`;

/** An account's last component with that colon after it: the cheap test before a block's lines are read. */
const MAYBE_TRAILING_COLON = new RegExp(
  String.raw`:(?:[A-Z0-9]|[^\x00-\x7f])(?:[A-Za-z0-9-]|[^\x00-\x7f])*${COLON_AFTER_ACCOUNT}`,
  "u",
);
/** Where stock's lexer ends an invalid token: at whitespace, nothing else. */
const INVALID_TOKEN = /[^ \t\r\n]+/uy;

/**
 * What may stand before a currency in stock's grammar: a line's start,
 * whitespace, `{`, `,`, `@`, `~` or a `)`, or a number or an expression written
 * against it (`1QAB`, `2*3QAB`, `10/4/QAB`, where `/QAB` is a futures
 * currency). Not a letter, digit, `:` or `-'._/` otherwise, where the capital
 * is inside an account or a tag (`#a1/QAB.`), nor `#` or `^`, which start one.
 */
const CURRENCY_START = String.raw`(?=[A-Z/])(?<=^|[ \t\r\n{,@~)]|(?:^|[ \t\r\n{,@~])${NUMBER_EXPR})`;
/**
 * What may follow a lone capital that stock's lexer reads as a token: only
 * whitespace or a line break makes it a capital (`[A-Z]/[ \t\n]`, so not a
 * CRLF's `\r` or the end of the file). A capital, a digit or `-'._` goes on
 * into a currency, a letter, a non-ASCII character or a `:` before an account
 * name into an account, and a `"` the engine refuses itself; anything else,
 * or nothing, makes the capital an invalid token (`X}`, `X,USD`, `X:`, `X\r`).
 */
const LONE_CAPITAL = String.raw`[A-Z](?![ \t\nA-Za-z0-9'._"-]|[^\x00-\x7f]|:(?:[A-Z0-9]|[^\x00-\x7f]))`;
/**
 * A currency as the engine reads it (`/?[A-Z][A-Z0-9'._-]*`, a futures one
 * with a digit or `'._-` before its first capital too) that ends in one of
 * `-'._`, or a lone capital that is no token (w31-routine/157), after strings and `;`
 * comments, which are matched first and skipped.
 */
const CURRENCY_RUN_OR_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`"(?:[^"\\]|\\.)*"|;[^\n]*|${CURRENCY_START}(?:(?:\/[0-9'._-]*[A-Z]|[A-Z])[A-Z0-9'._-]*(?<=[-'._])(?![A-Z0-9'._-])|${LONE_CAPITAL})`,
    "gu",
  ),
);
/** A capital or a digit that a currency's `.`, `_` or `'` follows, after any `-`, or a lone capital that is no token: the cheap test before a file is read. */
const MAYBE_CURRENCY_TAIL = new RegExp(
  String.raw`[A-Z0-9]-*['._][-'._]*(?![A-Z0-9])|(?<![A-Z0-9'._-])[A-Z]-+(?![A-Z0-9'._-])|(?<![A-Za-z0-9'._/:#^-]|[^\x00-\x7f])${LONE_CAPITAL}`,
  "u",
);
/** What continues an account after a run of `-` (`X-:Cash`, `X-y:Cash`). */
const ACCOUNT_CHARACTER = /[\p{L}\p{N}:]/u;
const ACCOUNT = /^\p{Lu}[\p{L}\p{N}-]*(?::[\p{L}\p{N}][\p{L}\p{N}-]*)+$/u;

/** A value stock cannot tell apart from an equal one; see {@link valueIdentity}. */
type Identity = string | null | typeof UNSURE;
const UNSURE = Symbol("unsure");
/** A comment and the blanks before it. */
const SPACED_COMMENT = withStockLines(/\s*;.*$/u);

/**
 * What stock's duplicate-key test sees of a value. Its parser records a repeat
 * only when the second value is not the same Python object as the first
 * (`value is not posting_or_kv.value`), so a repeat of a value CPython hands
 * out as one object is accepted: `TRUE` or `FALSE`, an empty value, a string of
 * no or one Latin-1 character, an account name (interned). Any other value is a
 * fresh object each time, even when equal (`"ab"`, a number, a date, a
 * currency), and repeating it is the error. Returns an identity for the first
 * kind and `null` for the second; a string with a backslash is `UNSURE`
 * (whether it decodes to one character is not worth guessing), and the rule
 * abstains on it.
 */
function valueIdentity(rest: string): Identity {
  const text = rest.trimStart();
  if (text.startsWith('"')) {
    let end = 1;
    let escaped = false;
    for (; end < text.length; end += 1) {
      if (text[end] === "\\") escaped = true;
      else if (text[end] === '"') break;
    }
    if (end >= text.length) return null; // the string goes on to the next line
    const content = text.slice(1, end);
    if (escaped) return UNSURE;
    const chars = [...content];
    if (chars.length === 0) return "str:";
    return chars.length === 1 && chars[0]!.codePointAt(0)! <= 0xff
      ? `str:${content}`
      : null;
  }
  const token = text.replace(SPACED_COMMENT, "").trim();
  if (token === "") return "none";
  if (token === "TRUE" || token === "FALSE") return `bool:${token}`;
  return ACCOUNT.test(token) ? `account:${token}` : null;
}

const error = (
  message: string,
  code: string,
  phase: BeancountError["phase"],
  file: string,
  line: number,
  column = 1,
  hint: string | null = null,
): BeancountError => ({
  message,
  code,
  phase,
  hint,
  file,
  line,
  column,
  end_line: null,
  end_column: null,
  severity: "error",
});

/**
 * A block's own body lines with their index: not a line inside a multi-line
 * string, a blank line or a comment.
 */
function* ownLines(
  lines: readonly string[],
  firstBodyLine: number,
): Generator<{ index: number; line: string }> {
  let inString = false;
  for (let index = firstBodyLine; index < lines.length; index += 1) {
    const line = lines[index]!;
    const startedInString = inString;
    inString = endsInsideString(line, inString);
    if (startedInString) continue;
    const text = line.trim();
    if (text === "" || text.startsWith(";")) continue;
    yield { index, line };
  }
}

/**
 * A block's own body lines that hold a key or a posting, with their index: a
 * tags line is neither. `key` is the key line's match, `null` on a posting.
 */
function* bodyLines(
  lines: readonly string[],
  firstBodyLine: number,
): Generator<{ index: number; line: string; key: RegExpExecArray | null }> {
  for (const { index, line } of ownLines(lines, firstBodyLine)) {
    if (!TAGS_LINE.test(line)) yield { index, line, key: META_KEY.exec(line) };
  }
}

/**
 * A posting body line starting at `start` with any continuation lines of an
 * open quoted string joined by `\n`, stopping before `limit`. Single-line
 * postings return `lines[start]` directly.
 */
function fullBodyLine(
  lines: readonly string[],
  start: number,
  limit = lines.length,
): { text: string; end: number } {
  const first = lines[start]!;
  let inString = endsInsideString(first, false);
  if (!inString) return { text: first, end: start };
  let end = start;
  while (inString && end + 1 < limit) {
    end += 1;
    inString = endsInsideString(lines[end]!, true);
  }
  return { text: lines.slice(start, end + 1).join("\n"), end };
}

/** Place an error reported at offset `column` of `posting` onto its line in `lines`. */
function placeInBodyLine(
  start: number,
  posting: { text: string; end: number },
  found: Omit<StockSyntaxError, "index"> | undefined,
): StockSyntaxError | undefined {
  if (found === undefined) return undefined;
  if (found.nextLine === true) {
    return { index: posting.end + 1, ...found };
  }
  if (posting.end === start) return { index: start, ...found };
  const prefix = posting.text.slice(0, found.column);
  const lastNewline = prefix.lastIndexOf("\n");
  if (lastNewline === -1) return { index: start, ...found };
  const lineDelta = prefix.split("\n").length - 1;
  return {
    ...found,
    index: start + lineDelta,
    column: found.column - lastNewline - 1,
  };
}

/** A Python set of strings as `repr` prints it; a set's own order is a hash's, so this keeps the written one. */
const pythonSet = (items: readonly string[]) =>
  items.length === 0
    ? "set()"
    : `{${[...new Set(items)].map((item) => `'${item}'`).join(", ")}}`;

/**
 * Stock's `TagsLinks` repr for each line of tags and links a transaction
 * block writes after its first posting, which stock refuses and does not
 * apply. A tags line stock's lexer would not read as tags alone is left alone.
 */
function lateTagsLinks(
  lines: readonly string[],
  firstBodyLine: number,
): string[] {
  const late: string[] = [];
  let posted = false;
  for (const { line } of ownLines(lines, firstBodyLine)) {
    if (!TAGS_LINE.test(line)) {
      posted ||= !META_KEY.test(line);
      continue;
    }
    const written = TAGS_LINKS_ONLY.exec(line)?.[1];
    if (!posted || written === undefined) continue;
    const tags: string[] = [];
    const links: string[] = [];
    for (const [, sigil, name] of written.matchAll(TAG_OR_LINK)) {
      (sigil === "#" ? tags : links).push(name!);
    }
    late.push(`TagsLinks(tags=${pythonSet(tags)}, links=${pythonSet(links)})`);
  }
  return late;
}

/** The tags and links after a header's strings. */
const HEADER_TAGS_LINKS = /^(?:[#^][A-Za-z0-9_/.-]+|[ \t\r])*/u;
/** A `|` after them with nothing but more of the same, which the engine loads. */
const PIPE_AFTER_TAGS = withStockLines(
  /^\|(?:[#^][A-Za-z0-9_/.-]+|[ \t\r|])*(?:;.*)?$/u,
);

/** Where a header stops reading as stock's grammar, and whether the engine misses it. */
interface Unread extends Place {
  /** A `|` after the tags and links: the engine loads it, so it is reported. */
  pipe: boolean;
}

/**
 * A transaction header as stock's grammar reads it after the flag: strings
 * and `|` (`* "payee" | "narration"`, `* | "x"`), then tags and links. Returns
 * where each `|` stands, and where the first token stock cannot take there is
 * (`* "x" #tag |`, `* "x" Assets:Cash`), the syntax error that drops the
 * directive. `header` is the header's lines, which a multi-line string spans;
 * a string that does not close there is left alone (`null`).
 */
function readHeader(
  header: string,
  flagEnd: number,
): { pipes: Place[]; unread?: Unread } | null {
  // Only a string spans lines, so the line is counted as each one is read.
  let index = 0;
  let lineStart = 0;
  const placeOf = (at: number): Place => ({ index, column: at - lineStart });
  const pipes: Place[] = [];
  let at = flagEnd;
  for (; at < header.length; at += 1) {
    const char = header[at]!;
    if (char === "|") {
      pipes.push(placeOf(at));
    } else if (char === '"') {
      const string = /"(?:[^\\"]|\\[\s\S])*"/uy;
      string.lastIndex = at;
      const found = string.exec(header)?.[0];
      if (found === undefined) return null;
      const lastNewline = found.lastIndexOf("\n");
      if (lastNewline >= 0) {
        index += found.split("\n").length - 1;
        lineStart = at + lastNewline + 1;
      }
      at += found.length - 1;
    } else if (char !== " " && char !== "\t" && char !== "\r") {
      break;
    }
  }
  at += HEADER_TAGS_LINKS.exec(header.slice(at))![0].length;
  const rest = header.slice(at);
  if (rest === "" || rest.startsWith(";")) return { pipes };
  return {
    pipes,
    unread: { ...placeOf(at), pipe: PIPE_AFTER_TAGS.test(rest) },
  };
}

/**
 * The first body line stock's lexer starts with a tag or a link and that holds
 * more than tags and links (`#late Assets:Cash`): a syntax error that drops
 * the directive. The engine raises it too, so it is not reported here.
 */
function unreadTagsLine(
  lines: readonly string[],
  firstBodyLine: number,
): Place | undefined {
  for (const { index, line } of ownLines(lines, firstBodyLine)) {
    if (TAGS_LINE.test(line) && !TAGS_LINKS_ONLY.test(line)) {
      return { index, column: 0 };
    }
  }
  return undefined;
}

/**
 * Stock's syntax error on `line`, a transaction's body line that starts with
 * a tag or a link and holds more ({@link unreadTagsLine}), at the line's
 * `index` in its block: the first token after its tags and links. `undefined`
 * where stock's lexer refuses that token, which is the lexer's error.
 */
function tagsLineError(
  line: string,
  index: number,
): StockSyntaxError | undefined {
  const refused = indentedLineError(line, true);
  if (refused?.name === undefined) return undefined;
  return {
    index,
    column: refused.column,
    code: "P0012",
    message: strayMessage(
      refused.name,
      refused.expecting,
      "a line that starts with a tag or a link holds only tags and links",
    ),
    flagless: false,
  };
}

/** The duplicate keys a transaction block's own lines repeat, with their owner. */
function duplicateMetadataKeys(
  lines: readonly string[],
  firstBodyLine: number,
): Array<{ key: string; posting: boolean }> {
  const repeated: Array<{ key: string; posting: boolean }> = [];
  // Metadata after the header belongs to the transaction until a posting line
  // opens; a key line after a posting belongs to that posting. Stock keeps the
  // first value of a key and compares every repeat with it.
  let owner = { posting: false, keys: new Map<string, Identity>() };
  for (const { line, key: found } of bodyLines(lines, firstBodyLine)) {
    if (found === null) {
      owner = { posting: true, keys: new Map() };
      continue;
    }
    const key = found[1]!;
    const identity = valueIdentity(line.slice(found[0].length));
    if (!owner.keys.has(key)) {
      owner.keys.set(key, identity);
      continue;
    }
    const first = owner.keys.get(key);
    const sameObject = first !== null && first === identity;
    if (!sameObject && first !== UNSURE && identity !== UNSURE) {
      repeated.push({ key, posting: owner.posting });
    }
  }
  return repeated;
}

/** A place in a block: its line (0 is the header) and column, both from 0. */
interface Place {
  index: number;
  column: number;
}

/** The syntax error stock's parser stops a directive at. */
interface StockSyntaxError extends Place {
  code: string;
  message: string;
  /**
   * A flagless header, or another token after the date stock's grammar cannot
   * take there (w31-routine/274), which stock leaves unreported right after an error.
   */
  flagless: boolean;
  /**
   * One the engine raises itself, so it is not reported here; it still ends
   * what stock reads of the directive.
   */
  silent?: boolean;
  /** Stops at a token stock's lexer refuses rather than a grammar error. */
  invalidToken?: boolean;
  /** An unexpected end of the line, which stock places on the next line. */
  nextLine?: boolean;
  /**
   * One the engine may refuse itself or read past: reported only when it
   * raised no parse error on the line it is read from (w31-routine/243).
   */
  unlessEngineRefuses?: boolean;
  /**
   * Stock's words for what the engine refuses on the line in its own
   * (w31-routine/274): its parse error there gives way to this one.
   */
  restates?: boolean;
}

/** A string, one that runs past the line's end too, or a comment. */
const STRING_OR_COMMENT = withStockLines(/"(?:[^"\\]|\\.)*(?:"|$)|;.*/gu);

/** `line` as tokens: each string's content blanked, the comment cut, columns kept. */
function tokensOf(line: string): string {
  return line.replace(STRING_OR_COMMENT, (token) =>
    token.startsWith(";") ? "" : token.replace(/[^"]/gu, " "),
  );
}

/** The first account `line` writes with a colon after it where one of `rules` places it. */
function trailingColon(
  line: string,
  rules: readonly ReturnType<typeof colonRule>[],
): Omit<StockSyntaxError, "index"> | undefined {
  if (rules.length === 0) return undefined;
  const tokens = tokensOf(line);
  for (const { pattern, expecting } of rules) {
    const found = pattern.exec(tokens);
    if (found === null) continue;
    return {
      column: found[0].length - 1,
      code: "P0012",
      message: `syntax error, unexpected COLON${expecting === null ? "" : `, ${expecting}`}: the account "${found[1]}:" ends with a colon`,
      flagless: false,
    };
  }
  return undefined;
}

/** The currency as the engine reads it, from where stock's starts (`QAB-`, `QAB-.`). */
const WRITTEN_CURRENCY = /\/?[A-Z0-9'._-]+/uy;
const writtenAt = (tokens: string, at: number) => {
  WRITTEN_CURRENCY.lastIndex = at;
  return WRITTEN_CURRENCY.exec(tokens)![0];
};

/** The first currency `line` runs into a `-` where one of `rules` places it. */
function currencyMinus(
  line: string,
  rules: readonly ReturnType<typeof minusRule>[],
): Omit<StockSyntaxError, "index"> | undefined {
  const tokens = tokensOf(line);
  for (const { pattern, expecting } of rules) {
    const found = pattern.exec(tokens);
    if (found === null) continue;
    return {
      column: found[0].length,
      code: "P0012",
      message: minusMessage(
        "MINUS",
        expecting,
        writtenAt(tokens, found[0].length - found[1]!.length),
      ),
      flagless: false,
    };
  }
  return undefined;
}

/** A posting's currency that runs into a `-`, as `posting-syntax-errors.ts` reads it. */
function postingMinus(
  line: string,
): Omit<StockSyntaxError, "index"> | undefined {
  const found = postingCurrencyMinus(line);
  return (
    found && {
      column: found.column,
      code: "P0012",
      message: minusMessage(
        "MINUS",
        `expecting ${found.expecting}`,
        found.written,
      ),
      flagless: false,
    }
  );
}

/**
 * A `custom` amount whose currency runs into a `-` (`custom "budget" 1 QAB-`).
 * Stock reads the `-` as the next value's sign, so its error is the token
 * after it: the end of the line (which stock places on the next line), the end
 * of the file, a string, a date, a bool or an account. A number there is a
 * negative value, stock reads it clean, and so does this; a token the engine
 * refuses itself (a bare currency, a tag) is left alone.
 */
function customCurrencyMinus(
  header: string,
  endsFile: () => boolean,
): StockSyntaxError | undefined {
  const tokens = tokensOf(header);
  const found = CUSTOM_AMOUNT_MINUS.exec(tokens);
  if (found === null) return undefined;
  const start = found[0].length - found[1]!.length;
  let at = found[0].length;
  while (tokens[at] === "-") at += 1;
  // A `.` there is the lexer's invalid token instead, which no token below
  // starts with.
  const next = tokens.slice(at).replace(/^[ \t\r]+/u, "");
  const written = tokens.slice(start, at);
  const column = tokens.length - next.length;
  const refused = (place: Place, unexpected: string) => ({
    ...place,
    code: "P0012",
    message: minusMessage(unexpected, CUSTOM_EXPECTING, written),
    flagless: false,
  });
  if (next === "") {
    return endsFile()
      ? refused({ index: 0, column }, "end of file")
      : refused({ index: 1, column: 0 }, "EOL");
  }
  const token = CUSTOM_AFTER_MINUS.find(([pattern]) => pattern.test(next));
  return token && refused({ index: 0, column }, token[1]);
}

/**
 * A line's fields as stock's grammar reads them, what it expects after the
 * last (`null`: too many to list), what the message says ends there, and the
 * tokens after it that the engine refuses itself, so they are left alone.
 * Each reading names its own: the engine refuses a tag after a `close`, but
 * reads one after a metadata value clean (w31-routine/305).
 */
interface LineReading {
  read: (walk: TokenWalk) => boolean;
  expecting: string | null;
  ends: string;
  refused?: readonly string[];
}
const CURRENCY_LIST_ITEM = "CAPITAL or CURRENCY";
/**
 * A tag or a link after a dated directive's fields, which the engine refuses
 * itself ("the close directive does not take a tag").
 */
const HEADER_REFUSED: readonly string[] = ["TAG", "LINK"];
const END_OF_LINE_OR_TAG_LINK = "end of file or EOL or TAG or LINK";
const tagsAndLinks = (walk: TokenWalk) => {
  while (walk.take("TAG", "LINK"));
  return true;
};
/**
 * The currency that ends a `price` or `balance` amount, or stock's error where
 * none does (w31-routine/243): after its number expression any token but an operator
 * or a currency, with too many expected to list (`balance … 49.75 ~ 0.01,
 * USD`, `syntax error, unexpected COMMA`).
 */
const amountCurrency = (walk: TokenWalk, hint: string) =>
  walk.currency(null) ||
  (walk.keyword === undefined && walk.expect(null, hint));
/**
 * One of a dated directive's fixed fields, which stock's grammar takes where
 * the reading stands (w31-routine/290): an account, a string, or (`CAPITAL or
 * CURRENCY`) a currency. Any other token there is stock's syntax error, and
 * it drops the directive: a doubled keyword (`open open`, or `openopen`, which
 * its lexer reads as two), a date typed twice, a number, a flag or other
 * punctuation before the first field, or such a token before a later one
 * (`pad Assets:Cash open Equity:Opening`). The engine reads past most of them
 * to the field, so the directive took effect. A keyword where a currency goes
 * keeps its own words. `fields` says what the directive's fields are.
 */
const field = (
  walk: TokenWalk,
  expecting: "ACCOUNT" | "STRING" | typeof CURRENCY_LIST_ITEM,
  fields: string,
) =>
  (expecting === CURRENCY_LIST_ITEM
    ? walk.currency(CURRENCY_LIST_ITEM)
    : walk.take(expecting)) ||
  (walk.keyword === undefined && walk.expect(expecting, fields));
/** What follows each dated directive's keyword, said where a token stands in place of one of its fields. */
const FIELDS = {
  close: 'after "close" comes its account alone (2026-01-01 close Assets:Cash)',
  commodity:
    'after "commodity" comes its currency alone (2026-01-01 commodity EUR)',
  pad: 'after "pad" comes the account to pad, then the account it pads from (2026-01-01 pad Assets:Cash Equity:Opening-Balances)',
  event:
    'after "event" comes its type, then its description, each in quotes (2026-01-01 event "location" "Paris")',
  query:
    'after "query" comes its name, then its query, each in quotes (2026-01-01 query "cash" "SELECT account, sum(position)")',
  note: 'after "note" comes its account, then its comment in quotes (2026-01-01 note Assets:Cash "Called the bank")',
  document:
    'after "document" comes its account, then its path in quotes (2026-01-01 document Assets:Cash "statement.pdf")',
  price:
    'after "price" comes the currency priced, then its price (2026-01-01 price EUR 1.08 USD)',
  balance:
    'after "balance" comes its account, then its amount (2026-01-01 balance Assets:Cash 49.75 USD)',
  open: 'after "open" comes its account, then any currencies (2026-01-01 open Assets:Cash USD)',
  custom:
    'after "custom" comes its type in quotes, then its values (2026-01-01 custom "budget" Expenses:Food "monthly" 400 USD)',
} as const;
/**
 * Each dated directive with fixed fields, by the keyword's token, and a
 * `custom` directive's values. Stock's `currency` is a currency or a lone
 * capital.
 */
const DIRECTIVE_READINGS: Readonly<Record<string, LineReading>> = {
  CLOSE: {
    read: (walk) => field(walk, "ACCOUNT", FIELDS.close),
    expecting: END_OF_LINE,
    ends: "nothing may follow a close directive's account",
    refused: HEADER_REFUSED,
  },
  COMMODITY: {
    read: (walk) => field(walk, CURRENCY_LIST_ITEM, FIELDS.commodity),
    expecting: END_OF_LINE,
    ends: "nothing may follow a commodity directive's currency",
    refused: HEADER_REFUSED,
  },
  PAD: {
    read: (walk) =>
      field(walk, "ACCOUNT", FIELDS.pad) && field(walk, "ACCOUNT", FIELDS.pad),
    expecting: END_OF_LINE,
    ends: "nothing may follow a pad directive's two accounts",
    refused: HEADER_REFUSED,
  },
  EVENT: {
    read: (walk) =>
      field(walk, "STRING", FIELDS.event) &&
      field(walk, "STRING", FIELDS.event),
    expecting: END_OF_LINE,
    ends: "nothing may follow an event directive's type and description",
    refused: HEADER_REFUSED,
  },
  QUERY: {
    read: (walk) =>
      field(walk, "STRING", FIELDS.query) &&
      field(walk, "STRING", FIELDS.query),
    expecting: END_OF_LINE,
    ends: "nothing may follow a query directive's name and query",
    refused: HEADER_REFUSED,
  },
  NOTE: {
    read: (walk) =>
      field(walk, "ACCOUNT", FIELDS.note) &&
      field(walk, "STRING", FIELDS.note) &&
      tagsAndLinks(walk),
    expecting: END_OF_LINE_OR_TAG_LINK,
    ends: "only tags and links may follow a note directive's comment",
  },
  DOCUMENT: {
    read: (walk) =>
      field(walk, "ACCOUNT", FIELDS.document) &&
      field(walk, "STRING", FIELDS.document) &&
      tagsAndLinks(walk),
    expecting: END_OF_LINE_OR_TAG_LINK,
    ends: "only tags and links may follow a document directive's path",
  },
  // A `~` after the amount is the engine's error, and the tolerance scan's.
  PRICE: {
    read: (walk) =>
      field(walk, CURRENCY_LIST_ITEM, FIELDS.price) &&
      walk.expression() &&
      amountCurrency(
        walk,
        "a price is a number, then its currency (1.25 USD), nothing between them",
      ),
    expecting: END_OF_LINE,
    ends: "nothing may follow a price directive's amount",
    refused: [...HEADER_REFUSED, "TILDE"],
  },
  BALANCE: {
    read: (walk) =>
      field(walk, "ACCOUNT", FIELDS.balance) &&
      walk.expression() &&
      (!walk.take("TILDE") || walk.expression()) &&
      amountCurrency(
        walk,
        "a balance is a number, an optional ~ and tolerance, then its currency (49.75 ~ 0.01 USD), nothing between them",
      ),
    expecting: END_OF_LINE,
    ends: "nothing may follow a balance directive's amount",
    refused: [...HEADER_REFUSED, "TILDE"],
  },
  // Stock's currency list may start empty (`open Assets:X ,USD`), and each
  // comma takes a currency after it (w31-routine/243): `USD,`, `USD,,EUR` and `USD,
  // "FIFO"` are refused at the token after the comma.
  OPEN: {
    read: (walk) => {
      if (!field(walk, "ACCOUNT", FIELDS.open)) return false;
      if (!walk.currency(END_OF_LINE, true) && walk.keyword !== undefined) {
        return false;
      }
      while (walk.take("COMMA")) {
        if (walk.currency(CURRENCY_LIST_ITEM, true)) continue;
        if (walk.keyword === undefined) {
          walk.expect(
            CURRENCY_LIST_ITEM,
            "a comma in an open directive's currencies stands between two of them (USD,EUR)",
          );
        }
        return false;
      }
      walk.take("STRING");
      return true;
    },
    expecting: END_OF_LINE,
    ends: "nothing may follow an open directive's currencies and booking method",
    refused: HEADER_REFUSED,
  },
  // A custom value is a string, a date, a bool, an account, or a number
  // expression with an optional currency; after the number, `NULL` is the
  // error where its currency goes. The engine refuses a bare currency or
  // capital itself. It reads a `NULL` anywhere else among the values as no
  // value at all, so that one is stock's error here (w31-routine/288).
  CUSTOM: {
    read: (walk) => {
      if (!field(walk, "STRING", FIELDS.custom)) return false;
      for (;;) {
        if (walk.take("STRING", "DATE", "BOOL", "ACCOUNT")) continue;
        if (!walk.sees("NUMBER", "PLUS", "MINUS", "LPAREN")) return true;
        if (!walk.expression()) return false;
        if (!walk.currency(null, true, true) && walk.keyword !== undefined) {
          return false;
        }
      }
    },
    expecting: null,
    ends: "a custom directive's values are strings, dates, bools, accounts and amounts",
    refused: [...HEADER_REFUSED, "CURRENCY", "CAPITAL"],
  },
};
/**
 * A metadata line: its key, its colon and its value ({@link TokenWalk.value}).
 * The engine refuses a link after the value itself ("a link (^l) is not a
 * valid metadata value"), but reads a tag there clean and keeps the directive
 * (`invoice: "INV-1" #reimbursable`), so that one is stock's error here
 * (w31-routine/305).
 */
const KEY_VALUE_READING: LineReading = {
  read: (walk) => walk.take("KEY") && walk.take("COLON") && walk.value(),
  expecting: END_OF_LINE,
  ends: "nothing may follow a metadata value",
  refused: ["LINK"],
};
const KEYWORD_WRITTEN = /^[A-Z]+[-'._]*/u;
const keywordMessage = (
  unexpected: string,
  expecting: string | null,
  written: string,
) =>
  `syntax error, unexpected ${unexpected}${expecting === null ? "" : `, expecting ${expecting}`}: "${written}" is not a currency; TRUE, FALSE and NULL are keywords`;
const strayMessage = (
  unexpected: string,
  expecting: string | null,
  ends: string,
) =>
  `syntax error, unexpected ${unexpected}${expecting === null ? "" : `, expecting ${expecting}`}: ${ends}`;

/**
 * An account the engine refuses itself for a colon written against it: the
 * stray token is that colon (`Assets:Cash:lower`, which is the colon scan's
 * when nothing goes on from it), or an account with a colon after it.
 */
const accountColon = (
  line: string,
  before: LexedToken | undefined,
  next: LexedToken,
) =>
  (next.name === "COLON" &&
    before?.name === "ACCOUNT" &&
    before.end === next.start) ||
  (next.name === "ACCOUNT" && line[next.end] === ":");

/**
 * The syntax error stock's grammar meets in `line` read as `reading`: a
 * keyword where a currency goes, a token after the last field, or a token
 * where the reading needed another (w31-routine/243): one in place of a directive's
 * field (w31-routine/290), the token after an `open` comma, a `balance` or
 * `price` amount's in place of its currency, a number expression's after an
 * operator (`ref: 1 +`, on the next line) or in place of its `)`. One the
 * engine refuses itself is `silent`: a token after the fields it refuses (a
 * tag on a `close`). So is an invalid token before the reading meets anything
 * else, since stock drops the directive at its lexer's error too. The engine
 * refuses some of the needed tokens and not others (`balance … 49.75 ~ 0.01,
 * USD` it reads clean, `… 49.75 ~ 0.01, NULL` not, `commodity TRUE` but not
 * `commodity TRUE EUR`), so those, and a keyword alone where it reads no
 * currency, are reported `unlessEngineRefuses`. A line that does not read as
 * `reading` up to there is left alone.
 */
function readingSyntaxError(
  line: string,
  reading: LineReading,
  walk: TokenWalk,
): Omit<StockSyntaxError, "index"> | undefined {
  const stopped = (
    read: boolean,
  ): Omit<StockSyntaxError, "index"> | undefined =>
    walk.stop === undefined ||
    walk.at < walk.tokens.length ||
    (read && walk.stop.end)
      ? undefined
      : {
          column: walk.stop.end ? 0 : walk.stop.at,
          code: "P0012",
          message: "syntax error",
          flagless: false,
          silent: true,
          invalidToken: !walk.stop.end,
          nextLine: walk.stop.end,
        };
  if (!reading.read(walk)) {
    const keyword = walk.keyword;
    if (keyword === undefined) {
      const needed = unexpectedAt(walk);
      return needed === undefined
        ? stopped(false)
        : {
            column: needed.column,
            code: "P0012",
            message: strayMessage(
              needed.name,
              needed.expecting,
              needed.hint ?? reading.ends,
            ),
            flagless: false,
            nextLine: needed.nextLine,
            unlessEngineRefuses: true,
          };
    }
    const written = KEYWORD_WRITTEN.exec(line.slice(keyword.token.start))![0];
    const bare = written.length === keyword.token.end - keyword.token.start;
    // The engine refuses a bare keyword where it reads no currency, but
    // reads past one with a currency after it (`commodity TRUE EUR`, w31-routine/290).
    return {
      column: keyword.token.start,
      code: "P0012",
      message: keywordMessage(keyword.token.name, keyword.expecting, written),
      flagless: false,
      unlessEngineRefuses: bare && !keyword.bare,
    };
  }
  const next = walk.tokens[walk.at];
  if (next === undefined) return stopped(true);
  const silent =
    reading.refused?.includes(next.name) === true ||
    accountColon(line, walk.tokens[walk.at - 1], next);
  return {
    column: next.start,
    code: "P0012",
    message: strayMessage(next.name, reading.expecting, reading.ends),
    flagless: false,
    silent,
    // Stock stops at the token, so what the engine refuses further on the
    // line (`ref: "x" #t ^l`) is not heard.
    restates: !silent,
  };
}

/**
 * The keyword of a dated directive read by {@link DIRECTIVE_READINGS}, spaced
 * or written directly against its date (`2026-01-02balance`, w31-routine/594),
 * and whatever is written against it: stock's lexer reads `openopen`, `open-`
 * and `open1` as the keyword and a token after it (w31-routine/290).
 */
const DIRECTIVE_KEYWORD = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*(close|commodity|pad|event|query|note|document|price|balance|open|custom)`,
  "u",
);

/** A dated directive's header, read as stock does: see {@link readingSyntaxError}. */
function directiveSyntaxError(
  header: string,
  endsFile: () => boolean,
): Omit<StockSyntaxError, "index"> | undefined {
  if (SIMPLE_HEADER.test(header) && !MAYBE_KEYWORD.test(header)) {
    return undefined;
  }
  const keyword = DIRECTIVE_KEYWORD.exec(header)?.[1]?.toUpperCase();
  if (keyword === undefined) return undefined;
  const walk = stockTokens(header, endsFile());
  if (!walk.take("DATE") || !walk.take(keyword)) return undefined;
  return readingSyntaxError(header, DIRECTIVE_READINGS[keyword]!, walk);
}

/**
 * Plain spellings no reading here finds an error in: a string, an account, a
 * currency, a tag, a date or a number, or an amount.
 */
const PLAIN_CURRENCY = String.raw`(?:[A-Z]|\/[0-9'._-]*[A-Z])(?:[A-Z0-9'._-]*[A-Z0-9])?(?![A-Z0-9'._-])`;
const PLAIN_VALUE = String.raw`"(?:[^"\\]|\\.)*"|[A-Z][A-Za-z0-9-]*(?::[A-Z0-9][A-Za-z0-9-]*)+|${PLAIN_CURRENCY}|#[A-Za-z0-9_/.-]+|\d{4}[-/]\d{1,2}[-/]\d{1,2}|-?\d+(?:,\d{3})*(?:\.\d*)?(?:[ \t]+${PLAIN_CURRENCY})?`;
/** A metadata value that is one plain value: the cheap test before the line is read. */
const SIMPLE_KEY_VALUE = withStockLines(
  new RegExp(
    String.raw`^[ \t]+[a-z][A-Za-z0-9_-]*:[ \t]*(?:${PLAIN_VALUE})?[ \t\r]*(?:;.*)?$`,
    "u",
  ),
);
/** A plain amount, as most are written. */
const PLAIN_AMOUNT = String.raw`-?\d+(?:,\d{3})*(?:\.\d*)?[ \t]+${PLAIN_CURRENCY}`;
const PLAIN_NUMBER = String.raw`-?\d+(?:,\d{3})*(?:\.\d*)?`;
/**
 * A cost's component as most are written: an amount (a number and its
 * currency, either alone, or a `#` and a total between them), a date, a
 * label or a `*`. Any other cost is read (w31-routine/291).
 */
const PLAIN_COST_COMPONENT = String.raw`\d{4}[-/]\d{1,2}[-/]\d{1,2}|"(?:[^"\\]|\\.)*"|\*|(?:${PLAIN_NUMBER}[ \t]*)?(?:#[ \t]+(?:${PLAIN_NUMBER}[ \t]*)?)?${PLAIN_CURRENCY}|${PLAIN_NUMBER}`;
const PLAIN_COST_COMPONENTS = String.raw`[ \t]*(?:(?:${PLAIN_COST_COMPONENT})(?:[ \t]*,[ \t]*(?:${PLAIN_COST_COMPONENT}))*)?[ \t]*`;
/** An account, as most are written. */
const PLAIN_ACCOUNT = String.raw`[A-Z][A-Za-z0-9-]*(?::[A-Z0-9][A-Za-z0-9-]*)+(?![A-Za-z0-9:-]|[^\x00-\x7f])`;
/**
 * A posting of an account, an optional plain amount, a plain cost and a plain
 * price: the cheap test before the line is read. A number that runs into a
 * comma (`-3.00,`) is read: stock's ends before it (w31-routine/297).
 */
const SIMPLE_POSTING = withStockLines(
  new RegExp(
    String.raw`^[ \t]+(?:[*!&#?%][ \t]*|[A-Z][ \t]+)?${PLAIN_ACCOUNT}(?:[ \t]+${PLAIN_NUMBER})?(?:[ \t]*${PLAIN_CURRENCY})?(?:[ \t]*\{${PLAIN_COST_COMPONENTS}\}|[ \t]*\{\{${PLAIN_COST_COMPONENTS}\}\})?(?:[ \t]*@@?[ \t]*${PLAIN_AMOUNT})?[ \t\r]*(?:;.*)?$`,
    "u",
  ),
);
/** A `close`, `commodity`, `price`, `balance`, `note` or `open` line as most are written: the cheap test before the header is read. */
const SIMPLE_HEADER = withStockLines(
  new RegExp(
    String.raw`^${SOURCE_DATE}[ \t]+(?:close[ \t]+${PLAIN_ACCOUNT}|commodity[ \t]+${PLAIN_CURRENCY}|price[ \t]+${PLAIN_CURRENCY}[ \t]+${PLAIN_AMOUNT}|balance[ \t]+${PLAIN_ACCOUNT}[ \t]+${PLAIN_AMOUNT}|note[ \t]+${PLAIN_ACCOUNT}[ \t]+"(?:[^"\\]|\\.)*"|open[ \t]+${PLAIN_ACCOUNT}(?:[ \t]+${PLAIN_CURRENCY}(?:[ \t]*,[ \t]*${PLAIN_CURRENCY})*)?)[ \t\r]*(?:;.*)?$`,
    "u",
  ),
);
/** A line stock's lexer starts with a key and its colon, whatever follows (`key:~`). */
const STOCK_KEY_LINE = /^[ \t]+[a-z][A-Za-z0-9_-]+:/u;
/** A keyword where a currency could go: the cheap test before a line is read for one. */
const MAYBE_KEYWORD = /TRUE|FALSE|NULL/u;

/** A metadata line's syntax error after its value, or a keyword where its amount's currency goes. */
function keyValueSyntaxError(
  line: string,
  endsFile: boolean,
): Omit<StockSyntaxError, "index"> | undefined {
  if (SIMPLE_KEY_VALUE.test(line) && !MAYBE_KEYWORD.test(line)) {
    return undefined;
  }
  return readingSyntaxError(
    line,
    KEY_VALUE_READING,
    stockTokens(line, endsFile),
  );
}

/**
 * A posting's keyword where a currency goes, or a token after its amount, cost
 * or price. `endsFile` says whether the line is the file's last, with no line
 * break after it, where stock names an unexpected end of the line the end of
 * the file.
 */
function postingStray(
  line: string,
  endsFile = false,
): Omit<StockSyntaxError, "index"> | undefined {
  const keyword = MAYBE_KEYWORD.test(line)
    ? postingKeywordCurrency(line)
    : undefined;
  if (keyword !== undefined) {
    return {
      column: keyword.column,
      code: "P0012",
      message: keywordMessage(
        keyword.unexpected,
        keyword.expecting,
        keyword.written,
      ),
      flagless: false,
    };
  }
  if (
    SIMPLE_POSTING.test(line) &&
    !MAYBE_KEYWORD.test(line) &&
    !mayReadCostShort(line)
  ) {
    return undefined;
  }
  const stray = postingStrayToken(line);
  if (stray === undefined) return undefined;
  // A keyword where the units go, which the engine reads as a currency.
  const keywordUnits =
    stray.noAmount === true &&
    (stray.unexpected === "BOOL" || stray.unexpected === "NONE");
  // The line's end, which stock places on the next line (w31-routine/292).
  const nextLine = stray.atLineEnd === true && !endsFile;
  return {
    column: nextLine ? 0 : stray.column,
    code: "P0012",
    message: keywordUnits
      ? keywordMessage(
          stray.unexpected,
          stray.expecting,
          KEYWORD_WRITTEN.exec(line.slice(stray.column))![0],
        )
      : strayMessage(
          stray.atLineEnd === true && endsFile
            ? "end of file"
            : stray.unexpected,
          stray.expecting,
          stray.hint ??
            (stray.readShort === undefined
              ? "nothing may follow a posting's amount, cost and price"
              : stray.readShort.written === undefined
                ? "a posting has one cost, written before its price"
                : `"${stray.readShort.written}" is not one number; a number has no spaces in it (1500.00 or 1,500.00)`),
        ),
    flagless: false,
    silent: stray.engineRefuses,
    invalidToken: stray.invalidToken,
    nextLine,
    unlessEngineRefuses: stray.unlessEngineRefuses,
  };
}

/**
 * The first syntax error stock's parser meets in a dated block's own lines,
 * the one that drops the directive: a bare booking method, a string where the
 * flag goes, an account with a colon after it, a currency that runs into a
 * `-`, a keyword where a currency goes, or a token after a line's last field.
 * `endsFile` says whether the block's line at that index is the file's last,
 * with no line break after it.
 */
function firstSyntaxError(
  text: string,
  lines: readonly string[],
  firstBodyLine: number,
  transaction: boolean,
  endsFile: (index: number) => boolean,
): StockSyntaxError | undefined {
  const header = lines[0]!;
  const maybeColon = MAYBE_TRAILING_COLON.test(text);
  const maybeMinus = MAYBE_CURRENCY_MINUS.test(text);
  const onHeader: StockSyntaxError[] = [];
  const flagless = FLAGLESS_HEADER.exec(header);
  if (flagless !== null) {
    onHeader.push({
      index: 0,
      column: flagless[0].length - 1,
      code: "P0012",
      message:
        "syntax error, unexpected STRING: a transaction has a flag (* or !) or txn after its date",
      flagless: true,
    });
  }
  // A token where the flag goes that starts no transaction, directive or
  // statement (`2026-02-01 @ "x"`, `2026-02-01 Ptxn "x"`, w31-routine/274): stock's
  // grammar error, or its lexer's, which the scan above may not read, at the
  // token. The engine refuses the line and those below it in its own words,
  // or books `Ptxn` as a `P` transaction. A string that does not close on
  // the line is the flagless header's, read where it closes. A token written
  // against the date is read the same way (`2026-08-30,COFFEE SHOP,-1.50`, a
  // pasted CSV row, w31-routine/337), so a run of such rows is one error, as in
  // stock, whose parser is still quiet at the next row's token.
  const after = tokenAfterDate(header, endsFile(0), DATE_THEN_TOKEN);
  if (DATE_ALONE.test(header)) {
    // Nothing after the date but a comment: stock errs at the line's end, on
    // the line below (at the end of a file, on the line), and the engine
    // refuses the line itself, in its words. Stock's parser is just as quiet
    // there straight after another error.
    onHeader.push({
      index: 0,
      column: 0,
      code: "P0012",
      message: strayMessage(
        endsFile(0) ? "end of file" : "EOL",
        null,
        DATED_LINE_HINT,
      ),
      flagless: true,
      silent: true,
      restates: true,
    });
  } else if (
    after !== null &&
    (after.name === undefined
      ? header[after.start] !== '"' && header[after.start] !== ";"
      : refusedAfterDate(after.name))
  ) {
    onHeader.push({
      index: 0,
      column: after.start,
      code: "P0012",
      message:
        after.name === undefined
          ? invalidTokenAt(header, after.start).message
          : strayMessage(after.name, null, DATED_LINE_HINT),
      // Its lexer's error is heard right after another error too.
      flagless: after.name !== undefined,
      restates: true,
    });
  }
  const booking = OPEN_WITH_BARE_BOOKING.exec(header)?.[1];
  if (booking !== undefined) {
    onHeader.push({
      index: 0,
      column: header.search(
        withStockLines(new RegExp(`${booking}[ \\t]*(?:;.*)?$`, "u")),
      ),
      code: "SYNTAX",
      message: `syntax error, unexpected CURRENCY, expecting end of file or EOL: the booking method is a quoted string, "${booking}"`,
      flagless: false,
    });
  }
  const colon = maybeColon
    ? trailingColon(header, HEADER_COLON_RULES)
    : undefined;
  if (colon !== undefined) onHeader.push({ index: 0, ...colon });
  if (maybeMinus) {
    const minus = currencyMinus(header, HEADER_MINUS_RULES);
    if (minus !== undefined) onHeader.push({ index: 0, ...minus });
    const custom = customCurrencyMinus(header, () => endsFile(0));
    if (custom !== undefined) onHeader.push(custom);
  }
  // On a tie the rules above keep their own words.
  const directive = directiveSyntaxError(header, () => endsFile(0));
  if (directive !== undefined) {
    onHeader.push({ index: directive.nextLine === true ? 1 : 0, ...directive });
  }
  if (onHeader.length > 0) {
    return onHeader.reduce((a, b) => earlier(a, b)!);
  }
  for (const { index, line, key } of bodyLines(lines, firstBodyLine)) {
    const posting =
      key === null && transaction ? fullBodyLine(lines, index) : undefined;
    const colon = maybeColon
      ? trailingColon(
          line,
          key !== null
            ? KEY_VALUE_COLON_RULES
            : transaction
              ? POSTING_COLON_RULES
              : [],
        )
      : undefined;
    const minus: StockSyntaxError | undefined = !maybeMinus
      ? undefined
      : key !== null
        ? (() => {
            const m = currencyMinus(line, KEY_VALUE_MINUS_RULES);
            return m && { index, ...m };
          })()
        : posting !== undefined
          ? placeInBodyLine(index, posting, postingMinus(posting.text))
          : undefined;
    const stray: StockSyntaxError | undefined =
      key !== null || STOCK_KEY_LINE.test(line)
        ? (() => {
            const s = keyValueSyntaxError(line, endsFile(index));
            return (
              s && { index: s.nextLine === true ? index + 1 : index, ...s }
            );
          })()
        : posting !== undefined
          ? placeInBodyLine(
              index,
              posting,
              postingStray(posting.text, endsFile(posting.end)),
            )
          : undefined;
    const found = earlier(earlier(colon && { index, ...colon }, minus), stray);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Where stock's lexer starts an invalid token in a currency the engine reads
 * whole: at the first `.`, `_` or `'` after its last capital or digit and any
 * `-` (`QAB.`, `QAB-.`), or at the capital itself when it is a lone one
 * (`X.`, `X-`), since a lone capital is a currency only before whitespace. A
 * `-` alone after the currency is a token of its own, refused by the grammar
 * instead (see `currencyMinus`), and a lone capital's `-` that an account goes
 * on from (`X-:Cash`) is left alone. A lone capital before anything but
 * whitespace starts one too (`X}`, `X` ending the file).
 */
function currencyTailOffsets(text: string): number[] {
  if (!MAYBE_CURRENCY_TAIL.test(text)) return [];
  const offsets: number[] = [];
  for (const match of text.matchAll(CURRENCY_RUN_OR_TOKEN_RE)) {
    const run = match[0];
    if (run.startsWith('"') || run.startsWith(";")) continue;
    if (run.length === 1) {
      offsets.push(match.index);
      continue;
    }
    let last = run.length - 1;
    while (last > 0 && !/[A-Z0-9]/u.test(run[last]!)) last -= 1;
    if (last === run.length - 1) continue;
    if (last === 0) {
      const next = text[match.index + run.length];
      const continuesAccount =
        /^[A-Z]-+$/u.test(run) &&
        next !== undefined &&
        ACCOUNT_CHARACTER.test(next);
      if (!continuesAccount) offsets.push(match.index);
      continue;
    }
    let at = last + 1;
    while (run[at] === "-") at += 1;
    if (at < run.length) offsets.push(match.index + at);
  }
  return offsets;
}

/** A token stock's lexer refuses, where it stands, its error, and what to do about it. */
interface InvalidToken {
  line: number;
  column: number;
  message: string;
  hint: string | null;
}

/** What to write instead of a bool stock's lexer refuses (w31-routine/248). */
const LOWERCASE_BOOL_HINT =
  'a bool is TRUE or FALSE, in capitals; write one of those, or quote the word ("true") for a string. Beancount drops the entry or statement that holds this one';

/** What to do about the entry a string a tag line opens runs into (w31-routine/269). */
const RUNAWAY_STRING_HINT =
  'a " on the tag line above opened a string that Beancount reads up to the next ", so the entry that quote opened is dropped; begin that line with ; (or with # and a space) to make it a comment';
/** The same, for a string a line of text opens, or an indented line no entry holds (w31-routine/299). */
const RUNAWAY_TEXT_HINT =
  'a " on a line of text above, which no entry holds, opened a string that Beancount reads up to the next ", so the entry that quote opened is dropped; begin that line with ; to make it a comment';
/** What follows stock's syntax error for a string that starts a line and runs on past it (w31-routine/299). */
const RUNAWAY_TEXT_LINE =
  'the " that starts a line above opened a string that Beancount reads up to this one, and no entry starts with a string, so the entry this quote opened is dropped; begin that line with ; to make it a comment';
/** What to write instead of a quote stock's lexer reads inside a token (w31-routine/266). */
const STRAY_QUOTE_HINT =
  'Beancount opens a string only where a token starts and the string closes, so it reads this " as part of the token and drops the whole entry; inside a string write a quote as \\" ("Dell 27\\" Monitor"), and end no line inside one with \\';

/** What to write instead of a date that is no calendar day (w31-routine/259). */
const refusedDateHint = ({ date, nearest }: RefusedDate) =>
  `${date} is no calendar day, so Beancount drops the entry or statement that holds it; write a real day as YYYY-MM-DD (such as ${nearest}), or quote the value ("${date}") to keep it as text`;

/**
 * Each token stock's lexer refuses in `source`: a number with no leading
 * digit (`.50`, `-.5`), at the dots `withLeadingZeros` gives a zero so none is
 * read clean, a currency that ends in `.`, `_` or `'` (`QAB.`), a lone
 * capital before anything but whitespace (`X.`, `X}`), and a bool spelled
 * `true`, `True`, `false` or `False`, each an `Invalid token`, and a date
 * that is no calendar day (`2026-02-30`), a `ValueError` (w31-routine/259). An
 * invalid token runs to the next whitespace (`(.5+1)` is `.5+1)`, `{1 QAB.}`
 * is `.}`, `true,` is `true,`), and the lexer skips all of it, so a dot, a
 * currency or a date inside one starts no other. On the lines a stray quote
 * keeps from the engine (w31-routine/266), every token the lexer refuses
 * ({@link strayQuoteLexerErrors}). A number whose commas stock refuses
 * (`1,2`, a `ValueError`, w31-routine/321) on a dated directive's line or an indented
 * one: the scans of statements and of column-0 lines read the rest. `read` is `source` with its stray quotes masked, which the scans
 * read; the tokens are quoted as written. Lines are counted from 0, and
 * `dated` holds the dated directives' `[start, end)` line ranges, in order.
 */
function invalidTokens(
  source: string,
  read: string,
  strayRanges: ReadonlyArray<readonly [number, number]>,
  runaways: readonly RunawayString[],
  recovered: ReadonlyMap<number, number>,
  dated: ReadonlyArray<readonly [number, number]>,
): InvalidToken[] {
  const text = commentSkippedLines(read);
  const found: InvalidToken[] = [];
  const tails = currencyTailOffsets(text);
  const dots = leadingDotOffsets(text);
  const bools = lowercaseBoolOffsets(text);
  const dates = refusedDates(text);
  const numbers = misgroupedNumbers(source);
  const strayLines = strayQuoteLexerErrors(
    source,
    strayRanges,
    runaways,
    recovered,
  );
  const offsets =
    tails.length === 0 &&
    bools.length === 0 &&
    dates.length === 0 &&
    numbers.length === 0 &&
    strayLines.size === 0
      ? dots
      : [
          ...dots,
          ...tails,
          ...bools,
          ...dates.map(({ offset }) => offset),
          ...numbers.map(({ start }) => start),
          ...strayLines.keys(),
        ].sort((a, b) => a - b);
  const boolAt = new Set(bools);
  const dateAt = new Map(dates.map((date) => [date.offset, date]));
  const numberEnd = new Map(numbers.map(({ start, end }) => [start, end]));
  const scanned = new Set([...dots, ...tails, ...bools, ...dateAt.keys()]);
  let line = 0;
  let lineStart = 0;
  let tokenEnd = 0;
  let datedAt = 0;
  let strayAt = 0;
  /** Whether a number on `line` is this scan's: see above. Asked in order. */
  const readsNumberOn = (line: number) => {
    while (strayAt < strayRanges.length && strayRanges[strayAt]![1] <= line) {
      strayAt += 1;
    }
    if ((strayRanges[strayAt]?.[0] ?? Infinity) <= line) return false;
    while (datedAt < dated.length && dated[datedAt]![1] <= line) datedAt += 1;
    return (
      (dated[datedAt]?.[0] ?? Infinity) <= line ||
      text[lineStart] === " " ||
      text[lineStart] === "\t"
    );
  };
  for (const offset of offsets) {
    if (offset < tokenEnd) continue;
    for (
      let newline = text.indexOf("\n", lineStart);
      newline !== -1 && newline < offset;
      newline = text.indexOf("\n", lineStart)
    ) {
      line += 1;
      lineStart = newline + 1;
    }
    const number = numberEnd.get(offset);
    if (number !== undefined && readsNumberOn(line)) {
      tokenEnd = number;
      found.push({
        line,
        column: offset - lineStart,
        message: `ValueError: Invalid number format: '${source.slice(offset, number)}'`,
        hint: NUMBER_FORMAT_HINT,
      });
      continue;
    }
    // One the scans of statements, of column-0 lines or of stray quotes read.
    if (
      number !== undefined &&
      !scanned.has(offset) &&
      !strayLines.has(offset)
    ) {
      continue;
    }
    const date = dateAt.get(offset);
    if (date !== undefined) {
      tokenEnd = offset + date.date.length;
      found.push({
        line,
        column: offset - lineStart,
        message: `ValueError: ${date.reason}`,
        hint: refusedDateHint(date),
      });
      continue;
    }
    const lexed = scanned.has(offset) ? undefined : strayLines.get(offset);
    if (lexed !== undefined) {
      tokenEnd = lexed.end;
      found.push({
        line,
        column: offset - lineStart,
        message: lexed.message,
        hint:
          lexed.hint !== undefined
            ? lexed.hint
            : source.slice(offset, lexed.end).includes('"')
              ? STRAY_QUOTE_HINT
              : UNREADABLE_TOKEN_HINT,
      });
      continue;
    }
    INVALID_TOKEN.lastIndex = offset;
    const length = INVALID_TOKEN.exec(text)![0].length;
    tokenEnd = offset + length;
    found.push({
      line,
      column: offset - lineStart,
      message: `Invalid token: '${source.slice(offset, tokenEnd)}'`,
      hint: boolAt.has(offset) ? LOWERCASE_BOOL_HINT : null,
    });
  }
  return found;
}

/**
 * A string stock's parser drops with the line it opens on, which goes on past
 * that line ({@link strayQuoteTokens}' `runaway`, w31-routine/269, w31-routine/299): the line
 * it opens on, its quote's offset (`start`), and the line and column, from 0,
 * of its closing quote. `text` marks a column-0 line of text with words before
 * the quote, which the text scan reads as it reads any such line, its hints
 * with it.
 */
interface RunawayString {
  line: number;
  start: number;
  closingLine: number;
  closingColumn: number;
  text: boolean;
}

/** Each {@link RunawayString} in `source`, in order. */
function runawayStrings(source: string): RunawayString[] {
  const found: RunawayString[] = [];
  let line = 0;
  let lineStart = 0;
  for (const { start, end, runaway } of strayQuoteTokens(source)) {
    if (!runaway) continue;
    for (
      let newline = source.indexOf("\n", lineStart);
      newline !== -1 && newline < start;
      newline = source.indexOf("\n", lineStart)
    ) {
      line += 1;
      lineStart = newline + 1;
    }
    const string = source.slice(start, end);
    const lastBreak = string.lastIndexOf("\n");
    found.push({
      line,
      start,
      closingLine: line + string.split("\n").length - 1,
      closingColumn: string.length - 2 - lastBreak,
      // Not a tag line's, an indented line's or one the quote starts.
      text: start > lineStart && !/[ \t#]/u.test(source[lineStart]!),
    });
  }
  return found;
}

/**
 * The first line of each of `ranges` (from `strayQuoteLineRanges`) that is a
 * column-0 line of text with a declaration stock's parser reads past its
 * words (`old 2026-08-30 * "Cafe" "Latte`, w31-routine/285), by line, with the column
 * that declaration starts at (w31-routine/301). A tag line's are a tag line's
 * (w31-routine/269). `lines` are read with each stray quote masked.
 */
function recoveredRangeStarts(
  lines: readonly string[],
  ranges: ReadonlyArray<readonly [number, number]>,
): Map<number, number> {
  const starts = new Map<number, number>();
  for (const [start] of ranges) {
    const line = lines[start]!;
    if (tagLineStop(line) !== undefined) continue;
    const declaration = declarationOf(refusedLineStop(line));
    if (declaration !== undefined) starts.set(start, declaration.at);
  }
  return starts;
}

/**
 * Stock's lexer errors on the lines a stray quote keeps from the engine
 * (`ranges`, from `strayQuoteLineRanges`, w31-routine/266), by offset: the engine raises none there,
 * so these are what stock says of them (`Invalid token: 'Monitor"'`, and each
 * other token it cannot read on those lines: `"first`, `line`, `\`). On a
 * range's tag line, the words of a comment, they carry no hint (`null`) but
 * the tag's error's; below one whose string runs on (w31-routine/269), they carry
 * {@link RUNAWAY_STRING_HINT}. Below any other line a string stock's parser
 * drops runs on from (`runaways`, w31-routine/299), they carry
 * {@link RUNAWAY_TEXT_HINT}; on such a line of text, the text scan reports
 * them, with its hints (`TEXT_LINE`), as it does on any line of text. So it
 * does the words before the declaration a range's first line starts past them
 * (`recovered`, its column by line, w31-routine/301).
 */
function strayQuoteLexerErrors(
  source: string,
  ranges: ReadonlyArray<readonly [number, number]>,
  runaways: readonly RunawayString[],
  recovered: ReadonlyMap<number, number>,
): Map<number, { end: number; message: string; hint?: string | null }> {
  const errors = new Map<
    number,
    { end: number; message: string; hint?: string | null }
  >();
  if (ranges.length === 0) return errors;
  const lineStarts = [0];
  for (
    let newline = source.indexOf("\n");
    newline !== -1;
    newline = source.indexOf("\n", newline + 1)
  ) {
    lineStarts.push(newline + 1);
  }
  let next = 0;
  for (const [start, end] of ranges) {
    const from = lineStarts[start]!;
    const to = lineStarts[end] ?? source.length;
    const tagLineEnd = lineStarts[start + 1] ?? source.length;
    const tagLine = tagLineStop(
      source.slice(from, tagLineEnd).replace(/\n$/u, ""),
    );
    while (next < runaways.length && runaways[next]!.start < from) next += 1;
    const candidate = tagLine === undefined ? runaways[next] : undefined;
    const runaway =
      candidate !== undefined && candidate.start < to ? candidate : undefined;
    const openingEnd =
      runaway === undefined
        ? to
        : (lineStarts[runaway.line + 1] ?? source.length);
    const textEnd = from + (recovered.get(start) ?? 0);
    for (const error of stockLexerErrors(source, from, to)) {
      if (error.start < textEnd) continue;
      if (tagLine !== undefined) {
        errors.set(error.start, {
          ...error,
          hint:
            error.start < tagLineEnd
              ? null
              : tagLine.kind === "string"
                ? RUNAWAY_STRING_HINT
                : undefined,
        });
      } else if (runaway === undefined) {
        errors.set(error.start, error);
      } else if (error.start >= openingEnd) {
        errors.set(error.start, { ...error, hint: RUNAWAY_TEXT_HINT });
      } else if (!runaway.text || error.start < lineStarts[runaway.line]!) {
        errors.set(error.start, error);
      }
    }
  }
  return errors;
}

/** A number as stock's lexer takes one, before it refuses `1,00`. */
const LEXED_NUMBER = /(?:\d[\d,]+\d|\d+)(?:\.\d*)?/y;
const OPTION_TRAILER_ENDS =
  "nothing may follow an option's name and value, so the option is not applied";
/** One of stock's errors on a line, at a column from 0. */
type LineError = { column: number; message: string };

/**
 * Stock's errors for the tokens of `line` from `start`, where its grammar
 * takes none: the first is the syntax error `unexpected` words for it, unless
 * that is `undefined` (stock's parser is quiet), and its lexer reports each
 * invalid token on the line as well (`extra`, `1,00`). After the first token
 * the grammar says nothing more. With `openStringEnds`, a string that goes on
 * past the line ends the reading; otherwise its quote starts an invalid token.
 * Columns are from 0.
 */
function strayTokenErrors(
  line: string,
  start: number,
  endsFile: boolean,
  unexpected: ((token: string) => string) | undefined,
  openStringEnds = false,
): LineError[] {
  const found: LineError[] = [];
  let failed = unexpected === undefined;
  for (let at = start; ;) {
    SPACE.lastIndex = at;
    at += SPACE.exec(line)![0].length;
    if (at >= line.length || line[at] === ";") return found;
    const token = stockTokenAt(line, at, endsFile);
    if (token !== undefined) {
      if (!failed) {
        found.push({ column: at, message: unexpected!(token.name) });
      }
      failed = true;
      at = token.end;
      continue;
    }
    if (openStringEnds && line[at] === '"') return found;
    const { message, length } = invalidTokenAt(line, at);
    found.push({ column: at, message });
    failed = true;
    at += length;
  }
}

/** Stock's lexer's error for the token it cannot read at `at` in `line`, and the token's length. */
function invalidTokenAt(
  line: string,
  at: number,
): { message: string; length: number } {
  LEXED_NUMBER.lastIndex = at;
  const number = LEXED_NUMBER.exec(line)?.[0];
  INVALID_TOKEN.lastIndex = at;
  const invalid = number ?? INVALID_TOKEN.exec(line)![0];
  return {
    message:
      number === undefined
        ? `Invalid token: '${invalid}'`
        : `ValueError: Invalid number format: '${invalid}'`,
    length: invalid.length,
  };
}

/**
 * Each `option` line in `read` with text after its value, outside a
 * string, with stock's errors for it (w31-routine/184): its grammar wants the line to
 * end after the value, so the first token is `syntax error, unexpected
 * <TOKEN>, expecting end of file or EOL` (see {@link strayTokenErrors}). The
 * engine never reads these lines (`withoutOptionsWithTrailers`). `read` is
 * the source with each stray quote masked; the tokens are read from
 * `written`, its lines as written. Lines are counted from 0.
 */
function optionsWithTrailers(
  read: string,
  written: readonly string[],
): Array<{ line: number; errors: LineError[] }> {
  if (!mayHoldOptionWithTrailer(read)) return [];
  const found: Array<{ line: number; errors: LineError[] }> = [];
  const lines = read.split("\n");
  let inString = false;
  lines.forEach((line, index) => {
    if (!inString && isSkippedLine(line)) return;
    const startsInsideString = inString;
    inString = endsInsideString(line, inString);
    if (startsInsideString) return;
    // Matched without a CRLF's `\r`, read with it: `X\r` is no capital.
    const head = OPTION_WITH_TRAILER_RE.exec(line.replace(/\r$/u, ""))?.[1];
    if (head === undefined) return;
    found.push({
      line: index,
      errors: strayTokenErrors(
        written[index]!,
        head.length,
        index === lines.length - 1,
        (token) => strayMessage(token, END_OF_LINE, OPTION_TRAILER_ENDS),
      ),
    });
  });
  return found;
}

/** An indented `;` comment or `*` org-mode line: the indented lines the engine skips. */
const INDENTED_SKIPPED = /^[ \t]+[;*]/u;
/** An indented line. */
const INDENTED = /^[ \t]+\S/u;
/** A line stock's lexer reads as its end alone: blank, or whitespace only. */
const BLANK = /^[ \t\r]*$/u;
const UNEXPECTED_INDENT =
  "syntax error, unexpected INDENT: an indented line continues the dated directive straight above it, and none is open here (a blank line, a column-0 comment or a non-dated line closes it); start this line at column 1";

/**
 * A line `isSkippedLine` names that stock's lexer reads tokens from
 * (w31-routine/244). Its skip rule matches the line's first character and the one
 * after it (a CRLF's `\r` counts), so a line holding the character alone is a
 * token of its own; and flex takes a tag, which is as long and listed first,
 * over the skip, so `#` and a tag character starts with a tag.
 */
const UNSKIPPED_LINE = /^(?:#[A-Za-z0-9_/.-]|[*#:!&?%]$)/u;
const TAG_LINE =
  "a line that starts with # and a letter, a digit or one of -_/. starts with a tag, not a comment, and no entry starts with a tag; begin a comment with ; (or with # and a space)";
const loneMark = (mark: string) =>
  `Beancount skips a line that starts with *, #, :, !, &, ? or % only when more follows on it, so a ${mark} alone is a token, not a comment; write ; for an empty comment line`;

/**
 * The tokens a declaration starts with: a date, or a statement's keyword. A
 * column-0 line of text that starts with one is shifted, and the error stock's
 * parser meets on it comes later (w31-routine/270).
 */
const DECLARATION_STARTS: ReadonlySet<string> = new Set([
  "DATE",
  "OPTION",
  "PLUGIN",
  "INCLUDE",
  "PUSHTAG",
  "POPTAG",
  "PUSHMETA",
  "POPMETA",
]);
/** Whether stock's lexer refuses the next token in `line` from `at`, a string's quote aside. */
const refusesTokenAfter = (line: string, at: number, endsFile: boolean) => {
  SPACE.lastIndex = at;
  const next = at + SPACE.exec(line)![0].length;
  return (
    next < line.length &&
    line[next] !== ";" &&
    line[next] !== '"' &&
    stockTokenAt(line, next, endsFile) === undefined
  );
};
/** What to do about a column-0 line of text that starts no entry (w31-routine/270). */
const TEXT_LINE =
  "a line at column 1 starts an entry with its date, or a statement with its keyword; begin a note with ; to make it a comment, and indent a posting or a metadata line under its entry";
/** The same, where stock drops the entry straight above the line for it (w31-routine/270). */
const DROPS_DIRECTIVE_ABOVE =
  "Beancount cannot read the token this line starts with, so it drops the entry straight above the line too, and none of that entry counts; begin a note with ; to make it a comment, and indent a posting or a metadata line under its entry";

/**
 * Stock's errors for a column-0 line its lexer does not skip (w31-routine/244, see
 * {@link UNSKIPPED_LINE}): its first token, a TAG or a lone HASH, ASTERISK,
 * COLON or FLAG, starts no entry, so it is `syntax error, unexpected <TOKEN>`
 * where stock's parser is `heard`, and each invalid token after it is
 * reported all the same. A string that goes on past the line ends the
 * reading: the lines it runs on into are read with the stray quotes
 * (w31-routine/269). Columns are from 0.
 */
const unskippedLineErrors = (line: string, endsFile: boolean, heard: boolean) =>
  strayTokenErrors(
    line,
    0,
    endsFile,
    heard
      ? (token) =>
          strayMessage(
            token,
            null,
            token === "TAG" ? TAG_LINE : loneMark(line[0]!),
          )
      : undefined,
    true,
  );

/**
 * The errors this scan gives in place of the engine's own parse error on the
 * same line (w31-routine/255): see {@link refusedLineErrors}.
 */
const restating = new WeakSet<BeancountError>();

/** Whether `error` is stock's word for a line the engine refused itself, which the engine's own parse error there gives way to. */
export const restatesEngineParseError = (error: BeancountError): boolean =>
  restating.has(error);

/**
 * Each line, as `file` and its 1-based number joined by a NUL, where the
 * engine's parse error gives way whether or not this scan reports anything
 * on the line, by the errors {@link stockSyntaxErrors} returned:
 *
 *  - a dated directive after a tag that the engine refused (w31-routine/269). Stock's
 *    parser, quiet after the tag's error, drops it without a word of its own;
 *    what this scan reports there is its lexer's;
 *  - a column-0 line of text that starts no entry (w31-routine/270), whose errors
 *    this scan gives as stock's lexer and parser give them, its parser's
 *    only where it is not quiet (`TODO` a line below another such line is
 *    none).
 */
const restatedLinesOf = new WeakMap<
  readonly BeancountError[],
  ReadonlySet<string>
>();
const NO_LINES: ReadonlySet<string> = new Set();

/** The lines {@link stockSyntaxErrors} found the engine's parse error on gives way, though it may report nothing there: see {@link restatedLinesOf}. */
export const linesRestated = (
  scanned: readonly BeancountError[],
): ReadonlySet<string> => restatedLinesOf.get(scanned) ?? NO_LINES;

/** What to write instead of a number whose commas stock refuses (w31-routine/321). */
const NUMBER_FORMAT_HINT =
  'Beancount reads a comma in a number only between groups of three digits (1,234.56), so it drops the whole entry and none of its postings count; write a decimal with a dot (10.50), or quote a text value ("1,2")';
/** A string's rest on a line that starts inside it, then blanks: what comes before the first token after it. */
const STRING_REST = withStockLines(/^(?:[^"\\]|\\.)*"[ \t]*/u);

/** The column of the first token after the string `line` starts inside, if one follows on the line. */
function firstTokenAfterString(line: string): number | undefined {
  const rest = STRING_REST.exec(line)?.[0].length;
  return rest === undefined || rest === line.length || line[rest] === ";"
    ? undefined
    : rest;
}

/** What to do about a token stock's lexer cannot read (w31-routine/255). */
const UNREADABLE_TOKEN_HINT =
  'Beancount cannot read this token, so it drops the whole entry and none of its postings count; quote a text value ("bank"), write a currency in capitals (USD) and a decimal with a dot (10.00)';
/** The tokens a transaction's body line may start with: a flag, an account, a key, a tag or a link. */
const BODY_LINE_STARTS: ReadonlySet<string> = new Set([
  "FLAG",
  "ASTERISK",
  "HASH",
  "CAPITAL",
  "ACCOUNT",
  "KEY",
  "TAG",
  "LINK",
]);

/**
 * Stock's words for a line of a dated directive that the engine refused with
 * its own parse error (w31-routine/255), where the engine says only `parse error:
 * unexpected input`: its lexer's error at each token it cannot read
 * (`source: bank` is `Invalid token: 'bank'`; `10.00 usd`, `$10.00`, `k:
 * "x"`, `Source: "x"`, `10,00 USD`, which is `Invalid number format`), and,
 * on a transaction's body line whose first token starts no posting, key or
 * tags line (`- note`, `5 USD`), its grammar's `syntax error, unexpected
 * <TOKEN>` (`opening`). Stock drops the directive at either, as the engine is
 * now handed it blank (`parse-refused-directives.ts`). A string that goes on
 * past the line ends the reading. Columns are from 0.
 */
function refusedLineErrors(
  line: string,
  endsFile: boolean,
  body: boolean,
): { lexed: LineError[]; opening?: LineError } {
  const lexed = strayTokenErrors(line, 0, endsFile, undefined, true);
  if (!body) return { lexed };
  SPACE.lastIndex = 0;
  const at = SPACE.exec(line)![0].length;
  const first = line[at] === ";" ? undefined : stockTokenAt(line, at, endsFile);
  if (first === undefined || BODY_LINE_STARTS.has(first.name)) {
    return { lexed };
  }
  return {
    lexed,
    opening: {
      column: at,
      message: strayMessage(
        first.name,
        END_OF_LINE_OR_TAG_LINK,
        "a line in an entry starts with a flag, an account, a key and its colon, or a tag or a link",
      ),
    },
  };
}

/**
 * An indented line with a statement's keyword, or a date and what may be a
 * flag or a keyword, on it, first or later (w31-routine/285, w31-routine/289): the cheap test
 * before one is read for a declaration.
 */
const MAY_INDENT_DECLARATION = withStockLines(
  /^[ \t]+(?:[^ \t\r\n;][^\n]*?)?(?:\d{4,}[-/]\d+[-/]\d+[ \t]*[*!&#?%A-Za-z]|option|plugin|include|pushtag|poptag|pushmeta|popmeta)/mu,
);
/** The tokens a statement starts with, as stock's grammar names them. */
const STATEMENT_TOKENS: ReadonlySet<string> = new Set([
  "OPTION",
  "PLUGIN",
  "INCLUDE",
  "PUSHTAG",
  "POPTAG",
  "PUSHMETA",
  "POPMETA",
]);
/** What to do about an indented line that starts a declaration (w31-routine/285). */
const INDENTED_DECLARATION =
  "an indented line continues the entry above it, and none starts with a date or a statement's keyword, so Beancount drops that entry here and reads this line as an entry or statement of its own; start it at column 1, after a blank line";
/** What to do about an indented line with a declaration run onto it (w31-routine/289). */
const RUN_ON_DECLARATION =
  "a line holds one entry or statement, so Beancount drops the entry this line is in here and reads the one after it on its own; start that one at column 1, on a line of its own";

/**
 * The first of a dated directive's body `lines` (from `firstBodyLine`, outside
 * a string) on which stock's parser recovers to a declaration (`  include
 * "x"`, `  2026-08-30 * "Coffee"`, `  Assets:Cash -5.00 USD 2026-08-30 *
 * "Coffee"`, see `indentedLineRecovery`), at the token it refuses there, with
 * its syntax error (`undefined` where its lexer refuses the token, which is
 * the lexer's error) and the declaration read; `undefined` when none does.
 */
function indentedDeclarationAt(
  lines: readonly string[],
  firstBodyLine: number,
  transaction: boolean,
):
  (Place & { message: string | undefined; read: DeclarationRead }) | undefined {
  let inString = false;
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    const startsInString = inString;
    inString = endsInsideString(line, inString);
    if (startsInString || at < firstBodyLine) continue;
    if (!MAY_INDENT_DECLARATION.test(line)) continue;
    const recovery = indentedLineRecovery(line, transaction);
    const read = declarationRead(line, recovery?.stop);
    if (read === undefined) continue;
    const { column, name, expecting } = recovery!.refused;
    const first = column === /^[ \t]+/u.exec(line)![0].length;
    return {
      index: at,
      column,
      message:
        name === undefined
          ? undefined
          : strayMessage(
              name,
              expecting,
              first && (name === "DATE" || STATEMENT_TOKENS.has(name))
                ? INDENTED_DECLARATION
                : RUN_ON_DECLARATION,
            ),
      read,
    };
  }
  return undefined;
}

/** A block of a file, or a dated directive stock's parser reads from an indented line of one, its declaration `recovered` (w31-routine/289). */
type RecoveredBlock = SourceBlock & { recovered?: DeclarationRead };

/** What to do about a dated line stock reads a declaration later on (w31-routine/287). */
const RECOVERED_LINE_HINT =
  "a line holds one entry or statement, so Beancount drops this one here and reads the one after it on its own; start that one on a line of its own";

/**
 * Stock's syntax error on `header`, a dated line whose directive it refuses
 * for a declaration later on the line (w31-routine/287, `datedLineStop`), in the words
 * the scan has for that token, and the tokens its parser shifted before it;
 * `undefined` where its lexer refuses the token, which is the lexer's error.
 */
function recoveredLineError(
  header: string,
  endsFile: boolean,
): { column: number; message: string; shifted: number } | undefined {
  const refused = datedLineError(header);
  if (refused?.name === undefined) return undefined;
  const flag = tokenAfterDate(header, endsFile);
  const transaction = flag?.name !== undefined && FLAG_TOKENS.has(flag.name);
  const found = firstSyntaxError(
    header,
    [header],
    1,
    transaction,
    () => endsFile,
  );
  const message =
    found?.index === 0 &&
    found.column === refused.column &&
    found.nextLine !== true
      ? found.message
      : transaction && refused.shifted > 1
        ? strayMessage(refused.name, END_OF_LINE_OR_TAG_LINK, HEADER_HINT)
        : strayMessage(refused.name, null, RECOVERED_LINE_HINT);
  return { column: refused.column, message, shifted: refused.shifted };
}

/**
 * Whether stock's grammar refuses `read`, a dated directive read past an error
 * on its line, in turn, with no declaration after it to read on to
 * (`// 2026-08-30 custom "ev" 2026-08-31 * "b"`, w31-routine/287): stock drops it.
 */
const refusesDirective = (read: DeclarationRead) =>
  read.dated && datedLineError(read.line) !== undefined;

/**
 * Stock's syntax errors in the declarations its parser reads in turn on a
 * line before `read`'s, each refused for the next (`// 2026-08-30 balance
 * Assets:Cash 0 USD 2026-08-31 * "b"`: the balance's `unexpected DATE`,
 * w31-routine/287), and `read`'s own `withLast` where stock refuses it in turn. Each
 * starts right after an error, so stock reports its own only once it has
 * shifted three of its tokens. Columns are from 0.
 */
function passedDeclarationErrors(
  read: DeclarationRead,
  withLast = false,
): LineError[] {
  const errors: LineError[] = [];
  const links = withLast ? read.links : read.links.slice(0, -1);
  for (const link of links) {
    const found = link.dated
      ? recoveredLineError(link.line, false)
      : statementSyntaxError(link.line, false);
    if (found !== undefined && found.shifted >= 3) {
      errors.push({ column: found.column, message: found.message });
    }
  }
  return errors;
}

/**
 * Stock's parser over the lines no dated directive's block holds (w31-routine/240):
 * the gaps between blocks, and a non-dated directive's indented lines. Its
 * grammar takes an indented line only inside a dated directive's block,
 * straight under its header, a posting or a metadata line, so out here every
 * indented line is `syntax error, unexpected INDENT`. The engine refuses each
 * of them itself but an indented `;` comment or `*` org-mode line, which it
 * skips, and a line in `strayRanges`, which it is handed blank for a stray
 * quote (w31-routine/266): `on.indent` hears of those, by their 0-based line. It skips a
 * column-0 line stock's lexer reads tokens from too ({@link UNSKIPPED_LINE},
 * w31-routine/244): `on.unskipped` hears of each, whether stock's parser reports its
 * syntax error, and, on a tag line, the column a dated directive or a
 * statement after the tag starts at (w31-routine/269, w31-routine/285). Stock's parser reads
 * that directive with its indented lines, and is not quiet after it or the
 * statement unless the engine refused one of their lines (`on.refused`, by
 * 0-based line) or stock's grammar refuses the directive in turn, which
 * `on.dropped` hears of (w31-routine/287). A tag line the engine is handed blank
 * with the lines below it, for a stray quote or a string it opens that runs
 * on (`strayRanges`), is read with them, and `on.unskipped` hears it is
 * `blanked`. `on.text` hears of each other column-0 line, text that starts no
 * entry (w31-routine/270): how many tokens stock's parser has yet to shift before it
 * reports a syntax error (`quiet`, below), whether a dated directive (one
 * after a tag too) ends straight above it, whether the engine is handed it
 * blank, and the column a declaration stock reads past its first token starts
 * at (`// 2026-08-30 * …`, `old include "x"`, w31-routine/285), which is read as a tag
 * line's is.
 *
 * After a syntax error stock's parser reports nothing more until it has
 * shifted three tokens (bison's `yyerrstatus`); `quiet` is how many it has
 * left. A line it errs on leaves two once its end of line is shifted, and so
 * does a directive it refused, each later line of which it errs on unheard.
 * A blank line, a column-0 comment or a line Beancount skips shifts one, its
 * end of line, and a directive read clean shifts three at least. So an
 * indented comment one blank line below another, or below a refused
 * directive, is not reported; two blank lines and it is. Lines inside a
 * string are its content and shift nothing.
 */
function outerLines(
  lines: readonly string[],
  strayRanges: ReadonlyArray<readonly [number, number]>,
  on: {
    indent: (line: number, refusedStatementIndent?: number) => void;
    /** An indented line stock's parser, quiet, reports no INDENT on. */
    quietIndent: (line: number, refusedStatementIndent?: number) => void;
    /** A line a string stock's parser drops starts, which runs on past it (w31-routine/299), if its parser is not quiet. */
    string: (line: number) => void;
    unskipped: (
      line: number,
      heard: boolean,
      declaration: DeclarationRead | undefined,
      blanked: boolean,
    ) => void;
    refused: (line: number) => boolean;
    dropped: (start: number, end: number) => void;
    text: (
      line: number,
      quiet: number,
      belowDirective: boolean,
      blanked: boolean,
      declaration: DeclarationRead | undefined,
    ) => void;
  },
) {
  let quiet = 0;
  let next = 0;
  let inString = false;
  let stray = 0;
  /** The line straight below the last dated directive read, its indented lines with it. */
  let directiveEnd = -1;
  /** Whether the engine is handed `line` blank for a stray quote (w31-routine/266). */
  const blanked = (line: number) => {
    while (stray < strayRanges.length && strayRanges[stray]![1] <= line) {
      stray += 1;
    }
    return stray < strayRanges.length && strayRanges[stray]![0] <= line;
  };
  /**
   * Reads the declaration stock's parser recovers to on line `next` past its
   * error there: a dated directive with its indented lines and the strings it
   * runs on in, after which it is quiet only where the engine refused one of
   * them; a statement, after which it is not.
   */
  const readDeclaration = (read: DeclarationRead) => {
    const start = next;
    let refused = on.refused(next);
    if (read.dated) {
      let open = endsInsideString(read.line, false);
      while (
        next + 1 < lines.length &&
        (open || INDENTED.test(lines[next + 1]!))
      ) {
        next += 1;
        refused ||= on.refused(next);
        open = endsInsideString(lines[next]!, open);
      }
      directiveEnd = next + 1;
      // One stock refuses in turn with no declaration after it, which the
      // engine may read past (`custom "ev" 2026-08-31 * "b"`, w31-routine/287).
      if (!refused && refusesDirective(read)) {
        on.dropped(start, next + 1);
        refused = true;
      }
    }
    if (!refused) quiet = 0;
  };
  return {
    get quiet() {
      return quiet;
    },
    /** Reads the lines from where it stopped up to `end`, exclusive. */
    readTo(end: number) {
      for (; next < end && next < lines.length; next += 1) {
        const line = lines[next]!;
        if (inString) {
          inString = endsInsideString(line, true);
          continue;
        }
        const unskipped = UNSKIPPED_LINE.test(line);
        if (
          BLANK.test(line) ||
          line.startsWith(";") ||
          (isSkippedLine(line) && !unskipped)
        ) {
          // Blank as read: a string stock's parser drops starts the line and
          // runs on past it (`"Returned the monitor`, w31-routine/299), and its
          // lines are one token.
          if (BLANK.test(line) && blanked(next)) {
            const range = strayRanges[stray]!;
            if (range[0] === next) {
              if (quiet === 0) on.string(next);
              quiet = 2;
              next = range[1] - 1;
              continue;
            }
          }
          quiet = Math.max(0, quiet - 1);
          continue;
        }
        if (unskipped) {
          const heard = quiet === 0;
          quiet = 2;
          // A stray quote on it, or a string it opens that runs on into the
          // lines below (w31-routine/269): stock reads no entry there.
          if (blanked(next)) {
            on.unskipped(next, heard, undefined, true);
            next = strayRanges[stray]![1] - 1;
            continue;
          }
          // A dated directive or a statement after a tag (w31-routine/269, w31-routine/285),
          // read with its indented lines and the strings it runs on in;
          // anything else on the line the engine reads as a comment.
          const read = declarationRead(line, refusedLineStop(line));
          on.unskipped(next, heard, read, false);
          if (read !== undefined) readDeclaration(read);
          continue;
        }
        // An indented line, or text at column 0 that starts no directive.
        // The engine refuses an indented one itself, unless it skips it or
        // is handed it blank (stray quote or refused statement, w31-routine/604),
        // or is handed the declaration it starts with from column 0
        // (`  pushtag #p`, `withDeclarationsRecovered`), which stock reads with
        // its indented lines past its INDENT (w6/m14).
        if (INDENTED.test(line)) {
          const read = blanked(next)
            ? undefined
            : declarationRead(line, strayIndentStop(line));
          if (read !== undefined) {
            if (quiet > 0) on.quietIndent(next);
            else on.indent(next);
            quiet = 2;
            readDeclaration(read);
            continue;
          }
          const indent = /^[ \t]+/u.exec(line)![0].length;
          const trimmed = line.slice(indent);
          const refusedStatement =
            !blanked(next) &&
            STATEMENT_KEYWORD_RE.test(trimmed) &&
            stockRefusesStatement(trimmed);
          if (quiet > 0) {
            on.quietIndent(next, refusedStatement ? indent : undefined);
          } else if (
            INDENTED_SKIPPED.test(line) ||
            blanked(next) ||
            refusedStatement
          ) {
            on.indent(next, refusedStatement ? indent : undefined);
          }
        } else {
          // A declaration after the token stock refuses (`// 2026-08-30 *
          // …`, `old include "x"`, w31-routine/285), which the engine is handed.
          const read = blanked(next)
            ? undefined
            : declarationRead(line, refusedLineStop(line));
          on.text(next, quiet, next === directiveEnd, blanked(next), read);
          if (read !== undefined) {
            quiet = 2;
            readDeclaration(read);
            continue;
          }
        }
        quiet = 2;
        // A stray quote on it, or a string it opens that runs on into the
        // lines below (w31-routine/299): stock's parser reads that string's lines as
        // one token it drops, and no line ends in between.
        if (blanked(next)) {
          next = strayRanges[stray]![1] - 1;
          continue;
        }
        inString = endsInsideString(line, false);
      }
    },
    /** A directive read up to `end`, exclusive; `refused` when stock's parser erred in it, `dated` for a dated one. */
    read(end: number, refused: boolean, dated: boolean) {
      quiet = refused ? 2 : 0;
      next = end;
      inString = false;
      if (dated) directiveEnd = end;
    },
  };
}

/**
 * A parse error of the engine's that stock raises after its parser has read
 * the directive (`Too many strings on transaction description`), so its
 * parser stays in step.
 */
const ENGINE_ERROR_STOCK_PARSES = /^parse error: too many strings\b/u;

/**
 * Whether `error` is a syntax error of the engine's (`P0012`) where stock's
 * parser errs too, which drops the directive: not one stock raises only once
 * its parser has read the directive ({@link ENGINE_ERROR_STOCK_PARSES}), so
 * none of a directive it drops for the line below it (w31-routine/344).
 */
export const isEngineSyntaxError = (error: BeancountError): boolean =>
  error.code === "P0012" &&
  !ENGINE_ERROR_STOCK_PARSES.test(error.message) &&
  !KEPT_DUPLICATE_KEY.test(error.message);

/**
 * Each loaded file's lines, 0-based and in order, where the engine raised a
 * parse error of its own: stock's parser errs on those directives too, and
 * stays quiet after them (see {@link outerLines}).
 */
function engineParseErrorLines(
  errors: readonly BeancountError[],
): Map<string, number[]> {
  const byFile = new Map<string, number[]>();
  for (const error of errors) {
    const { file, line } = error;
    if (!isEngineSyntaxError(error) || !file || !line) continue;
    const lines = byFile.get(file);
    if (lines) lines.push(line - 1);
    else byFile.set(file, [line - 1]);
  }
  for (const lines of byFile.values()) lines.sort((a, b) => a - b);
  return byFile;
}

/** The earlier of two places in a block. */
const earlier = <T extends Place, U extends Place>(
  a: T | undefined,
  b: U | undefined,
): T | U | undefined =>
  a === undefined ||
  (b !== undefined &&
    (b.index < a.index || (b.index === a.index && b.column < a.column)))
    ? b
    : a;

/**
 * The last scan of each source, by the lines the engine refused in it: a
 * parse scans the source once as its load reads it (`directivesStockDrops`)
 * and once for its errors, with the same refusals.
 */
const scans = new WeakMap<
  FileMap,
  { entryPoint: string; refusals: string; errors: readonly BeancountError[] }
>();

/**
 * Stock's errors that the engine does not raise, in each file `entryPoint`
 * loads (see the module comment). `engineErrors`, the engine's own located
 * errors, tell which directives stock's parser refused too, after which it
 * stays quiet for a while. The list is shared between scans of one source
 * with the same refusals, so it is never changed in place.
 */
export function stockSyntaxErrors(
  files: FileMap,
  entryPoint: string,
  engineErrors: readonly BeancountError[] = [],
  engineChecked = false,
): readonly BeancountError[] {
  const refused = engineParseErrorLines(engineErrors);
  const refusals = `${engineChecked ? "1" : "0"}:${JSON.stringify([...refused])}`;
  const known = scans.get(files);
  if (known?.entryPoint === entryPoint && known.refusals === refusals) {
    return known.errors;
  }
  // The lines the engine refused, once it has read the ledger: a silent error
  // on any other line is one nobody reports (w31-routine/593).
  const checked = engineChecked ? refused : undefined;
  // A line this scan has a rule for, which the engine read until 0.25 and now
  // refuses itself (w6/m14): the rule's words are stock's, so the scan reads
  // it as it did when the engine read it, and the engine's error gives way.
  // A line whose reading as refused says all the rule says keeps that
  // reading, with its hints (`2026-12-06 invalid`), and more where it says
  // more (`url: https://x.y`, whose rule names the second key and whose
  // lexer's `x.y` only the refused reading reports); its words stand in for
  // the engine's error there too.
  const ruled =
    refused.size === 0
      ? NO_SAID
      : saidOn(scan(files, entryPoint, new Map(), checked));
  const asRefused =
    ruled.size === 0 ? undefined : scan(files, entryPoint, refused, checked);
  const saidRefused = asRefused === undefined ? NO_SAID : saidOn(asRefused);
  const ruledLines = new Set(
    [...refused].flatMap(([file, lines]) =>
      lines
        .map((line) => `${file}\u0000${line + 1}`)
        .filter((key) => ruled.has(key)),
    ),
  );
  const native = new Set(
    [...ruledLines].filter((key) => {
      const asRead = saidRefused.get(key) ?? NO_LINES;
      return [...ruled.get(key)!].some((said) => !asRead.has(said));
    }),
  );
  const errors =
    native.size === 0
      ? (asRefused ?? scan(files, entryPoint, refused, checked))
      : scan(
          files,
          entryPoint,
          engineParseErrorLines(
            engineErrors.filter(
              (error) => !native.has(`${error.file}\u0000${error.line}`),
            ),
          ),
          checked,
        );
  // A restating error stands in for the engine's on its own line; one stock
  // places a line below the one it reads (an operator ending a posting,
  // w31-routine/292) answers the engine's error on that line too.
  const answered = new Set<string>();
  for (const error of errors) {
    for (const key of errorLineKeys(error)) {
      if (!ruledLines.has(key)) continue;
      restating.add(error);
      if (key !== `${error.file}\u0000${error.line}`) answered.add(key);
    }
  }
  if (answered.size > 0) {
    restatedLinesOf.set(
      errors,
      new Set([...(restatedLinesOf.get(errors) ?? NO_LINES), ...answered]),
    );
  }
  scans.set(files, { entryPoint, refusals, errors });
  return errors;
}

/**
 * The line each error this scan reports a line below the one it reads was
 * read from, as its file and 1-based number joined by a NUL (w6/m14).
 */
const readFrom = new WeakMap<BeancountError, string>();

/** `error`'s line, and the line it was read from, each as its file and 1-based number joined by a NUL. */
const errorLineKeys = (error: BeancountError): string[] => {
  const from = readFrom.get(error);
  const at = `${error.file}\u0000${error.line}`;
  return from === undefined ? [at] : [at, from];
};

const NO_SAID: ReadonlyMap<string, ReadonlySet<string>> = new Map();

/**
 * What `errors` say on each line ({@link errorLineKeys}): each error's column
 * and message.
 */
const saidOn = (
  errors: readonly BeancountError[],
): ReadonlyMap<string, ReadonlySet<string>> => {
  const said = new Map<string, Set<string>>();
  for (const error of errors) {
    for (const key of errorLineKeys(error)) {
      const on = said.get(key) ?? new Set<string>();
      on.add(`${error.column}\u0000${error.message}`);
      said.set(key, on);
    }
  }
  return said;
};

/** {@link stockSyntaxErrors}, scanned. */
function scan(
  files: FileMap,
  entryPoint: string,
  engineRefusals: ReadonlyMap<string, number[]>,
  checked: ReadonlyMap<string, readonly number[]> | undefined,
): BeancountError[] {
  const index = indexBlocks(files);
  const errors: BeancountError[] = [];
  const restatedLines = new Set<string>();
  const dropped = new Map<string, Array<readonly [number, number]>>();
  const commodities: {
    file: string;
    line: number;
    date: string;
    currency: string;
    seq: number;
  }[] = [];
  for (const file of loadedFiles(files, entryPoint)) {
    const source = files[file]!;
    // None of a file that is no UTF-8 text is read (`undecodable-sources.ts`).
    if (source === UNDECODABLE_SOURCE) continue;
    const sourceLines = source.split("\n");
    // Each stray quote masked, so the scans read the strings stock reads
    // (w31-routine/266); no line or column moves.
    const masked = withStrayQuotesMasked(source);
    const readLines = masked === source ? sourceLines : masked.split("\n");
    const toleranceLines =
      masked.includes("~") && masked.includes("balance")
        ? midCurrencyTolerancesInLines(readLines)
        : undefined;
    const strayRanges = strayQuoteLineRanges(source);
    const runaways = strayRanges.length === 0 ? [] : runawayStrings(source);
    const recovered = recoveredRangeStarts(readLines, strayRanges);
    // Whether any indented line may hold a declaration (w31-routine/285, w31-routine/289).
    const mayIndentDeclaration = MAY_INDENT_DECLARATION.test(masked);
    const invalid = invalidTokens(
      source,
      masked,
      strayRanges,
      runaways,
      recovered,
      [...index.blocks(file)]
        .filter(({ isDated }) => isDated)
        .map(({ startLine, endLine }) => [startLine, endLine] as const),
    );
    const fileErrors = invalid.map(({ line, column, message, hint }) =>
      error(message, "P0012", "parse", file, line + 1, column + 1, hint),
    );
    // A number expression nested past the engine's stack, whose directive or
    // line it is handed blank (w31-routine/293, `deep-expressions.ts`).
    for (const { line, column } of deepExpressions(masked)) {
      fileErrors.push(
        error(
          DEEP_EXPRESSION_MESSAGE,
          "P0012",
          "parse",
          file,
          line + 1,
          column + 1,
          DEEP_EXPRESSION_HINT,
        ),
      );
    }
    const invalidColumn = new Map<number, number>();
    for (const { line, column } of invalid) {
      if (!invalidColumn.has(line)) invalidColumn.set(line, column);
    }
    // An option with text after its value (w31-routine/184); an invalid token in that
    // text that the scan above found is reported once.
    const lexedAt = new Set(
      invalid.map(({ line, column }) => `${line}:${column}`),
    );
    const failedOptions = new Set<number>();
    for (const option of optionsWithTrailers(masked, sourceLines)) {
      failedOptions.add(option.line);
      for (const { column, message } of option.errors) {
        if (lexedAt.has(`${option.line}:${column}`)) continue;
        fileErrors.push(
          error(message, "P0012", "parse", file, option.line + 1, column + 1),
        );
      }
    }
    const drops: Array<readonly [number, number]> = [];
    /** Each of `errors` on 0-based `line`, but one the scans above report. */
    const report = (line: number, errors: readonly LineError[]) => {
      for (const { column, message } of errors) {
        if (lexedAt.has(`${line}:${column}`)) continue;
        fileErrors.push(
          error(message, "P0012", "parse", file, line + 1, column + 1),
        );
      }
    };
    const refusedLines = engineRefusals.get(file) ?? [];
    const refusedSet = new Set(refusedLines);
    let refusedAt = 0;
    /** Whether the engine raised a parse error on a line from `start` up to `end`, exclusive; asked in order. */
    const engineRefused = (start: number, end: number) => {
      while (refusedLines[refusedAt]! < start) refusedAt += 1;
      return refusedLines[refusedAt]! < end;
    };
    /** The lines the engine did refuse in this file, once it has read it. */
    const checkedLines = checked && new Set(checked.get(file));
    /** Whether the engine raised a parse error on 0-based `line` (w31-routine/243). */
    const engineRefusedLine = (line: number) => refusedSet.has(line);
    /** The lines of text a string stock's parser drops opens on, whose words the text scan reads (w31-routine/299). */
    const runawayText = new Set(
      runaways.filter(({ text }) => text).map(({ line }) => line),
    );
    const reportIndentedStatement = (line: number, indent: number) => {
      if (engineRefusedLine(line)) return;
      const trimmed = readLines[line]!.slice(indent);
      const endsFile = line === sourceLines.length - 1;
      // After the line's INDENT error, stock's parser stays quiet until it has
      // shifted three tokens (bison's yyerrstatus), so only a syntax error
      // past three shifted tokens (`pushmeta k: "a" "b"`, `popmeta k: "b"`,
      // `plugin "a" "b" "c"`) is heard (w31-routine/604).
      const statement = statementSyntaxError(trimmed, endsFile);
      if (
        statement !== undefined &&
        statement.shifted >= 3 &&
        !lexedAt.has(
          `${line + (statement.nextLine ? 1 : 0)}:${statement.nextLine ? 0 : indent + statement.column}`,
        )
      ) {
        fileErrors.push(
          error(
            statement.message,
            "P0012",
            "parse",
            file,
            line + (statement.nextLine ? 2 : 1),
            (statement.nextLine ? 0 : indent + statement.column) + 1,
          ),
        );
      }
      // Stock's lexer is never quiet: report each invalid token on the line
      // unless already covered by `optionsWithTrailers` or `invalidTokens`.
      if (
        !failedOptions.has(line) &&
        stockTokens(trimmed, false).stop?.end === false
      ) {
        const written = sourceLines[line]!;
        const hint = statementHint(trimmed) ?? null;
        for (const { column, message } of strayTokenErrors(
          written,
          indent,
          endsFile,
          undefined,
          true,
        )) {
          if (lexedAt.has(`${line}:${column}`)) continue;
          fileErrors.push(
            error(message, "P0012", "parse", file, line + 1, column + 1, hint),
          );
        }
      }
    };
    // A stray indented line (w31-routine/240), a column-0 line stock's lexer does not
    // skip (w31-routine/244), and how long stock's parser stays quiet after an error.
    const outer = outerLines(readLines, strayRanges, {
      indent: (line, refusedStatementIndent) => {
        if (!engineRefusedLine(line)) {
          fileErrors.push(
            error(UNEXPECTED_INDENT, "P0012", "parse", file, line + 1),
          );
        }
        if (refusedStatementIndent !== undefined) {
          reportIndentedStatement(line, refusedStatementIndent);
        }
      },
      // The engine's error there stands in for stock's INDENT, which its
      // quiet parser does not report: its lexer's errors on the line, which
      // the scan above reports, are all stock says (w31-routine/321).
      quietIndent: (line, refusedStatementIndent) => {
        if (engineRefusedLine(line) && invalidColumn.has(line)) {
          restatedLines.add(`${file}\u0000${line + 1}`);
        }
        if (refusedStatementIndent !== undefined) {
          reportIndentedStatement(line, refusedStatementIndent);
        }
      },
      string: (line) => {
        // Indented, the INDENT before the quote is what stock's parser
        // refuses; at column 0, the string, which stock reports on the line
        // it closes on (w31-routine/299).
        if (INDENTED.test(sourceLines[line]!)) {
          fileErrors.push(
            error(UNEXPECTED_INDENT, "P0012", "parse", file, line + 1),
          );
          return;
        }
        const string = runaways.find((runaway) => runaway.line === line);
        if (string === undefined) return;
        fileErrors.push(
          error(
            strayMessage("STRING", null, RUNAWAY_TEXT_LINE),
            "P0012",
            "parse",
            file,
            string.closingLine + 1,
            string.closingColumn + 1,
          ),
        );
      },
      unskipped: (line, heard, declaration, blanked) => {
        const written = sourceLines[line]!;
        // A declaration after a tag the engine refused (w31-routine/269, w31-routine/285):
        // stock's parser, quiet after the tag, drops it without a word, so
        // what stock says of the line is its lexer's, and the engine's error
        // gives way.
        const refused = declaration !== undefined && engineRefusedLine(line);
        if (refused) restatedLines.add(`${file}\u0000${line + 1}`);
        const read =
          declaration === undefined || refused || refusesDirective(declaration)
            ? written
            : written.slice(0, declaration.at);
        const errors = unskippedLineErrors(
          read,
          read === written && line === sourceLines.length - 1,
          heard,
        );
        if (declaration !== undefined) {
          errors.push(...passedDeclarationErrors(declaration, true));
        }
        for (const { column, message } of errors) {
          // Read by the scans above too: a bool, a date or, on a line the
          // engine is handed blank, each token stock's lexer refuses.
          if (blanked && !message.startsWith("syntax error")) continue;
          if (lexedAt.has(`${line}:${column}`)) continue;
          fileErrors.push(
            error(message, "P0012", "parse", file, line + 1, column + 1),
          );
        }
      },
      refused: engineRefusedLine,
      dropped: (start, end) => drops.push([start, end]),
      text: (line, quiet, belowDirective, blanked, declaration) => {
        const heard = quiet === 0;
        const read = readLines[line]!;
        const endsFile = line === sourceLines.length - 1;
        const first = stockTokenAt(read, 0, endsFile);
        const startsDeclaration =
          first !== undefined && DECLARATION_STARTS.has(first.name);
        // A string that runs on (its error is on the line it closes on), and
        // a date or a statement's keyword, which start a declaration, so the
        // error stock's parser meets comes later: where its lexer refuses
        // the token after one (`optional`, `2026-08-30x`), its errors are all
        // stock says.
        if (
          first === undefined
            ? read[0] === '"'
            : startsDeclaration && !refusesTokenAfter(read, first.end, endsFile)
        ) {
          // A date with a token written against it that starts no entry
          // (`2026-08-30TRUE`): stock's parser errs there with the date
          // shifted, so it says nothing while it has two tokens left to
          // shift, and the engine's error on the line gives way (w31-routine/337).
          const after =
            first?.name === "DATE" && quiet >= 2
              ? stockTokenAt(read, first.end, endsFile)
              : undefined;
          if (after !== undefined && refusedAfterDate(after.name)) {
            restatedLines.add(`${file}\u0000${line + 1}`);
          }
          return;
        }
        restatedLines.add(`${file}\u0000${line + 1}`);
        const drops = belowDirective && refusesLineStart(read, endsFile);
        // The words before a declaration the engine is handed blank with the
        // string it runs on in (w31-routine/301), which the scans above leave to this.
        const textEnd = blanked ? recovered.get(line) : undefined;
        // A declaration after the first token (w31-routine/285), which the engine is
        // handed: what stock says of the line is said before it, unless the
        // engine refused it, which stock's parser, quiet then, drops without
        // a word of its own.
        const written =
          textEnd !== undefined
            ? sourceLines[line]!.slice(0, textEnd)
            : declaration === undefined ||
                engineRefusedLine(line) ||
                refusesDirective(declaration)
              ? sourceLines[line]!
              : sourceLines[line]!.slice(0, declaration.at);
        const errors = strayTokenErrors(
          written,
          0,
          endsFile && written === sourceLines[line],
          heard && !startsDeclaration
            ? (token) => strayMessage(token, null, TEXT_LINE)
            : undefined,
          true,
        );
        if (declaration !== undefined) {
          errors.push(...passedDeclarationErrors(declaration, true));
        }
        for (const { column, message } of errors) {
          const syntax = message.startsWith("syntax error");
          // Read by the scans above too: a dot, a bool, a date or, on a line
          // the engine is handed blank, each token stock's lexer refuses,
          // but on a line a string stock's parser drops runs on from, and
          // before a declaration read past them.
          if (
            blanked &&
            !syntax &&
            !runawayText.has(line) &&
            textEnd === undefined
          ) {
            continue;
          }
          if (lexedAt.has(`${line}:${column}`)) continue;
          fileErrors.push(
            error(
              message,
              "P0012",
              "parse",
              file,
              line + 1,
              column + 1,
              syntax
                ? null
                : drops && column === 0
                  ? DROPS_DIRECTIVE_ABOVE
                  : TEXT_LINE,
            ),
          );
        }
      },
    });
    // Stock reads options per file, as it meets them (`options_validate_boolean`
    // in beancount/parser/options.py): optional spacing, decoded string escapes,
    // indentation, and syntax-recovered options all apply (w31-routine/567).
    const allowPipeOptions = source.includes("option")
      ? scanDirectives(source).options.filter(
          ({ name }) => name === "allow_pipe_separator",
        )
      : [];
    let allowPipe = false;
    let allowPipeAt = 0;
    /** The first of `strayRanges` that does not end before the block read. */
    let strayAt = 0;
    /**
     * The dated directive stock's parser reads from an indented line of the
     * block read last (w31-routine/289), read as a block of its own next.
     */
    let pending: RecoveredBlock | undefined;
    function* blocksOf(): Generator<RecoveredBlock> {
      for (const block of index.blocks(file)) {
        yield block;
        while (pending !== undefined) {
          const next = pending;
          pending = undefined;
          yield next;
        }
      }
    }
    for (const block of blocksOf()) {
      let blockText =
        masked === source
          ? block.text
          : readLines.slice(block.startLine, block.endLine).join("\n");
      const lines = blockText.split("\n");
      let lexed: Place | undefined;
      for (let at = 0; invalidColumn.size > 0 && at < lines.length; at += 1) {
        const column = invalidColumn.get(block.startLine + at);
        if (column !== undefined) {
          lexed = { index: at, column };
          break;
        }
      }
      outer.readTo(block.startLine);
      if (!block.isDated) {
        // A statement stock's grammar refuses (w31-routine/243). Stock's parser
        // reports it once it has shifted as many tokens as its quiet window
        // has left: a bare `plugin` straight below a failed line is dropped
        // without a word.
        const statement = statementSyntaxError(
          lines[0]!,
          block.startLine === sourceLines.length - 1,
        );
        if (
          statement !== undefined &&
          statement.shifted >= outer.quiet &&
          !engineRefusedLine(block.startLine) &&
          !lexedAt.has(
            `${block.startLine + (statement.nextLine ? 1 : 0)}:${statement.column}`,
          )
        ) {
          fileErrors.push(
            error(
              statement.message,
              "P0012",
              "parse",
              file,
              block.startLine + (statement.nextLine ? 2 : 1),
              statement.column + 1,
            ),
          );
        }
        // A token stock's lexer cannot read on the line (`archived` after an
        // include's path, `plugin "…" extra`, `1,00`, w31-routine/286): each is its
        // error, whether the parser is quiet or not, and stock drops the
        // statement, which the engine is handed blank
        // (`withoutRefusedStatements`). An option's text after its value is
        // read above, and a line a stray quote is on by the scan for those.
        const lexerRefuses = stockTokens(lines[0]!, false).stop?.end === false;
        if (
          lexerRefuses &&
          !failedOptions.has(block.startLine) &&
          !engineRefusedLine(block.startLine) &&
          !strayRanges.some(
            ([start, end]) => start <= block.startLine && block.startLine < end,
          )
        ) {
          const written = sourceLines[block.startLine]!;
          const hint = statementHint(written) ?? null;
          const lexed = strayTokenErrors(
            written,
            0,
            block.startLine === sourceLines.length - 1,
            undefined,
            true,
          );
          for (const { column, message } of lexed) {
            if (lexedAt.has(`${block.startLine}:${column}`)) continue;
            fileErrors.push(
              error(
                message,
                "P0012",
                "parse",
                file,
                block.startLine + 1,
                column + 1,
                hint,
              ),
            );
          }
        }
        // A declaration after its fields (`option "title" "x" include "y"`,
        // w31-routine/285): stock's parser drops the statement there and reads the
        // declaration, which the engine is handed, a dated directive with
        // its indented lines.
        const trailer = declarationRead(
          lines[0]!,
          statementTrailerStop(lines[0]!),
        );
        if (trailer !== undefined) {
          const refuses = refusesDirective(trailer);
          report(block.startLine, passedDeclarationErrors(trailer, true));
          const end = trailer.dated ? block.endLine : block.headerEndLine + 1;
          // A directive stock refuses in turn is dropped (w31-routine/287).
          if (refuses) drops.push([block.startLine, end]);
          outer.read(
            end,
            engineRefused(block.startLine, end) || refuses,
            trailer.dated,
          );
        } else {
          // Its indented lines, below the header, are read as stray ones.
          // Stock's lexer refuses a token the scan above does not report
          // (`popmeta trip: X"a"`), and its parser stays quiet after it too.
          const headerLines = block.headerEndLine - block.startLine + 1;
          outer.read(
            block.headerEndLine + 1,
            (lexed !== undefined && lexed.index < headerLines) ||
              failedOptions.has(block.startLine) ||
              statement !== undefined ||
              lexerRefuses ||
              engineRefused(block.startLine, block.headerEndLine + 1),
            false,
          );
        }
        continue;
      }
      const endsFile = (at: number) =>
        block.startLine + at === sourceLines.length - 1;
      // A dated directive stock refuses for a declaration later on its first
      // line (`2026-08-30 2026-08-31 * "Coffee"`, `… balance Assets:Cash
      // 49.75 USD 2026-08-31 * …`, `2026-08-30 * "a" include "x"`, w31-routine/287):
      // stock's parser reports its error, drops it there and reads the
      // declaration, which the engine is handed (`withDeclarationsRecovered`).
      // A statement leaves the indented lines below it stray; a dated
      // directive is read in the dropped one's place, as the engine reads it,
      // with stock's parser quiet as it starts. One read from an indented
      // line (w31-routine/289) is read the same way: the directive it is indented in
      // reported the line's error and each token stock's lexer refuses
      // before it.
      const trailer =
        block.recovered ?? declarationRead(lines[0]!, datedLineStop(lines[0]!));
      if (block.recovered !== undefined) {
        report(block.startLine, passedDeclarationErrors(block.recovered));
      } else if (trailer !== undefined) {
        const refused = recoveredLineError(lines[0]!, endsFile(0));
        // Its error, each token stock's lexer refuses before the declaration
        // read, and the errors of those read in turn before it.
        report(block.startLine, [
          ...(refused !== undefined && refused.shifted >= outer.quiet
            ? [refused]
            : []),
          ...strayTokenErrors(
            sourceLines[block.startLine]!.slice(0, trailer.at),
            0,
            false,
            undefined,
            true,
          ),
          ...passedDeclarationErrors(trailer),
        ]);
        if (!trailer.dated) {
          const end = block.headerEndLine + 1;
          outer.read(end, engineRefused(block.startLine, end), false);
          continue;
        }
      }
      if (trailer !== undefined) {
        lines[0] = trailer.line;
        blockText = lines.join("\n");
        // A token stock's lexer refuses before the declaration is the dropped
        // directive's, reported above.
        lexed = undefined;
        for (const { line, column } of invalid) {
          const index = line - block.startLine;
          if (
            index < 0 ||
            index >= lines.length ||
            (index === 0 && column < trailer.at)
          ) {
            continue;
          }
          lexed = earlier(lexed, { index, column });
        }
        outer.read(block.startLine, true, false);
      }
      const header = lines[0]!;
      const line = block.startLine + 1;
      const firstBodyLine = block.headerEndLine - block.startLine + 1;
      // A transaction's flag as stock's lexer reads it, written against the
      // token after it or not (`**`, `*txn`, w31-routine/274).
      const flag = tokenAfterDate(header, endsFile(0));
      const transaction =
        flag?.name !== undefined && FLAG_TOKENS.has(flag.name);

      const read = !transaction
        ? null
        : readHeader(lines.slice(0, firstBodyLine).join("\n"), flag!.end);
      // An indented line that starts a declaration (`  include "x"`, `  2026-08-30 *
      // …`, w31-routine/285), or has one run onto its fields (`  Assets:Cash -5.00 USD
      // 2026-08-30 * …`, w31-routine/289): stock's parser errs there, drops the
      // directive, and reads the declaration, which the engine is handed with
      // every line after it; the directive is what comes before.
      const recovered = mayIndentDeclaration
        ? indentedDeclarationAt(lines, firstBodyLine, transaction)
        : undefined;
      /**
       * Whether the engine raises nothing at `place`: it is handed the lines
       * of a directive an indented declaration drops blank, and the line the
       * declaration is on rewritten (w31-routine/289), so an error the scan leaves to
       * the engine there is stock's to report here.
       */
      const engineBlind = (place: Place) =>
        recovered !== undefined && place.index <= recovered.index;
      // A dated directive it reads there is read as a block of its own next,
      // from its line to this block's end, its header written first.
      if (recovered?.read.dated === true) {
        const start = block.startLine + recovered.index;
        let headerEnd = start;
        let open = endsInsideString(recovered.read.line, false);
        while (open && headerEnd + 1 < block.endLine) {
          headerEnd += 1;
          open = endsInsideString(readLines[headerEnd]!, open);
        }
        pending = {
          startLine: start,
          endLine: block.endLine,
          text: sourceLines.slice(start, block.endLine).join("\n"),
          isDated: true,
          headerEndLine: open ? start : headerEnd,
          recovered: recovered.read,
        };
      }
      const found = firstSyntaxError(
        blockText,
        lines,
        firstBodyLine,
        transaction,
        endsFile,
      );
      // One the engine raises itself on the line a declaration is recovered
      // from gives way to stock's error there (`{1 USD 2026-08-30 * …`, which
      // the scan reads as a cost that never closes).
      const syntax =
        found?.silent === true && found.index === recovered?.index
          ? undefined
          : found;
      // Syntax errors that end what stock reads of the directive. The engine
      // raises most itself; a `|` after the header's tags, and a token after
      // the flag it reads past (w31-routine/274), are reported below.
      const tagsLine =
        transaction && read?.unread === undefined
          ? unreadTagsLine(lines, firstBodyLine)
          : undefined;
      const unread =
        read?.unread ??
        (tagsLine === undefined || engineBlind(tagsLine)
          ? undefined
          : tagsLine);
      // A directive stock's parser drops at a column-0 line straight below
      // it whose first token its lexer refuses (w31-routine/270), which the engine
      // is handed blank. One a stray quote blanks is read with the stray
      // quotes (w31-routine/266).
      while (
        strayAt < strayRanges.length &&
        strayRanges[strayAt]![1] <= block.startLine
      ) {
        strayAt += 1;
      }
      const ownEnd = recovered === undefined ? lines.length : recovered.index;
      const droppedBelow =
        recovered === undefined &&
        (strayRanges[strayAt]?.[0] ?? Infinity) > block.startLine &&
        refusesLineStart(
          readLines[block.endLine] ?? "",
          block.endLine === sourceLines.length - 1,
        );
      // The engine's errors in such a directive are those it raises reading
      // it alone (`directivesAboveRefusedLineErrors`, w31-routine/344), as it loads
      // none of it. Where the scan has stock's words for an error, they stand
      // in for the engine's there, as before it read the directive at all;
      // where it has none (`4.50 USD 2.00`, an unclosed `{`), the engine's
      // stand, as for the directive with no line below it.
      /** Whether the engine's error on 0-based `line` stands for an error the scan has stock's words for too: not in a directive dropped for the line below. */
      const engineOwnsLine = (line: number) =>
        !droppedBelow && engineRefusedLine(line);
      /** In a directive dropped for the line below, the engine's error on its line at `index` gives way to the one reported there. */
      const reportedOn = (index: number) => {
        if (droppedBelow) {
          restatedLines.add(`${file}\u0000${block.startLine + index + 1}`);
        }
      };
      // A line the engine refused itself, which it is handed blank (w31-routine/255),
      // or any line of a directive dropped for the line below it, or for an
      // indented declaration in it, which the engine is handed blank too:
      // stock's lexer reports each token it cannot read there, and its parser
      // a body line no posting, key or tags line starts with.
      const dropped = droppedBelow || recovered !== undefined;
      const restated: Array<LineError & { index: number }> = [];
      let opening: StockSyntaxError | undefined;
      let inString = false;
      for (
        let at = 0;
        (refusedSet.size > 0 || dropped) && at < ownEnd;
        at += 1
      ) {
        const text = lines[at]!;
        const startsInString = inString;
        inString = endsInsideString(text, inString);
        const fileLine = block.startLine + at;
        if (
          startsInString &&
          refusedSet.has(fileLine) &&
          invalidColumn.get(fileLine) === firstTokenAfterString(text)
        ) {
          // A token the scan above reports first after the string's end
          // (`"a⏎b" 1,2`, w31-routine/321): stock's parser is quiet from there, and
          // the engine's error on the line gives way to the lexer's.
          restatedLines.add(`${file}\u0000${fileLine + 1}`);
        }
        if (startsInString || !(dropped || refusedSet.has(fileLine))) {
          continue;
        }
        const found = refusedLineErrors(
          text,
          fileLine === sourceLines.length - 1,
          transaction && at >= firstBodyLine,
        );
        for (const lexedError of found.lexed) {
          if (lexedAt.has(`${fileLine}:${lexedError.column}`)) {
            // Reported by the scan above (`P*x` where the flag goes): it
            // stands in for the engine's error on the line all the same.
            if (refusedSet.has(fileLine)) {
              restatedLines.add(`${file}\u0000${fileLine + 1}`);
            }
            continue;
          }
          restated.push({ index: at, ...lexedError });
        }
        if (found.opening !== undefined && opening === undefined) {
          opening = {
            index: at,
            ...found.opening,
            code: "P0012",
            flagless: false,
          };
        }
      }
      // Its error stands where no other does first. A token stock's lexer
      // refuses there is the scan's above, which ends the directive too.
      if (recovered?.message !== undefined) {
        opening ??= {
          index: recovered.index,
          column: recovered.column,
          message: recovered.message,
          code: "P0012",
          flagless: false,
        };
      }
      if (recovered !== undefined) {
        // Each token stock's lexer refuses on the line before the declaration,
        // which the engine is handed rewritten (w31-routine/289).
        const at = block.startLine + recovered.index;
        report(
          at,
          strayTokenErrors(
            sourceLines[at]!.slice(0, recovered.read.at),
            0,
            false,
            undefined,
            true,
          ),
        );
      }
      // A tags line above it with more on it, which the engine is handed
      // blank (w31-routine/289).
      if (tagsLine !== undefined && unread === undefined) {
        opening = earlier(
          opening,
          tagsLineError(lines[tagsLine.index]!, tagsLine.index),
        );
      }
      lexed = earlier(
        earlier(lexed, restated[0]),
        recovered?.message === undefined ? recovered : undefined,
      );
      /** Whether the engine's parse error on the block's line at `index` gives way to stock's lexer errors there. */
      const restatesLine = (index: number) =>
        restated.some((found) => found.index === index) ||
        restatedLines.has(`${file}\u0000${block.startLine + index + 1}`);
      // Where the lexer refuses the token, its parser is handed an error, not
      // the token, so it raises no syntax error of its own there (a date that
      // is no calendar day where the grammar wants an amount, w31-routine/259).
      const failed = earlier(earlier(earlier(lexed, syntax), unread), opening);
      // The date shifts one token; the string is the next.
      const quiet = syntax?.flagless === true && outer.quiet >= 2;
      // Where stock's parser drops it without a word, the engine's error on
      // the line gives way all the same (`2026-02-20 @ "x"` straight below a
      // refused directive, w31-routine/274).
      if (quiet && syntax.restates === true && failed === syntax) {
        restatedLines.add(`${file}\u0000${block.startLine + syntax.index + 1}`);
      }
      // Whether an error of the directive's is reported here: an invalid
      // token always is, and stock's quiet window keeps a flagless header's.
      let reported = lexed !== undefined || quiet;
      if (
        read?.unread !== undefined &&
        failed === read.unread &&
        read.unread.pipe
      ) {
        reported = true;
        fileErrors.push(
          error(
            "syntax error, unexpected PIPE, expecting end of file or EOL or TAG or LINK: a | stands only between the payee and the narration, before any tag or link",
            "P0012",
            "parse",
            file,
            block.startLine + read.unread.index + 1,
            read.unread.column + 1,
          ),
        );
        reportedOn(read.unread.index);
      } else if (
        read?.unread !== undefined &&
        failed === read.unread &&
        (!engineOwnsLine(block.startLine + read.unread.index) ||
          restatesLine(read.unread.index))
      ) {
        // Any other token there that the engine reads past: a second flag,
        // `txn`, a bare `#`, a capital or a date after the flag (`* *`, `*!`,
        // `* txn`, `* #`, `* X`, w31-routine/274). The engine refuses a number or an
        // account there itself, in its words, unless stock's lexer errors on
        // the line stand in for them (`*txnx`).
        const { index, column } = read.unread;
        const token = stockTokenAt(lines[index]!, column, endsFile(index));
        reported = true;
        fileErrors.push(
          error(
            token === undefined
              ? invalidTokenAt(lines[index]!, column).message
              : strayMessage(token.name, END_OF_LINE_OR_TAG_LINK, HEADER_HINT),
            "P0012",
            "parse",
            file,
            block.startLine + index + 1,
            column + 1,
          ),
        );
        reportedOn(index);
      }
      // The engine's error on the line gives way to stock's lexer errors
      // further on it, so one the engine raises itself before them is
      // stock's to report here (`-5, USD {1,2 USD}`, w31-routine/321).
      const restatedOn =
        syntax !== undefined &&
        syntax.nextLine !== true &&
        restatesLine(syntax.index);
      // A token the reading needed another in place of, which the engine
      // refused itself on the line it was read from (w31-routine/243).
      const engineOwns =
        syntax?.unlessEngineRefuses === true &&
        !restatedOn &&
        engineOwnsLine(
          block.startLine + syntax.index - (syntax.nextLine === true ? 1 : 0),
        );
      // A silent syntax error assumes the engine refused its line itself
      // (w31-routine/243, w31-routine/593) — or, for `BALANCE`'s `TILDE`,
      // that `midCurrencyToleranceErrors` reported `TOLERANCE` on that exact
      // column-0 line (w31-routine/594). When neither handled it, dropping
      // the directive without reporting would erase it with `valid: true`:
      // report stock's error here instead.
      const syntaxLine =
        syntax === undefined
          ? -1
          : block.startLine + syntax.index - (syntax.nextLine === true ? 1 : 0);
      const toleranceHandled =
        syntax?.silent === true &&
        block.recovered === undefined &&
        trailer === undefined &&
        syntax.index === 0 &&
        syntax.nextLine !== true &&
        toleranceLines?.has(block.startLine) === true;
      const engineMissedSilent =
        checkedLines !== undefined &&
        syntax?.silent === true &&
        !checkedLines.has(syntaxLine) &&
        !toleranceHandled;
      if (
        syntax !== undefined &&
        failed === syntax &&
        !quiet &&
        (syntax.silent !== true ||
          (!toleranceHandled &&
            (engineBlind(syntax) || restatedOn || engineMissedSilent))) &&
        !engineOwns
      ) {
        reported = true;
        if (syntax.invalidToken === true) {
          report(
            block.startLine + syntax.index,
            strayTokenErrors(
              lines[syntax.index]!,
              syntax.column,
              endsFile(syntax.index),
              undefined,
              true,
            ),
          );
        } else {
          const syntaxError = error(
            syntax.message,
            syntax.code,
            "parse",
            file,
            block.startLine + syntax.index + 1,
            syntax.column + 1,
          );
          if (syntax.restates === true) restating.add(syntaxError);
          fileErrors.push(syntaxError);
          if (syntax.nextLine === true) {
            readFrom.set(
              syntaxError,
              `${file}\u0000${block.startLine + syntax.index}`,
            );
          } else if (engineMissedSilent) {
            report(
              block.startLine + syntax.index,
              strayTokenErrors(
                lines[syntax.index]!,
                syntax.column,
                endsFile(syntax.index),
                undefined,
                true,
              ),
            );
          }
        }
        reportedOn(syntax.index);
        // And the line it is read from, where stock places it a line lower.
        if (syntax.nextLine === true) reportedOn(syntax.index - 1);
      }
      for (const found of restated) {
        const lexerError = error(
          found.message,
          "P0012",
          "parse",
          file,
          block.startLine + found.index + 1,
          found.column + 1,
          UNREADABLE_TOKEN_HINT,
        );
        restating.add(lexerError);
        fileErrors.push(lexerError);
      }
      if (opening !== undefined && failed === opening) {
        reported = true;
        const openingError = error(
          opening.message,
          opening.code,
          "parse",
          file,
          block.startLine + opening.index + 1,
          opening.column + 1,
        );
        restating.add(openingError);
        fileErrors.push(openingError);
      }
      // A directive with a cost the engine reads short is blanked from what
      // the engine reads (w31-routine/242), and its own errors with it: where the
      // first error here is one only the engine reports, stock's at the short
      // cost stands in for it.
      const short =
        reported || !mayReadCostShort(blockText)
          ? undefined
          : costReadShortLine(lines, firstBodyLine);
      const shortError =
        short === undefined ? undefined : postingStray(lines[short]!);
      if (shortError !== undefined) {
        fileErrors.push(
          error(
            shortError.message,
            shortError.code,
            "parse",
            file,
            block.startLine + short! + 1,
            shortError.column + 1,
          ),
        );
      }
      // After an indented declaration, stock's parser is quiet only where the
      // engine refused a line of it or after it.
      outer.read(
        block.endLine,
        recovered === undefined
          ? failed !== undefined ||
              short !== undefined ||
              engineRefused(block.startLine, block.endLine)
          : engineRefused(block.startLine + recovered.index, block.endLine),
        recovered === undefined || recovered.read.dated,
      );
      if (failed !== undefined || short !== undefined) {
        // Stock's parser drops the directive here (w31-routine/274): the engine is
        // handed it blank (`directivesStockDrops`), whoever reads the error.
        drops.push([block.startLine, block.startLine + ownEnd]);
        // And says nothing more of it but its lexer's errors, so the engine's
        // parse errors on its later lines give way.
        const after = block.startLine + (failed ?? { index: short! }).index;
        for (
          let at = after + 1;
          refusedSet.size > 0 && at < block.startLine + ownEnd;
          at += 1
        ) {
          if (refusedSet.has(at)) restatedLines.add(`${file}\u0000${at + 1}`);
        }
      }

      while (
        allowPipeAt < allowPipeOptions.length &&
        allowPipeOptions[allowPipeAt]!.endLine < line
      ) {
        allowPipe = ALLOW_PIPE_TRUE.has(
          allowPipeOptions[allowPipeAt]!.value.toLowerCase(),
        );
        allowPipeAt += 1;
      }
      // Stock reports each pipe as it reads it, so one before the directive's
      // syntax error is reported too.
      for (const pipe of allowPipe ? [] : (read?.pipes ?? [])) {
        if (failed !== undefined && earlier(failed, pipe) !== pipe) break;
        fileErrors.push(
          error(
            "Pipe symbol is deprecated.",
            "P0024",
            "parse",
            file,
            line,
            pipe.index === 0 ? pipe.column + 1 : 1,
          ),
        );
      }

      // Whether stock's parser read the whole directive: one it drops for
      // the line below it is gone before it checks the directive's keys,
      // tags and commodity (w31-routine/270).
      const whole = failed === undefined && !droppedBelow;
      const commodity = COMMODITY.exec(header);
      if (commodity !== null) {
        // A commodity stock dropped is none it counts.
        if (whole) {
          commodities.push({
            file,
            line,
            // As the engine dates it: as written, `2026/09/01` sorts after
            // `2026-09-03`, and the error would land on the earlier date.
            date: sourceDateOf(header)!,
            currency: commodity[1]!,
            seq: commodities.length,
          });
        }
        continue;
      }

      if (transaction) {
        // Stock checks a transaction's keys and tags lines once it has read
        // all of it.
        const keys = whole ? duplicateMetadataKeys(lines, firstBodyLine) : [];
        for (const { key, posting } of keys) {
          fileErrors.push(
            error(
              `${posting ? "Duplicate posting metadata field" : "Duplicate metadata field on entry"}: ${key}`,
              "DUPLICATE_METADATA",
              "parse",
              file,
              line,
            ),
          );
        }
        const late = whole ? lateTagsLinks(lines, firstBodyLine) : [];
        for (const tagsLinks of late) {
          fileErrors.push(
            error(
              `Tags or links not allowed after first Posting: ${tagsLinks}`,
              "TAGS_AFTER_POSTING",
              "parse",
              file,
              line,
            ),
          );
        }
        // Stock places a posting's cost and price errors on the posting, for
        // each posting it read before the directive's syntax error.
        for (const body of bodyLines(lines, firstBodyLine)) {
          if (failed !== undefined && body.index >= failed.index) break;
          if (body.key !== null) continue;
          const posting = fullBodyLine(lines, body.index, failed?.index).text;
          for (const { code, message } of postingSyntaxErrors(posting)) {
            fileErrors.push(
              error(
                message,
                code,
                "parse",
                file,
                block.startLine + body.index + 1,
              ),
            );
          }
        }
      }
    }
    outer.readTo(Number.POSITIVE_INFINITY);
    if (drops.length > 0) dropped.set(file, drops);
    errors.push(
      ...fileErrors.sort((a, b) => a.line! - b.line! || a.column! - b.column!),
    );
  }

  // Stock walks the sorted entries (date, then line, then the order it
  // loaded their files, breadth first) and flags each later directive for a
  // currency it has already seen, whichever file it is in (w31-routine/374). The load
  // order is read only for a currency declared twice.
  const declaredTwice =
    new Set(commodities.map((entry) => entry.currency)).size <
    commodities.length;
  const rankOf = new Map(
    declaredTwice
      ? stockLoadOrder(files, entryPoint).map((file, rank) => [file, rank])
      : [],
  );
  const rank = (file: string) => rankOf.get(file) ?? 0;
  commodities.sort(
    (a, b) =>
      (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
      a.line - b.line ||
      rank(a.file) - rank(b.file) ||
      a.seq - b.seq,
  );
  const seen = new Set<string>();
  for (const entry of commodities) {
    if (!seen.has(entry.currency)) {
      seen.add(entry.currency);
      continue;
    }
    errors.push(
      error(
        `Duplicate commodity directives for '${entry.currency}'`,
        "DUPLICATE_COMMODITY",
        "validate",
        entry.file,
        entry.line,
      ),
    );
  }
  if (restatedLines.size > 0) restatedLinesOf.set(errors, restatedLines);
  if (dropped.size > 0) droppedOf.set(errors, dropped);
  return errors;
}

/** Each file's 0-based `[start, end)` line ranges of the dated directives a scan found stock's parser drops. */
export type DroppedDirectives = ReadonlyMap<
  string,
  ReadonlyArray<readonly [number, number]>
>;
const droppedOf = new WeakMap<readonly BeancountError[], DroppedDirectives>();
const NO_DROPS: DroppedDirectives = new Map();

/**
 * Each dated directive in the files `entryPoint` loads that stock's parser
 * drops at an error this scan finds (w31-routine/274), by file, as 0-based
 * `[start, end)` line ranges: an invalid token in it, a syntax error the
 * engine reads past (a second flag or `txn` after a header's flag, a `|`
 * after its tags, `Expenses:Food:`, `5.00 USD,`, `{1 USD}}`, `ref: (1`, a
 * flagless header) or one the engine raises itself. Stock drops it whole, so
 * none of its postings count; `ledgerFromFiles` (`engine.ts`) hands the
 * engine each blank, as it hands it each directive it raised a parse error in
 * (w31-routine/255). `engineErrors` are the load's own located parse errors, as
 * {@link stockSyntaxErrors} takes them, so the scan for the snapshot's errors
 * reuses this one.
 */
export function directivesStockDrops(
  files: FileMap,
  entryPoint: string,
  engineErrors: readonly BeancountError[] = [],
  engineChecked = false,
): DroppedDirectives {
  return (
    droppedOf.get(
      stockSyntaxErrors(files, entryPoint, engineErrors, engineChecked),
    ) ?? NO_DROPS
  );
}
