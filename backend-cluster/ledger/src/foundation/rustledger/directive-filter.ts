import BigNumber from "bignumber.js";
import type { DirectiveJson, PostingJson } from "@rustledger/wasm";
import { bookedNumber } from "./decimal-context";
import { decimalValue } from "./decimal-value";
import { MAX_PATTERN_LENGTH, patternRefusal } from "./pattern-complexity";
import {
  PATTERN_FLAGS,
  PythonPatternError,
  translatePythonPattern,
  UnsupportedPatternError,
} from "./python-pattern";
import { getRustledgerWorkerPool } from "./rustledger-worker-pool";
import {
  fiscalYearBegin,
  fiscalYearEndOf,
  fiscalYearStart,
  hasFiscalQuarters,
  monthInFiscalQuarter,
  monthOfYear,
  unreadableFiscalYearEndRefusal,
  yearOffset,
  type FiscalYearEnd,
  type FiscalYearEndOption,
} from "./fiscal-year";
import { directiveStringList } from "./source-slice";
import { utcDate } from "./utc-date";
import { bookedCostPerUnit } from "./lot-inventory";
import {
  captureDirectiveSourceLocations,
  getDirectiveSourceLocation,
  getPostingSourceLine,
  isGeneratedDirective,
} from "./plugins/provenance";

/**
 * Fava `FavaLedger.get_filtered(account, filter, time)` reimplemented as a pure
 * walk over a parsed `DirectiveJson[]` — the three entry filters from
 * `fava/core/filters.py` (`AccountFilter`, `AdvancedFilter`, `TimeFilter`) plus
 * the date-range parsing from Fava 1.31's `fava/util/date_parser.py`
 * (`parse_date`).
 *
 * Fava composes the three filters in order (account, then advanced, then time);
 * we do the same. Each filter is a faithful port of its Python counterpart:
 *
 *  - AccountFilter  — keep entries touching an account whose name either contains
 *    the filter as a whole `:`-delimited component (beancount `has_component`) or
 *    matches it as a case-insensitive regex (`Match`).
 *  - AdvancedFilter — the tag/link/string/key DSL, parsed with the same grammar
 *    (`#tag`, `^link`, bare/`"quoted"` strings, `key:str`, `key<op>num`,
 *    `<op>num`, `any(...)`, `all(...)`, `-` negation, `,` OR, juxtaposition AND,
 *    and parentheses). Three deliberate deviations: bare `account:` also scans
 *    transaction postings (see `keyPredicate`), where Fava sees only
 *    directives that have an `account` attribute; the singular
 *    `tag:`/`link:` keys member-match entry tags/links (see
 *    `memberPredicate`), where Fava has no such entry attribute and
 *    the keys silently match nothing; and a posting's `cost:` searches its
 *    lot as `150.00 USD, 2026-01-08, lot-a` (see `costSearchText`), where
 *    Fava searches the `Cost(...)` repr with `datetime.date(2026, 1, 8)`.
 *  - TimeFilter (date range only) — keep entries whose date is inside the parsed
 *    `[begin, end)` range. See the note below on Fava's summarization gap.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * PARITY NOTE — TimeFilter summarization is intentionally NOT reproduced.
 * Fava's `TimeFilter.apply` calls beancount `summarize.clamp_opt`, which does
 * more than a date-range keep: it (1) transfers pre-period Income/Expenses
 * balances into a synthetic "retained earnings" transaction, (2) summarizes all
 * other pre-period activity into synthetic "opening balances" transactions,
 * (3) truncates after the end date, and (4) inserts currency-conversion entries.
 * Steps 1/2/4 synthesize brand-new directives computed from a running inventory
 * (with cost-basis handling) — they cannot be produced by a directive-in /
 * directive-out filter. This module reproduces the OBSERVABLE truncation (step 3
 * generalized to the inclusive-begin/exclusive-end range): it keeps exactly the
 * original entries whose date lies in `[begin, end)`. Consumers that need the
 * summarized opening/earnings/conversion balances (i.e. a balance sheet with a
 * `time` filter set) still need the Python engine. This is documented as the one
 * residual gap.
 * ────────────────────────────────────────────────────────────────────────────
 */

export interface FilterOptions {
  /** Fava `account` param — AccountFilter. */
  account?: string;
  /** Fava `time` param — TimeFilter (date range). */
  time?: string;
  /** Fava `filter` param — AdvancedFilter DSL. */
  filter?: string;
  /**
   * Fiscal-year end used by `time` parsing, as `MM-DD` (Fava default `12-31`),
   * or the unreadable declaration a fiscal period is refused for (w31-routine/326).
   * Mirrors `FavaOptions.fiscal_year_end`.
   */
  fiscalYearEnd?: FiscalYearEndOption;
  /**
   * "Today", as `YYYY-MM-DD`, used to resolve relative `time` variables
   * (`year`, `month`, `quarter`, …). Defaults to the real local date, matching
   * Fava's `local_today()`.
   */
  today?: string;
}

/**
 * Thrown when `time` cannot be parsed to a range — mirrors Fava's
 * `TimeFilterParseError`. An unparseable advanced-filter expression, and an
 * `account` pattern Python's `re` cannot compile, raise
 * {@link AdvancedFilterParseError}, mirroring Fava's `FilterParseError` and
 * `bea report`'s refusal. Both are mapped to a `BadUserInputError` (400) by
 * the consuming services.
 */
export class TimeFilterParseError extends Error {
  public constructor(
    value: string,
    // The prefix is what the dashboard maps to its own words; the rest names
    // the argument and a form it takes, which the bare value did not (w1/216),
    // and the relative forms Fava 1.31 reads (w31-routine/221). A fiscal period the
    // ledger's option cannot define says so instead (w31-routine/326).
    message = `Failed to parse date: ${value} — time takes a year, quarter, month or day such as 2016, 2016-Q1, 2016-01 or 2016-01-15, one relative to today such as month, month-1 or (month)-10, or a range such as 2016-01 - 2016-03`,
  ) {
    super(message);
    this.name = "TimeFilterParseError";
  }
}

/**
 * Compose the three Fava filters. Absent/empty options are skipped exactly as
 * `FilteredLedger.__init__` does (`if account`, `if filter and filter.strip()`,
 * `if time`).
 */
export function filterDirectives(
  directives: DirectiveJson[],
  opts: FilterOptions,
): DirectiveJson[] {
  let entries = directives;
  if (opts.account) {
    entries = applyAccountFilter(entries, opts.account);
  }
  if (opts.filter && opts.filter.trim()) {
    entries = applyAdvancedFilter(entries, opts.filter);
  }
  if (opts.time) {
    entries = applyTimeFilter(
      entries,
      opts.time,
      opts.fiscalYearEnd,
      opts.today,
    );
  }
  return entries;
}

/**
 * Request-path filter entrypoint. Regex matching runs in the bounded
 * rustledger worker pool so catastrophic backtracking cannot block the API
 * event loop; syntax is validated locally first so caller-facing parse errors
 * retain their concrete error classes.
 */
export async function filterDirectivesAsync(
  directives: DirectiveJson[],
  opts: FilterOptions,
): Promise<DirectiveJson[]> {
  // An empty walk still builds the predicates and parses the time expression,
  // but never runs a user regex against ledger-controlled subject text.
  filterDirectives([], opts);
  const matchedIndices = await getRustledgerWorkerPool().filter(
    directives,
    opts,
    filterUsesSourceLocations(opts.filter)
      ? captureDirectiveSourceLocations(directives, true)
      : undefined,
  );
  // Preserve the caller's original object identities. Entry IDs, plugin
  // provenance and source lookups use identity-keyed Maps/WeakMaps.
  return matchedIndices.map((index) => directives[index]);
}

// ── Account helpers (beans/account.py + beancount has_component) ──────────────

/**
 * Accounts involved in an entry, in Fava's `get_entry_accounts` order (for
 * transactions the posting accounts are reversed; ordering is irrelevant to the
 * membership tests here but preserved for faithfulness).
 */
export function getEntryAccounts(directive: DirectiveJson): string[] {
  switch (directive.type) {
    case "transaction":
      return directive.postings.map((posting) => posting.account).reverse();
    case "custom":
      // Fava keeps only values whose dtype is the account type. The wire type
      // tags these as `{ type: "account", value }`.
      return (directive.values ?? [])
        .filter((value) => value.type === "account")
        .map((value) => String(value.value));
    case "pad":
      return [directive.account, directive.source_account];
    case "open":
    case "close":
    case "balance":
    case "note":
    case "document":
      return [directive.account];
    default:
      // price, event, query, commodity carry no account.
      return [];
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Fava `Match`: compile the search string as a case-insensitive regex whose
 * `.search()` (substring, not anchored) decides the match.
 */
type FilterValueMatcher = (value: unknown) => boolean;

/**
 * What a search Python's `re` cannot compile does instead: given the search as
 * compared and Python's reason, a matcher, or a refusal.
 */
type UncompilableSearch = (
  search: string,
  error: PythonPatternError,
) => FilterValueMatcher;

/** Fava's fallback inside the `filter` expression: the search as plain text. */
const plainTextSearch: UncompilableSearch =
  (search) =>
  (value): boolean =>
    foldForSearch(stringifyFilterValue(value)) === search;

/**
 * The Turkish dotted capital İ (U+0130) and dotless ı (U+0131), and the "i" +
 * combining dot a lowercase pass leaves, as a plain "i". Python's
 * `re.IGNORECASE` reads i, I, ı and İ as one letter; the `i` flag keeps ı and
 * İ apart (their case mapping is language-specific), so "iş" and "izmir"
 * missed "İşBank ATM" and "İZMİR Kahve" (w21/569), and "yapi" and "akaryakit"
 * missed "Yapı Kredi" and "Akaryakıt" (w31-routine/279). Applied to the pattern and to
 * the text it searches; `python-pattern.ts` reads an escaped ı or İ, and a
 * range holding one, as all four.
 */
function foldDottedI(text: string): string {
  return text.replace(/[\u0130\u0131]/gu, "i").replace(/i\u0307/gu, "i");
}

/** Arabic letters a Persian keyboard types another way, and alef with hamza or madda. */
const ARABIC_LETTER_FOLDS: Readonly<Record<string, string>> = {
  "\u064a": "\u06cc", // yeh → Farsi yeh
  "\u0649": "\u06cc", // alef maksura → Farsi yeh
  "\u0643": "\u06a9", // kaf → keheh
  "\u0629": "\u0647", // teh marbuta → heh
  "\u0623": "\u0627", // alef with hamza above → alef
  "\u0625": "\u0627", // alef with hamza below → alef
  "\u0622": "\u0627", // alef with madda → alef
};
const ARABIC_FOLDED_LETTER = /[\u064a\u0649\u0643\u0629\u0623\u0625\u0622]/gu;
/** Harakat, the superscript alef and the tatweel: written or not, one word. */
const ARABIC_MARK = /[\u064b-\u065f\u0670\u0640]/gu;
const ARABIC_DIGIT = /[\u0660-\u0669\u06f0-\u06f9]/gu;

/**
 * Arabic-script text as one spelling. The iOS Persian keyboard types ی and ک
 * where Arabic keyboards and many bank exports write ي and ك, digits come in
 * Persian, Arabic-Indic or ASCII forms, and harakat and the zero-width
 * non-joiner are written or left out, so "کافی" missed "كافي شاپ" and "۱۰۴۲"
 * missed "Check 1042" (w21/785). Letters fold to the Persian ones, digits to
 * ASCII, marks are dropped (the hamza an NFD alef carries among them), and the
 * non-joiner reads as a space. Applied to the pattern and to the text it
 * searches; text without these characters is returned as it is.
 */
function foldArabicScript(text: string): string {
  if (!/[\u0600-\u06ff\u200c]/u.test(text)) return text;
  return text
    .replace(ARABIC_MARK, "")
    .replace(ARABIC_FOLDED_LETTER, (letter) => ARABIC_LETTER_FOLDS[letter]!)
    .replace(ARABIC_DIGIT, (digit) =>
      String(digit.charCodeAt(0) - (digit >= "\u06f0" ? 0x06f0 : 0x0660)),
    )
    .replace(/\u200c/gu, " ");
}

const FULL_WIDTH_ASCII = /[\uff01-\uff5e\u3000]/gu;
const HALF_WIDTH_KATAKANA = /[\uff61-\uff9f]+/gu;

/**
 * Full-width Latin and half-width katakana as their ordinary forms. Card and
 * bank exports write "ＡＭＡＺＯＮ．ＣＯ．ＪＰ" and "ｽﾀｰﾊﾞｯｸｽ" where a keyboard
 * types "amazon" and "スターバックス", so neither found the other (w21/912).
 * Full-width forms are U+FF01–FF5E, 0xFEE0 above ASCII, and U+3000 is a space;
 * a run of half-width katakana is composed (ｶ + ﾞ is ガ) by NFKC. Applied to the
 * pattern and to the text it searches.
 */
function foldWidth(text: string): string {
  return text
    .replace(FULL_WIDTH_ASCII, (char) =>
      char === "\u3000"
        ? " "
        : String.fromCharCode(char.charCodeAt(0) - 0xfee0),
    )
    .replace(HALF_WIDTH_KATAKANA, (run) => run.normalize("NFKC"));
}

/** A whole escape, or a full-width sign (`＿` aside: no pattern reads `_`). */
const ESCAPE_OR_FULL_WIDTH_SIGN =
  /\\.|[\uff01-\uff0f\uff1a-\uff20\uff3b-\uff3e\uff40\uff5b-\uff5e\u3000]/gsu;

/**
 * A search pattern with its full-width signs escaped, so that
 * {@link foldWidth} makes `（` the text `\(` and not a group: a full-width sign
 * is part of a name, as in "星巴克（国贸三期店）", never syntax
 * (w23-routine/590). One already escaped stays one escape.
 */
function escapeFullWidthSigns(pattern: string): string {
  return pattern.replace(ESCAPE_OR_FULL_WIDTH_SIGN, (found) =>
    found.startsWith("\\") ? found : `\\${found}`,
  );
}

const NOT_ASCII = /[^\p{ASCII}]/u;

/**
 * What an account filter and the account names it selects are compared as:
 * width, the dotted and dotless I, and Arabic script. Not composed, since the
 * engine keeps "Expenses:Café" composed and decomposed as two accounts
 * (w21/256), and the dashboard's and mobile's copies of the account filter
 * compare them so. Every fold reads only characters past ASCII, so ASCII
 * text, most account names among it, is returned as it is.
 */
function foldAccountName(text: string): string {
  if (!NOT_ASCII.test(text)) return text;
  return foldArabicScript(foldDottedI(foldWidth(text)));
}

/**
 * What a search and the text it searches are compared as: composed (NFC),
 * then {@link foldAccountName}'s folds. A bank export or a Mac writes "Café"
 * as "Cafe" + U+0301 and a phone as U+00E9, so `cafe` found only the first
 * and the search split identical-looking entries (w23-routine/429). Composed,
 * the two spellings are one text, as the CLI's `--search` reads them
 * (w3-routine/275) and mobile's Merchants search does.
 */
function foldForSearch(text: string): string {
  if (!NOT_ASCII.test(text)) return text;
  return foldAccountName(text.normalize("NFC"));
}

/**
 * An escape, a class, or a group of the same letter twice, in a translated
 * pattern: the first two are read whole so that no group is looked for inside
 * them. A letter is one character past ASCII, or a class (`İ` is `[iıİ]`).
 */
const TWIN_LETTERS =
  /\\.|\[(?:\\.|[^\\\]])*\]|\(\?:([^\p{ASCII}]|\[[^\\\]]*\])\|\1\)/gsu;

/**
 * `(?:é|é)` as `é`, which matches the same text one way instead of two.
 * The mobile app sends a letter that can be written composed or decomposed as
 * both, and {@link foldForSearch} makes the two one, so a Korean word of seven
 * syllables could match in 128 ways and was refused (w23-routine/572).
 */
function mergeTwinLetters(source: string): string {
  return source.replace(
    TWIN_LETTERS,
    (whole, letter: string | undefined) => letter ?? whole,
  );
}

/**
 * Fava's `Match` on the search as Python's `re` reads it (`python-pattern.ts`,
 * w31-routine/278): `\b`, `\w` and `\d` know every script, `\A` and `\Z` are the
 * text's ends. A pattern Python cannot compile goes to `uncompilable`, which
 * compares it as plain text unless told otherwise, as Fava does; one
 * JavaScript cannot match as Python does is refused by name. `fold` is how
 * the pattern and each value are compared; an account filter passes
 * {@link foldAccountName}.
 */
function makeMatcher(
  rawSearch: string,
  uncompilable: UncompilableSearch = plainTextSearch,
  patternLabel: "Filter pattern" | "Account filter" = "Filter pattern",
  fold: (text: string) => string = foldForSearch,
): FilterValueMatcher {
  if ([...rawSearch].length > MAX_PATTERN_LENGTH) {
    throw new AdvancedFilterParseError(
      `${patternLabel} exceeds ${MAX_PATTERN_LENGTH} characters`,
    );
  }
  // An account filter is neither composed nor escaped: backend-v2 and the
  // clients judge the same value with their own copies, so it is left as
  // written.
  const isSearch = fold === foldForSearch;
  const pattern = isSearch ? escapeFullWidthSigns(rawSearch) : rawSearch;
  let source: string;
  try {
    source = translatePythonPattern(fold(pattern));
  } catch (error) {
    if (error instanceof PythonPatternError) {
      return uncompilable(fold(rawSearch), error);
    }
    if (error instanceof UnsupportedPatternError) {
      throw new AdvancedFilterParseError(`${patternLabel} ${error.message}`);
    }
    throw error;
  }
  if (isSearch) source = mergeTwinLetters(source);
  let regex: RegExp;
  try {
    regex = new RegExp(source, PATTERN_FLAGS);
  } catch {
    // Python compiles it, so matching it as plain text would differ from Fava.
    throw new AdvancedFilterParseError(
      `${patternLabel} cannot be matched as Python's re reads it`,
    );
  }
  // Refused before any text is searched, on the API thread's validation pass
  // and again in the worker (see `pattern-complexity.ts`). The length limit
  // reads the pattern as written; the rest reads the pattern that runs.
  const refusal = patternRefusal(source, regex.flags, rawSearch);
  if (refusal !== undefined) {
    throw new AdvancedFilterParseError(`${patternLabel} is ${refusal}`);
  }
  return (value): boolean => regex.test(fold(stringifyFilterValue(value)));
}

/** Characters that make a filter value a pattern rather than an account name. */
const REGEX_SYNTAX = /[.*+?^${}()|[\]\\]/;

/**
 * The account filter. A plain account name (letters, digits, `-` and `:`, as
 * Beancount allows) matches that account, its children, or a whole run of
 * components anywhere ("Food" → `Expenses:Food`), case-insensitively; a colon
 * at either end stands for the boundary there (`Assets:Bank:` → its
 * sub-accounts). Fava's
 * unanchored search made `Assets:Cash` also return `Assets:CashApp`, and
 * `Assets:Cas` match at all, under a picker that names one account (w21/113;
 * the CLI's w5/292). A value with regex syntax keeps Fava's search, so a
 * pattern such as `^Expenses:(Food|Rent)` still works; one Python's `re`
 * cannot compile is refused (see {@link refuseAccountPattern}). One rule for
 * REST, GraphQL and MCP, which all filter here.
 */
function applyAccountFilter(
  directives: DirectiveJson[],
  value: string,
): DirectiveJson[] {
  if (!value) return directives;
  const matches = makeAccountNameMatcher(value);
  return directives.filter((directive) =>
    getEntryAccounts(directive).some((name) => matches(name)),
  );
}

/**
 * Whether an account name satisfies an account filter: the one rule behind the
 * main journal and the legacy journal endpoint (REST, GraphQL and MCP), so
 * `Assets:Cash` returns the same accounts from both (w21/328).
 */
export function makeAccountNameMatcher(
  value: string,
): (accountName: string) => boolean {
  const matches = REGEX_SYNTAX.test(value)
    ? makeMatcher(
        value,
        refuseAccountPattern(value),
        "Account filter",
        foldAccountName,
      )
    : makeComponentRunMatcher(value);
  return (accountName) => matches(accountName);
}

/**
 * An `account` value Python's `re` cannot compile is the caller's bad input,
 * in `bea report`'s words (`_invalid_pattern`) and backend-v2's for the
 * register, holdings and capital gains. Fava compares it as plain text, which
 * no account name is, so a shell-glob habit such as `*Food*` answered every
 * statement, trial balance and journal with nothing and no error (w31-routine/281).
 * The `filter` expression keeps Fava's plain-text reading.
 */
function refuseAccountPattern(value: string): UncompilableSearch {
  return (_search, error) => {
    throw new AdvancedFilterParseError(
      `Invalid account filter '${value}': ${error.message}. Pass a parent account such as Expenses:Food, or a regular expression such as 'Expenses:(Food|Rent)' or '.*Food.*'.`,
    );
  };
}

/**
 * A whole run of `:`-delimited components, case-insensitively, with the run
 * and the account folded as {@link foldAccountName} reads them: "Akaryakit"
 * and "izmir" select `Expenses:Akaryakıt` and `Assets:Banka:İzmir`, as the
 * filter's `account:` key does (w31-routine/279).
 *
 * A colon at either end of the run is the component boundary on that side, so
 * `Assets:Bank:` selects `Assets:Bank`'s sub-accounts and `:Checking` a
 * `Checking` that is not a root, as Fava's search and `bea report` read them.
 * Wrapped again, the run asked for an empty component next to it, which no
 * account has, and answered every read with nothing (w31-routine/481).
 */
/**
 * ß and the capital sharp S as "ss", as Python's `casefold` spells them —
 * the fold `bea`'s plain account filter compares with, so `strasse` names
 * `Assets:Straße` and `Assets:STRAẞE` there. JavaScript's `i` flag folds
 * neither spelling to the other, let alone to "ss". Plain runs only: a
 * regex value keeps Python `re`'s reading, under which `ß` matches `ẞ` but
 * never "ss".
 */
function foldSharpS(text: string): string {
  return text.replace(/[ßẞ]/gu, "ss");
}

function makeComponentRunMatcher(run: string): FilterValueMatcher {
  if ([...run].length > MAX_PATTERN_LENGTH) {
    throw new AdvancedFilterParseError(
      `Account filter exceeds ${MAX_PATTERN_LENGTH} characters`,
    );
  }
  const folded = foldSharpS(foldAccountName(run));
  const before = folded.startsWith(":") ? "" : "(^|:)";
  const after = folded.endsWith(":") ? "" : "(:|$)";
  const regex = new RegExp(`${before}${escapeRegExp(folded)}${after}`, "i");
  return (value): boolean =>
    regex.test(foldSharpS(foldAccountName(stringifyFilterValue(value))));
}

// ── Advanced filter (core/filters.py FilterSyntaxLexer + FilterSyntaxParser) ──

type TokenType =
  | "ANY"
  | "ALL"
  | "CMP_OP"
  | "EQ_OP"
  | "KEY"
  | "LINK"
  | "NUMBER"
  | "STRING"
  | "-"
  | ","
  | "("
  | ")";

interface FilterToken {
  type: TokenType;
  value: string;
  /** Offset of the token's first character in the filter text. */
  start: number;
}

/**
 * Raised internally on a lex/parse failure. Fava surfaces this as
 * `FilterParseError`/`FilterIllegalCharError`; `applyAdvancedFilter` lets it
 * propagate so the consuming service maps it to a `BadUserInputError` (a 400) —
 * matching Fava, which surfaces a bad filter as an error rather than silently
 * returning the whole ledger (which would read as "filter matched everything").
 */
export class AdvancedFilterParseError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "AdvancedFilterParseError";
  }
}

/**
 * Fava duck-types its predicates: the same closure is applied to a directive at
 * the top level and to a POSTING inside `any(...)`/`all(...)` (via `getattr`).
 * We model that with a tagged match target — either a directive or a posting
 * (carrying the parent transaction so tag/link/string predicates still resolve,
 * matching Python's `getattr(posting, "tags", None)` → None → false).
 */
type MatchTarget =
  | { kind: "directive"; directive: DirectiveJson }
  | { kind: "posting"; directive: DirectiveJson; posting: PostingJson };

type EntryPredicate = (target: MatchTarget) => boolean;

// Lexer rules, ordered exactly as Fava's `FilterSyntaxLexer.RULES`. Each regex is
// anchored with `y` (sticky) so we can match at an explicit offset like PLY.
const LEX_RULES: Array<{ type: TokenType; regex: RegExp }> = [
  { type: "LINK", regex: /\^[A-Za-z0-9\-_/.]+/y },
  { type: "TAG" as TokenType, regex: /#[A-Za-z0-9\-_/.]+/y },
  { type: "ALL", regex: /all\(/y },
  { type: "ANY", regex: /any\(/y },
  { type: "KEY", regex: /[a-z][a-zA-Z0-9\-_]+(?=\s*(:|=|>=|<=|<|>))/y },
  { type: "EQ_OP", regex: /:/y },
  { type: "CMP_OP", regex: /(=|>=|<=|<|>)/y },
  { type: "NUMBER", regex: /\d*\.?\d+/y },
  {
    type: "STRING",
    // Marks after the first character (w1/215): Hindi, Thai and Arabic
    // words, and decomposed Latin, carry combining marks, so `हिंदी` and an
    // NFD `école` were refused bare though the ledger takes them in names.
    regex: /[\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*|"[^"]*"|'[^']*'/uy,
  },
];

const IGNORE = new Set([" ", "\t"]);
const LITERALS = new Set(["-", ",", "(", ")"]);

// What ends the word a refusal quotes back: blanks, the grammar's own `,`,
// `(` and `)`, and the quotes.
const WORD_BOUNDARY = /[\s,()"']/u;
// A word the lexer reads as `key:value`, or as a `key>number` comparison
// (the KEY rule, with no blank before the operator inside one word).
const KEY_PREFIX = /^([a-z][a-zA-Z0-9\-_]+):/;
const COMPARISON_WORD = /^(?:[a-z][a-zA-Z0-9\-_]+)?[=<>]/;

/** The word that runs on from `start` to the next boundary. */
function wordFrom(data: string, start: number): string {
  let end = start;
  while (end < data.length && !WORD_BOUNDARY.test(data[end])) end += 1;
  return data.slice(start, end);
}

/**
 * Fava raises FilterIllegalCharError; we fail the whole parse (keep-all) and
 * name the fix (w1/215, w31-routine/162): quote the whole word that holds the
 * character, keeping a `key:` outside the quotes. Quoting only the character,
 * as the hint once did, splits the word into two terms.
 */
function illegalCharacterError(
  data: string,
  pos: number,
): AdvancedFilterParseError {
  const char = String.fromCodePoint(data.codePointAt(pos) ?? 0);
  const refusal = `Illegal character "${char}" in filter`;
  if (/\s/u.test(char)) {
    return new AdvancedFilterParseError(
      `${refusal} — separate terms with plain spaces`,
    );
  }
  let start = pos;
  while (start > 0 && !WORD_BOUNDARY.test(data[start - 1])) start -= 1;
  // A leading `-` negates the word; it is not part of the value.
  while (start < pos && data[start] === "-") start += 1;
  const word = wordFrom(data, start);
  if (COMPARISON_WORD.test(word)) {
    return new AdvancedFilterParseError(
      `${refusal} — a comparison takes a plain number, e.g. >100`,
    );
  }
  const key = KEY_PREFIX.exec(word);
  const example = key
    ? `${key[1]}:"${word.slice(key[0].length)}"`
    : `"${word}"`;
  return new AdvancedFilterParseError(
    `${refusal} — quote the whole value, e.g. ${example}`,
  );
}

/** Port of `FilterSyntaxLexer.lex` — yields tokens, tag/link stripped of sigil. */
function lex(data: string): FilterToken[] {
  const tokens: FilterToken[] = [];
  let pos = 0;
  while (pos < data.length) {
    const char = data[pos];
    if (IGNORE.has(char)) {
      pos += 1;
      continue;
    }
    let matched = false;
    for (const rule of LEX_RULES) {
      rule.regex.lastIndex = pos;
      const result = rule.regex.exec(data);
      if (result && result.index === pos) {
        const raw = result[0];
        tokens.push(makeToken(rule.type, raw, pos));
        pos += raw.length;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    if (LITERALS.has(char)) {
      tokens.push({ type: char as TokenType, value: char, start: pos });
      pos += 1;
      continue;
    }
    // A stray quote is an unterminated or misplaced quoted value — name the
    // fix (w23-routine/m2/t003). The grammar has no escape sequences, so a quote is
    // only legal wrapping a whole value.
    if (char === '"' || char === "'") {
      throw new AdvancedFilterParseError(
        `Unterminated or misplaced quote — wrap the whole value in matching quotes, e.g. key:"a:b"`,
      );
    }
    throw illegalCharacterError(data, pos);
  }
  return tokens;
}

function makeToken(type: TokenType, raw: string, start: number): FilterToken {
  // TAG/LINK: drop the leading sigil (Fava's LINK/TAG token functions).
  if (type === "LINK" || (type as string) === "TAG") {
    return { type, value: raw.slice(1), start };
  }
  if (type === "ALL" || type === "ANY") {
    return { type, value: type, start };
  }
  if (type === "STRING") {
    const first = raw[0];
    if (first === '"' || first === "'") {
      return { type, value: raw.slice(1, -1), start };
    }
  }
  return { type, value: raw, start };
}

/**
 * The most levels a filter may hold open at once: each `(`, `any(`, `all(`
 * and `-` opens one until its term is read, so `((a))` and `--a` nest two
 * deep, `-(-a)` three and `-a -b` one. Fava 1.31's parser stops near 246
 * parentheses with a `RecursionError`; no filter anyone writes comes near
 * this (w31-routine/380).
 */
export const MAX_FILTER_DEPTH = 100;

/**
 * Recursive-descent parser matching Fava's PLY grammar and precedence
 * (`left AND` over juxtaposition, `,` as OR binding looser, `-` as unary NOT).
 *
 * Grammar (from `FilterSyntaxParser`):
 *   filter      : expr
 *   expr        : expr ',' expr          (OR, lowest precedence)
 *               | expr expr              (AND, juxtaposition)
 *               | '-' expr               (NOT, unary)
 *               | '(' expr ')'
 *               | ALL expr ')'
 *               | ANY expr ')'
 *               | simple_expr
 *   simple_expr : TAG | LINK | STRING
 *               | KEY EQ_OP STRING | KEY CMP_OP NUMBER
 *               | CMP_OP NUMBER
 *
 * Inside `ALL`/`ANY` the test runs against each posting, so — as Fava 1.31's
 * `_FilterParser._atom(in_postings=True)` does — a TAG, LINK, STRING or a
 * nested ALL/ANY is refused there (w31-routine/261): a posting has no tags, links,
 * payee or narration, and the older grammar read them as a silent match-none.
 *
 * Each `(`, `any(`, `all(` and `-` opens a level, and the parser and the
 * predicate it builds recurse once per open level. Past
 * {@link MAX_FILTER_DEPTH} the filter is refused (w31-routine/380): a few thousand
 * levels overflowed the stack, and the read answered "dependency down, retry".
 * A run of terms joined by `,` or by juxtaposition is one level, evaluated in
 * a loop, so its length never deepens the stack.
 */
class FilterParser {
  public usesSourceLocations = false;
  private pos = 0;
  /** The `any(`/`all(` being parsed, while its posting test is read. */
  private quantifier: "any" | "all" | undefined;
  /** Levels open at the current token: each `(`, `any(`, `all(` and `-`. */
  private depth = 0;

  public constructor(
    private readonly tokens: FilterToken[],
    private readonly source: string,
  ) {}

  public parse(): EntryPredicate {
    const expr = this.parseOr();
    if (this.pos !== this.tokens.length) {
      // An unquoted colon inside a value parses as a second lookup, leaving
      // `:…` trailing — point at quoting (w23-routine/m2/t003).
      if (this.tokens[this.pos]?.type === "EQ_OP") {
        throw new AdvancedFilterParseError(
          `Trailing tokens — a ":" starts a new lookup; quote values containing colons, e.g. account:"Assets:Bank:Checking"`,
        );
      }
      throw new AdvancedFilterParseError("Trailing tokens");
    }
    return expr;
  }

  private peek(): FilterToken | undefined {
    return this.tokens[this.pos];
  }

  private next(): FilterToken {
    const token = this.tokens[this.pos];
    if (token === undefined) {
      throw new AdvancedFilterParseError("Unexpected end of filter");
    }
    this.pos += 1;
    return token;
  }

  // A run of `,` or of juxtaposed terms is one list, checked left to right
  // and stopping at the first term that settles it, as Fava 1.31's
  // `_FilterParser` checks its `any`/`all` of a list. Nesting one closure per
  // term recursed as deep as the run was long: 10,000 terms overflowed the
  // stack (w31-routine/380).
  private parseOr(): EntryPredicate {
    const terms = [this.parseAnd()];
    while (this.peek()?.type === ",") {
      this.next();
      terms.push(this.parseAnd());
    }
    if (terms.length === 1) return terms[0];
    return (entry): boolean => terms.some((term) => term(entry));
  }

  private parseAnd(): EntryPredicate {
    const terms = [this.parseUnary()];
    while (this.startsExpr()) terms.push(this.parseUnary());
    if (terms.length === 1) return terms[0];
    return (entry): boolean => terms.every((term) => term(entry));
  }

  private parseUnary(): EntryPredicate {
    const token = this.peek();
    if (token?.type === "-") {
      this.open(token);
      this.next();
      const inner = this.parseUnary();
      this.depth -= 1;
      return (entry): boolean => !inner(entry);
    }
    return this.parsePrimary();
  }

  /**
   * Open one more level at `token`, refusing a filter that nests past
   * {@link MAX_FILTER_DEPTH}. The `Unexpected token` prefix is what the
   * dashboard classifies.
   */
  private open(token: FilterToken): void {
    this.depth += 1;
    if (this.depth <= MAX_FILTER_DEPTH) return;
    const term =
      token.type === "ANY" || token.type === "ALL"
        ? `${token.type.toLowerCase()}(`
        : token.type;
    throw new AdvancedFilterParseError(
      `Unexpected token ${term} in filter — the filter nests more than ` +
        `${MAX_FILTER_DEPTH} levels deep, and each (, any(, all( and - opens ` +
        `one: remove redundant parentheses and repeated - signs`,
    );
  }

  private startsExpr(): boolean {
    const token = this.peek();
    if (token === undefined) return false;
    switch (token.type) {
      case "TAG" as TokenType:
      case "LINK":
      case "STRING":
      case "KEY":
      case "CMP_OP":
      case "ANY":
      case "ALL":
      case "(":
      case "-":
        return true;
      default:
        return false;
    }
  }

  private parsePrimary(): EntryPredicate {
    const token = this.peek();
    if (token === undefined) {
      throw new AdvancedFilterParseError("Unexpected end of filter");
    }
    if (token.type === "(") {
      this.open(token);
      this.next();
      const inner = this.parseOr();
      this.expect(")");
      this.depth -= 1;
      return inner;
    }
    if (token.type === "ALL" || token.type === "ANY") {
      this.refuseInPostings(token);
      this.open(token);
      this.next();
      this.quantifier = token.type === "ALL" ? "all" : "any";
      const inner = this.parseOr();
      this.quantifier = undefined;
      this.expect(")");
      this.depth -= 1;
      return token.type === "ALL"
        ? matchAllPostings(inner)
        : matchAnyPostings(inner);
    }
    return this.parseSimple();
  }

  /**
   * Refuse an entry test inside `any(...)`/`all(...)`, naming the fix: move
   * a tag, link or word outside the parentheses, or keep to one quantifier.
   * The `Unexpected token` prefix is what the dashboard classifies.
   */
  private refuseInPostings(token: FilterToken): void {
    if (this.quantifier === undefined) return;
    const scope = `${this.quantifier}(...)`;
    if (token.type === "ALL" || token.type === "ANY") {
      throw new AdvancedFilterParseError(
        `Unexpected token ${token.type.toLowerCase()}( inside ${scope} in filter — ` +
          `any(...) and all(...) cannot nest: put every posting test in one ` +
          `of them, e.g. any(account:Cash)`,
      );
    }
    // The term as written: the sigil and any quotes the token dropped.
    const quote = this.source[token.start];
    const term =
      token.type === "STRING"
        ? quote === '"' || quote === "'"
          ? `${quote}${token.value}${quote}`
          : token.value
        : `${token.type === "LINK" ? "^" : "#"}${token.value}`;
    throw new AdvancedFilterParseError(
      `Unexpected token ${term} inside ${scope} in filter — tags, links and ` +
        `words test the entry, not a posting, so write ${term} outside the ` +
        `parentheses, e.g. ${term} ${this.quantifier}(account:Food)`,
    );
  }

  private parseSimple(): EntryPredicate {
    const token = this.next();
    switch (token.type) {
      case "TAG" as TokenType:
        this.refuseInPostings(token);
        return tagPredicate(token.value);
      case "LINK":
        this.refuseInPostings(token);
        return linkPredicate(token.value);
      case "STRING":
        this.refuseInPostings(token);
        return stringPredicate(token.value);
      case "KEY": {
        const opToken = this.next();
        if (opToken.type === "EQ_OP") {
          this.throwForMistakableValue(token.value);
          const valueToken = this.expect("STRING");
          this.usesSourceLocations ||= isSourceLocationKey(token.value);
          if (token.value === "tag") {
            return memberPredicate("tags", valueToken.value);
          }
          if (token.value === "link") {
            return memberPredicate("links", valueToken.value);
          }
          return keyPredicate(token.value, makeMatcher(valueToken.value));
        }
        if (opToken.type === "CMP_OP") {
          const numberToken = this.expect("NUMBER");
          return keyPredicate(
            token.value,
            makeAmountMatcher(opToken.value, numberToken.value),
            true,
          );
        }
        throw new AdvancedFilterParseError(
          "Expected : or comparison after key",
        );
      }
      case "CMP_OP": {
        const numberToken = this.expect("NUMBER");
        const match = makeAmountMatcher(token.value, numberToken.value);
        return unitsPredicate(match);
      }
      default:
        throw new AdvancedFilterParseError(`Unexpected token ${token.type}`);
    }
  }

  private expect(type: TokenType): FilterToken {
    const token = this.next();
    if (token.type !== type) {
      throw new AdvancedFilterParseError(`Expected ${type}, got ${token.type}`);
    }
    return token;
  }

  /**
   * Refuse a `key:` value that lexed as something a lookup cannot take, naming
   * the fix: a `#tag`/`^link` after the colon (w23-routine/m2/t002) or a value starting
   * with a digit, which lexes as NUMBER (w23-routine/m2/t005). The example quotes the
   * whole value (w31-routine/162): the NUMBER token is only its digits, and quoting
   * those alone (`payee:"7"eleven`) parses as a different filter. Anything
   * else falls through to the generic `expect("STRING")` refusal.
   */
  private throwForMistakableValue(key: string): void {
    const upcoming = this.peek();
    const upcomingType = upcoming?.type as TokenType | "TAG" | undefined;
    if (
      upcoming !== undefined &&
      (upcomingType === "TAG" || upcomingType === "LINK")
    ) {
      const sigil = upcomingType === "TAG" ? "#" : "^";
      throw new AdvancedFilterParseError(
        `Unexpected ${sigil}${upcoming.value} after "${key}:" — ` +
          `write ${key}:${upcoming.value} or a bare ` +
          `${sigil}${upcoming.value} term`,
      );
    }
    if (upcoming !== undefined && upcomingType === "NUMBER") {
      const value = wordFrom(this.source, upcoming.start);
      throw new AdvancedFilterParseError(
        `Unexpected ${upcoming.value} after "${key}:" in filter — ` +
          `quote the whole value when it starts with a digit, e.g. ${key}:"${value}"`,
      );
    }
  }
}

function isSourceLocationKey(key: string): key is "filename" | "lineno" {
  return key === "filename" || key === "lineno";
}

/** Request the full source index only for a parsed text lookup of either key. */
export function filterUsesSourceLocations(value: string | undefined): boolean {
  if (value === undefined || !/\b(?:filename|lineno)\b/u.test(value))
    return false;
  try {
    const parser = new FilterParser(lex(value), value);
    parser.parse();
    return parser.usesSourceLocations;
  } catch (error) {
    // The evaluator reports the normal parse error in account/filter/time order.
    if (error instanceof AdvancedFilterParseError) return false;
    throw error;
  }
}

// Fava `Match.__call__(obj)` stringifies via `str(obj)`; our values are already
// strings, so `makeMatcher` (case-insensitive substring regex) applies directly.

/** Fava `MatchAmount`: compare `abs(number)` against the threshold. */
function makeAmountMatcher(op: string, rawValue: string): FilterValueMatcher {
  const threshold = new BigNumber(rawValue);
  return (value): boolean => {
    const raw = amountNumber(value);
    if (raw === undefined) return false;
    const number = bookedNumber(raw);
    if (number === undefined || !number.isFinite()) return false;
    const abs = number.abs();
    switch (op) {
      case "=":
        return abs.isEqualTo(threshold);
      case ">=":
        return abs.isGreaterThanOrEqualTo(threshold);
      case "<=":
        return abs.isLessThanOrEqualTo(threshold);
      case ">":
        return abs.isGreaterThan(threshold);
      default: // "<"
        return abs.isLessThan(threshold);
    }
  };
}

/** Match every directive type that carries tags (transactions, documents, notes). */
function tagPredicate(tag: string): EntryPredicate {
  return (target): boolean => {
    if (target.kind !== "directive") return false;
    return directiveStringList(target.directive, "tags").includes(tag);
  };
}

function linkPredicate(link: string): EntryPredicate {
  return (target): boolean => {
    if (target.kind !== "directive") return false;
    return directiveStringList(target.directive, "links").includes(link);
  };
}

/**
 * Member-match for the singular `tag:`/`link:` keys (w23-routine/m2 deviation —
 * Fava has no such entry attributes, so the keys silently matched nothing).
 * The value is a per-member `Match` (case-insensitive substring regex),
 * applied to the entry's tags/links. Postings carry no tags/links on the
 * wire, so matching is entry-level only. The plural `tags:`/`links:` keep
 * Fava's joined-list form, which the mobile search relies on (w21/640).
 */
function memberPredicate(
  field: "tags" | "links",
  value: string,
): EntryPredicate {
  const match = makeMatcher(value);
  return (target): boolean => {
    if (target.kind !== "directive") return false;
    return directiveStringList(target.directive, field).some((entry) =>
      match(entry),
    );
  };
}

/**
 * Fava `_string`: match against narration, payee, comment (in that order),
 * returning true on the first non-empty field that matches. A posting exposes
 * none of these (`getattr(posting, "narration", "")` → "") so it never matches.
 */
function stringPredicate(search: string): EntryPredicate {
  const match = makeMatcher(search);
  return (target): boolean => {
    if (target.kind !== "directive") return false;
    const directive = target.directive;
    const candidates: Array<string | undefined> = [];
    if (directive.type === "transaction") {
      candidates.push(directive.narration, directive.payee);
    }
    if (directive.type === "note") {
      candidates.push(directive.comment);
    }
    return candidates.some((value) => Boolean(value) && match(value as string));
  };
}

interface AttributeLookup {
  present: boolean;
  value?: unknown;
}

const ABSENT_ATTRIBUTE: AttributeLookup = { present: false };

function ownAttribute(
  values: Record<string, unknown>,
  key: string,
): AttributeLookup {
  return Object.prototype.hasOwnProperty.call(values, key)
    ? { present: true, value: values[key] }
    : ABSENT_ATTRIBUTE;
}

/**
 * Directive attributes reachable through Fava's `hasattr(entry, key)`. This is
 * deliberately per-variant: the JSON discriminator `type` is not a Beancount
 * attribute on most directives, while Event/Custom expose their own `type`
 * fields as `event_type`/`custom_type` on the rustledger wire.
 */
function directiveAttribute(
  directive: DirectiveJson,
  key: string,
): AttributeLookup {
  if (key === "date") return { present: true, value: directive.date };
  if (key === "meta") return { present: true, value: directive.meta ?? {} };

  switch (directive.type) {
    case "transaction": {
      const values: Record<string, unknown> = {
        flag: directive.flag,
        payee: directive.payee,
        narration: directive.narration,
        tags: directive.tags,
        links: directive.links,
        postings: directive.postings,
      };
      return ownAttribute(values, key);
    }
    case "balance": {
      const values: Record<string, unknown> = {
        account: directive.account,
        amount: directive.amount,
        tolerance: directive.tolerance,
        // Present on Beancount's Balance tuple even when validation did not
        // populate it; rustledger does not expose the value.
        diff_amount: undefined,
      };
      return ownAttribute(values, key);
    }
    case "open": {
      const values: Record<string, unknown> = {
        account: directive.account,
        currencies: directive.currencies,
        booking: directive.booking,
      };
      return ownAttribute(values, key);
    }
    case "close":
      return key === "account"
        ? { present: true, value: directive.account }
        : ABSENT_ATTRIBUTE;
    case "commodity":
      return key === "currency"
        ? { present: true, value: directive.currency }
        : ABSENT_ATTRIBUTE;
    case "pad": {
      const values: Record<string, unknown> = {
        account: directive.account,
        source_account: directive.source_account,
      };
      return ownAttribute(values, key);
    }
    case "event": {
      const values: Record<string, unknown> = {
        type: directive.event_type,
        description: directive.value,
      };
      return ownAttribute(values, key);
    }
    // Beancount 3's Note and Document carry `tags` and `links` (pushed tags
    // included), so `tags:`/`links:` read them and never fall through to the
    // metadata (w31-routine/416). The parse restores them on the directive.
    case "note": {
      const values: Record<string, unknown> = {
        account: directive.account,
        comment: directive.comment,
        tags: directiveStringList(directive, "tags"),
        links: directiveStringList(directive, "links"),
      };
      return ownAttribute(values, key);
    }
    case "document": {
      const values: Record<string, unknown> = {
        account: directive.account,
        filename: directive.path,
        tags: directiveStringList(directive, "tags"),
        links: directiveStringList(directive, "links"),
      };
      return ownAttribute(values, key);
    }
    case "price": {
      const values: Record<string, unknown> = {
        currency: directive.currency,
        amount: directive.amount,
      };
      return ownAttribute(values, key);
    }
    case "query": {
      const values: Record<string, unknown> = {
        name: directive.name,
        query_string: directive.query_string,
      };
      return ownAttribute(values, key);
    }
    case "custom": {
      const values: Record<string, unknown> = {
        type: directive.custom_type,
        values: directive.values,
      };
      return ownAttribute(values, key);
    }
  }
}

/** Attributes on Beancount's Posting tuple. */
function postingAttribute(posting: PostingJson, key: string): AttributeLookup {
  const values: Record<string, unknown> = {
    account: posting.account,
    units: posting.units,
    cost: posting.cost ? costSearchText(posting) : posting.cost,
    price: posting.price,
    flag: posting.flag,
    meta: posting.meta ?? {},
  };
  return ownAttribute(values, key);
}

/**
 * A posting's cost as a `cost:` search reads it: the lot, as the journal
 * shows it — booked per-unit number and currency, date, label — so
 * `any(cost:"grant-1")`, `any(cost:"150")` and `any(cost:"USD")` find the
 * lot's buy and the sales booked from it (w31-routine/277). The engine's cost holds
 * its number as an object, which read as `[object Object] USD`.
 *
 * Deviation: Fava searches `str(Cost)`, the namedtuple repr
 * (`Cost(number=Decimal('150.00'), currency='USD', date=datetime.date(2026,
 * 1, 8), label='lot-a')`). This text is `150.00 USD, 2026-01-08, lot-a`, so
 * an ISO date or `150.00 USD` matches here and not in Fava, and the repr's
 * own words (`Cost`, `Decimal`, `None`) match nothing.
 */
function costSearchText(posting: PostingJson): string {
  const { cost } = posting;
  const booked = bookedCostPerUnit(posting);
  const amount = booked
    ? `${booked.number.toFixed(booked.scale)} ${booked.currency}`
    : (cost?.currency ?? "");
  return [amount, cost?.date, cost?.label].filter(Boolean).join(", ");
}

/**
 * Fava `_key`: if the object has the attribute, match its value (or `""`);
 * otherwise, if `key` is in `obj.meta`, match the meta value. Meta values that
 * are not plain strings are stringified the way Python's `str()` renders them
 * for the common cases.
 *
 * Deviation (w23-routine/m2): bare `account:` also scans a transaction's postings.
 * Fava-faithful directive-only matching silently misses every transaction —
 * a Transaction has no `account` attribute — while agents expect the field
 * to find postings like the top-level `account` param does. Explicit
 * `any(account:…)` is unaffected: posting targets take the direct path.
 */
function keyPredicate(
  key: string,
  match: FilterValueMatcher,
  compareAmount = false,
): EntryPredicate {
  const direct: EntryPredicate = (target): boolean => {
    if (compareAmount && key === "cost" && target.kind === "posting") {
      // Fava compares the booked per-unit amount. A string search such as
      // cost:"USD" reads the lot's text instead (`costSearchText`).
      const cost = bookedCostPerUnit(target.posting);
      return cost !== null && match({ number: cost.number.toFixed() });
    }
    const attribute =
      target.kind === "directive"
        ? directiveAttribute(target.directive, key)
        : postingAttribute(target.posting, key);
    if (attribute.present) {
      // Fava passes `getattr(obj, key) or ""` — None/empty become "".
      return match(isPythonTruthy(attribute.value) ? attribute.value : "");
    }
    const meta =
      target.kind === "directive" ? target.directive.meta : target.posting.meta;
    if (meta && Object.prototype.hasOwnProperty.call(meta, key)) {
      return match(meta[key]);
    }
    if (
      compareAmount ||
      !isSourceLocationKey(key) ||
      isGeneratedDirective(target.directive)
    ) {
      return false;
    }
    const source = getDirectiveSourceLocation(target.directive);
    if (source === undefined) return false;
    const line =
      target.kind === "posting"
        ? getPostingSourceLine(target.posting)
        : source.lineno;
    // A source filename is relative to the ledger repository.
    return (
      line !== undefined && match(key === "filename" ? source.filename : line)
    );
  };
  if (key !== "account") return direct;
  return (target): boolean => {
    if (direct(target)) return true;
    if (target.kind !== "directive") return false;
    return getPostings(target.directive).some((posting) =>
      direct({ kind: "posting", directive: target.directive, posting }),
    );
  };
}

function isPythonTruthy(value: unknown): boolean {
  if (
    value === null ||
    value === undefined ||
    value === false ||
    value === ""
  ) {
    return false;
  }
  if (typeof value === "number") return value !== 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

function stringifyFilterValue(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "True" : "False";
  // An amount. A cost's number is an object (`{kind, value}`), so a cost
  // inside `postings:` reads its fields below, never `[object Object] USD`.
  if (
    typeof value === "object" &&
    "number" in value &&
    "currency" in value &&
    (typeof value.number !== "object" || value.number === null)
  ) {
    const amount = value as { number: string; currency: string };
    return `${amount.number} ${amount.currency}`;
  }
  if (Array.isArray(value)) return value.map(stringifyFilterValue).join(", ");
  if (typeof value === "object") {
    return Object.entries(value)
      .map(
        ([itemKey, itemValue]) =>
          `${itemKey}: ${stringifyFilterValue(itemValue)}`,
      )
      .join(", ");
  }
  return String(value);
}

function amountNumber(value: unknown): string | undefined {
  if (
    typeof value === "object" &&
    value !== null &&
    "number" in value &&
    (typeof value.number === "string" || typeof value.number === "number")
  ) {
    return String(value.number);
  }
  return undefined;
}

/**
 * Fava `_range` (the bare `<op>num` form): any posting's units number matches
 * the amount comparison. Applied to a posting target it reads that one posting.
 */
function unitsPredicate(match: FilterValueMatcher): EntryPredicate {
  return (target): boolean => {
    if (target.kind === "posting") return match(target.posting.units);
    return getPostings(target.directive).some((posting) =>
      match(posting.units),
    );
  };
}

function getPostings(directive: DirectiveJson): PostingJson[] {
  return directive.type === "transaction" ? directive.postings : [];
}

/**
 * `all(...)` — every posting satisfies the inner predicate. Fava applies the
 * inner predicate to each POSTING; Python's `all([])` is `True`, so a directive
 * with no postings (or a non-transaction) passes `all()`.
 */
function matchAllPostings(inner: EntryPredicate): EntryPredicate {
  return (target): boolean => {
    if (target.kind !== "directive") return inner(target);
    return getPostings(target.directive).every((posting) =>
      inner({ kind: "posting", directive: target.directive, posting }),
    );
  };
}

/** `any(...)` — some posting satisfies the inner predicate (`any([])` is `False`). */
function matchAnyPostings(inner: EntryPredicate): EntryPredicate {
  return (target): boolean => {
    if (target.kind !== "directive") return inner(target);
    return getPostings(target.directive).some((posting) =>
      inner({ kind: "posting", directive: target.directive, posting }),
    );
  };
}

function applyAdvancedFilter(
  directives: DirectiveJson[],
  value: string,
): DirectiveJson[] {
  // Fava raises FilterParseError to the caller on a malformed DSL string; we let
  // the AdvancedFilterParseError propagate (the consuming service maps it to a
  // 400) rather than silently returning every entry, which would masquerade as a
  // filter that matched everything.
  const tokens = lex(value);
  const predicate = new FilterParser(tokens, value).parse();
  return directives.filter((directive) =>
    predicate({ kind: "directive", directive }),
  );
}

// ── Time filter / date parsing (Fava 1.31 util/date_parser.py) ───────────────

interface DateRange {
  begin: string; // inclusive, YYYY-MM-DD
  end: string; // exclusive, YYYY-MM-DD
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}

export function isCalendarDate(
  year: number,
  month: number,
  day: number,
): boolean {
  return (
    year >= 1 &&
    year <= 9999 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month)
  );
}

/** Whether `date` is a real `YYYY-MM-DD` calendar date (years 0001-9999). */
export function isIsoDate(date: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return (
    match !== null &&
    isCalendarDate(
      Number.parseInt(match[1], 10),
      Number.parseInt(match[2], 10),
      Number.parseInt(match[3], 10),
    )
  );
}

/**
 * A date expression that names no range: bad syntax, a day or week that does
 * not exist, a date outside 0001-9999, or a range that ends before it begins.
 * Fava raises `ParseError`/`InvalidDateRangeError`; {@link parseDateRange}
 * turns it into a {@link TimeFilterParseError} with the cause when known.
 */
class DateExpressionError extends Error {}

/** A day of Python's `datetime.date` range, 0001-01-01 to 9999-12-31. */
interface CalendarDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** `datetime.date.max`, where Fava's `get_next` saturates. */
const DATE_MAX: CalendarDay = { year: 9999, month: 12, day: 31 };

/** `datetime.date(year, month, day)`, which refuses a day that does not exist. */
function calendarDay(year: number, month: number, day: number): CalendarDay {
  if (month < 1 || month > 12) {
    throw new DateExpressionError("month must be in 1..12");
  }
  if (!isCalendarDate(year, month, day)) {
    throw new DateExpressionError(
      year >= 1 && year <= 9999 ? "day is out of range for month" : undefined,
    );
  }
  return { year, month, day };
}

function compareDays(a: CalendarDay, b: CalendarDay): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

function isoText(date: CalendarDay): string {
  const pad = (n: number, width: number): string =>
    String(n).padStart(width, "0");
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
}

/** `date + timedelta(days)`. */
function shiftDays(date: CalendarDay, days: number): CalendarDay {
  const shifted = utcDate(date.year, date.month - 1, date.day + days);
  return calendarDay(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

/** `date.weekday()`: Monday is 0. */
function weekday(date: CalendarDay): number {
  return (utcDate(date.year, date.month - 1, date.day).getUTCDay() + 6) % 7;
}

/** Fava's `month_offset`: the same day `months` later, refused if missing. */
function monthOffset(date: CalendarDay, months: number): CalendarDay {
  const index = date.month - 1 + months;
  const yearDelta = Math.floor(index / 12);
  return calendarDay(
    date.year + yearDelta,
    index - yearDelta * 12 + 1,
    date.day,
  );
}

/** `datetime.date.fromisocalendar(year, week, 1)`: the Monday of an ISO week. */
function isoWeekMonday(year: number, week: number): CalendarDay {
  const january4 = calendarDay(year, 1, 4);
  const january1 = weekday(calendarDay(year, 1, 1));
  // A year has a 53rd week when it starts on a Thursday, or on a Wednesday
  // in a leap year.
  const weeks =
    january1 === 3 || (january1 === 2 && isLeapYear(year)) ? 53 : 52;
  if (week < 1 || week > weeks) {
    throw new DateExpressionError(`Invalid week: ${week}`);
  }
  return shiftDays(january4, (week - 1) * 7 - weekday(january4));
}

/** What Fava's `get_next` does with a date past 9999: `date.max`. */
function saturated(next: () => CalendarDay): CalendarDay {
  try {
    return next();
  } catch (error) {
    if (error instanceof DateExpressionError) return DATE_MAX;
    throw error;
  }
}

/** The part of Fava's `Interval` the parser needs: the next period's start. */
interface Interval {
  next(date: CalendarDay): CalendarDay;
}

const YEAR: Interval = {
  next: (date) => saturated(() => calendarDay(date.year + 1, 1, 1)),
};

const QUARTER: Interval = {
  next: (date) => {
    const index = Math.floor((date.month - 1) / 3) * 3 + 3;
    return saturated(() =>
      calendarDay(date.year + Math.floor(index / 12), (index % 12) + 1, 1),
    );
  },
};

const MONTH: Interval = {
  next: (date) =>
    saturated(() =>
      calendarDay(
        date.year + Math.floor(date.month / 12),
        (date.month % 12) + 1,
        1,
      ),
    ),
};

const WEEK: Interval = {
  next: (date) => saturated(() => shiftDays(date, 7 - weekday(date))),
};

const DAY: Interval = {
  next: (date) => saturated(() => shiftDays(date, 1)),
};

function fiscalYearInterval(fye: FiscalYearEnd): Interval {
  return {
    next: (date) => {
      const begin = fiscalYearBegin(fye, date);
      return saturated(() =>
        calendarDay(begin.year + 1, begin.month, begin.day),
      );
    },
  };
}

/**
 * Fava's `FiscalQuarter`, which exists only for a fiscal year that starts on
 * the first of a month (`FyeHasNoQuartersError` otherwise).
 */
function fiscalQuarterInterval(fye: FiscalYearEnd): Interval & {
  prev(date: CalendarDay): CalendarDay;
} {
  if (!hasFiscalQuarters(fye)) throw new DateExpressionError();
  const prev = (date: CalendarDay): CalendarDay =>
    monthOffset(
      calendarDay(date.year, date.month, 1),
      -monthInFiscalQuarter(fye, date.month),
    );
  return { prev, next: (date) => saturated(() => monthOffset(prev(date), 3)) };
}

// The tokens of Fava's `_LEXER`, matched in this order and ignoring case.
// `to` is ours: the pre-1.31 grammar read `2016 to 2017` as a range, Fava
// 1.31 refuses it, and keeping it gives no wrong answer.
type DateTokenKind =
  | "FY"
  | "YEAR"
  | "VARIABLE"
  | "QUARTER"
  | "WEEK"
  | "NUMBER"
  | "PLUS"
  | "DASH"
  | "OPEN"
  | "CLOSE"
  | "TO";

interface DateToken {
  kind: DateTokenKind;
  text: string;
}

// Python's `\d` and `\s` are Unicode-aware and differ from JavaScript's, and
// its IGNORECASE also matches `İ` and `ı` to `i`; spell those out.
const PY_DIGIT = String.raw`\p{Nd}`;
const PY_SPACE = String.raw`[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]`;
const DATE_TOKEN_RE = new RegExp(
  [
    `(?<FY>fy${PY_DIGIT}{4})`,
    `(?<YEAR>${PY_DIGIT}{4})`,
    String.raw`(?<VARIABLE>f[i\u0130\u0131]scal_quarter|f[i\u0130\u0131]scal_year|quarter|month|week|year|day)`,
    "(?<QUARTER>q[1-4])",
    `(?<WEEK>w${PY_DIGIT}{2})`,
    `(?<NUMBER>${PY_DIGIT}{1,3})`,
    String.raw`(?<PLUS>\+)`,
    "(?<DASH>-)",
    String.raw`(?<OPEN>\()`,
    String.raw`(?<CLOSE>\))`,
    "(?<TO>to)",
    `(?<SKIP>${PY_SPACE}+)`,
    "(?<ERROR>[^])",
  ].join("|"),
  "giu",
);

function tokenizeDateExpression(input: string): DateToken[] {
  const tokens: DateToken[] = [];
  for (const match of input.matchAll(DATE_TOKEN_RE)) {
    const [kind] = Object.entries(match.groups ?? {}).find(
      ([, text]) => text !== undefined,
    ) ?? ["ERROR"];
    if (kind === "SKIP") continue;
    if (kind === "ERROR") throw new DateExpressionError();
    tokens.push({ kind: kind as DateTokenKind, text: match[0] });
  }
  return tokens;
}

/** A period: its first day, its length, and how `-` narrows it down. */
interface Period {
  begin: CalendarDay;
  interval: Interval;
  /** `Period.refine`; a period without one takes no refinement. */
  refine?: (token: DateToken) => Period;
}

function periodRange(period: Period): [CalendarDay, CalendarDay] {
  const begin = period.begin;
  const end = period.interval.next(begin);
  if (compareDays(begin, end) >= 0) throw new DateExpressionError();
  return [begin, end];
}

/** `MonthPeriod`: a month, refined to one of its days (`2016-03-15`). */
function monthPeriod(year: number, month: number): Period {
  return {
    begin: calendarDay(year, month, 1),
    interval: MONTH,
    refine: (token) => {
      if (token.kind !== "NUMBER") throw new DateExpressionError();
      return {
        begin: calendarDay(year, month, decimalValue(token.text)),
        interval: DAY,
      };
    },
  };
}

/** `YearPeriod`: a year, refined to a month, quarter or ISO week. */
function yearPeriod(year: number): Period {
  return {
    begin: calendarDay(year, 1, 1),
    interval: YEAR,
    refine: (token) => {
      if (token.kind === "NUMBER") {
        return monthPeriod(year, decimalValue(token.text));
      }
      if (token.kind === "QUARTER") {
        const month = (decimalValue(token.text.slice(1)) - 1) * 3 + 1;
        return { begin: calendarDay(year, month, 1), interval: QUARTER };
      }
      if (token.kind === "WEEK") {
        const week = decimalValue(token.text.slice(1));
        return { begin: isoWeekMonday(year, week), interval: WEEK };
      }
      throw new DateExpressionError();
    },
  };
}

/**
 * `FiscalYearPeriod`: a fiscal year, refined to one of its quarters. Its first
 * day is checked only when the whole year is read, so a quarter of a fiscal
 * year that starts in year 0 still answers where Fava refuses it: FY0001-Q3
 * under `06-30` is 0001-01-01 to 0001-04-01, as `bea` reads it (w5/932).
 */
function fiscalYearPeriod(begin: CalendarDay, fye: FiscalYearEnd): Period {
  return {
    get begin() {
      return calendarDay(begin.year, begin.month, begin.day);
    },
    interval: fiscalYearInterval(fye),
    refine: (token) => {
      if (token.kind !== "QUARTER") throw new DateExpressionError();
      const interval = fiscalQuarterInterval(fye);
      const quarter = decimalValue(token.text.slice(1));
      return { begin: monthOffset(begin, (quarter - 1) * 3), interval };
    },
  };
}

/** `_period_for_variable`: the period that `month+2` and the like name. */
function periodForVariable(
  name: string,
  offset: number,
  fye: FiscalYearEnd,
  today: CalendarDay,
): Period {
  switch (name) {
    case "fiscal_year": {
      const begin = fiscalYearBegin(fye, today);
      return fiscalYearPeriod(
        calendarDay(begin.year + offset, begin.month, begin.day),
        fye,
      );
    }
    case "fiscal_quarter": {
      const interval = fiscalQuarterInterval(fye);
      return {
        begin: monthOffset(interval.prev(today), offset * 3),
        interval,
      };
    }
    case "year":
      return yearPeriod(today.year + offset);
    case "quarter": {
      const first = Math.floor((today.month - 1) / 3) * 3 + 1;
      const begin = monthOffset(calendarDay(today.year, first, 1), offset * 3);
      return { begin, interval: QUARTER };
    }
    case "month": {
      const begin = monthOffset(
        calendarDay(today.year, today.month, 1),
        offset,
      );
      return monthPeriod(begin.year, begin.month);
    }
    case "week":
      return {
        begin: shiftDays(today, offset * 7 - weekday(today)),
        interval: WEEK,
      };
    default:
      // Fava's last branch, which a keyword spelled with `ſ` or `ı` also
      // reaches: its lowercase is no variable name.
      return { begin: shiftDays(today, offset), interval: DAY };
  }
}

/**
 * Port of Fava 1.31's `_DateExpressionParser`. The grammar, where a `-` (or
 * `to`) separates the two ends of a range only when the start of another
 * period follows it:
 *
 *     expression := period [('-' | 'to') period]
 *     period     := atom {'-' refinement}
 *     atom       := YEAR | FY | variable | '(' variable ')'
 *     variable   := VARIABLE [('+' | '-') NUMBER]
 *     refinement := NUMBER | QUARTER | WEEK
 *
 * NUMBER has one to three digits, so `month-2` is two months ago while
 * `month-2027` is the range from this month through 2027, and `(month)-10`
 * is the tenth of this month.
 */
class DateExpressionParser {
  private pos = 0;

  public constructor(
    private readonly tokens: DateToken[],
    private readonly fye: FiscalYearEnd,
    private readonly today: CalendarDay,
  ) {}

  public parse(): { range: [CalendarDay, CalendarDay]; endsOnDay: boolean } {
    let last = this.period();
    let range = periodRange(last);
    if (this.atSeparator()) {
      this.advance();
      last = this.period();
      range = [range[0], periodRange(last)[1]];
    }
    if (this.pos < this.tokens.length) throw new DateExpressionError();
    if (compareDays(range[0], range[1]) >= 0) {
      throw new DateExpressionError(
        "the range ends before it begins. Put the earlier period first, such as 2016-01 - 2016-12",
      );
    }
    return { range, endsOnDay: last.interval === DAY };
  }

  private peekKind(offset = 0): DateTokenKind | undefined {
    return this.tokens[this.pos + offset]?.kind;
  }

  private advance(): DateToken {
    const token = this.tokens[this.pos];
    if (token === undefined) throw new DateExpressionError();
    this.pos += 1;
    return token;
  }

  private expect(kind: DateTokenKind): DateToken {
    const token = this.advance();
    if (token.kind !== kind) throw new DateExpressionError();
    return token;
  }

  private atSeparator(): boolean {
    const kind = this.peekKind();
    const next = this.peekKind(1);
    return (
      (kind === "DASH" || kind === "TO") &&
      (next === "FY" ||
        next === "OPEN" ||
        next === "VARIABLE" ||
        next === "YEAR")
    );
  }

  private period(): Period {
    const token = this.advance();
    let period: Period;
    if (token.kind === "YEAR") {
      period = yearPeriod(decimalValue(token.text));
    } else if (token.kind === "FY") {
      // `FiscalYearEnd.begin_date_for_year`.
      const year = decimalValue(token.text.slice(2));
      const start = fiscalYearStart(this.fye);
      const wraps = start.month < monthOfYear(this.fye) ? 1 : 0;
      const beginYear = year - 1 + wraps + yearOffset(this.fye);
      period = fiscalYearPeriod(
        { year: beginYear, month: start.month, day: start.day },
        this.fye,
      );
    } else if (token.kind === "VARIABLE") {
      period = this.variable(token.text);
    } else if (token.kind === "OPEN") {
      period = this.variable(this.expect("VARIABLE").text);
      this.expect("CLOSE");
    } else {
      throw new DateExpressionError();
    }
    while (this.peekKind() === "DASH" && !this.atSeparator()) {
      this.advance();
      const refinement = this.advance();
      if (!period.refine) throw new DateExpressionError();
      period = period.refine(refinement);
    }
    return period;
  }

  private variable(text: string): Period {
    let offset = 0;
    const sign = this.peekKind();
    if ((sign === "DASH" || sign === "PLUS") && this.peekKind(1) === "NUMBER") {
      this.advance();
      const number = decimalValue(this.expect("NUMBER").text);
      offset = sign === "PLUS" ? number : -number;
    }
    return periodForVariable(text.toLowerCase(), offset, this.fye, this.today);
  }
}

/**
 * Port of Fava 1.31's `parse_date` (`fava/util/date_parser.py`). Returns
 * `[begin, end)` as `YYYY-MM-DD` strings. Throws `TimeFilterParseError` for an
 * empty or unparseable expression, a period that does not exist, or a
 * reversed range. It answers two expressions Fava refuses, both of which the
 * older grammar read and `bea` still reads: `to` as a range separator
 * (`2016 to 2017`), and a quarter of a fiscal year that starts in year 0
 * (w5/932).
 *
 * Examples: `2016`, `2016-03`, `2016-3-15`, `2016-Q1`, `2016-W05`, `FY2016`,
 * `FY2016-Q2`, `month`, `month-1`, `year + 1`, `(month)-10`, and ranges of
 * two of these such as `2016-01 - 2016-03` or `month-2027-03`. An end past
 * 9999 stops at 9999-12-31 as Fava's does.
 */
export function parseDateRange(
  input: string,
  fiscalYearEnd?: FiscalYearEndOption,
  today?: string,
): DateRange {
  const { begin, end } = parseTimeWindow(input, fiscalYearEnd, today);
  return { begin, end };
}

/**
 * {@link parseDateRange} with whether the expression's end names a day
 * (`2026-12-25`, `2026-12-01 - 2026-12-25`, `day`) rather than a longer period
 * (`2026-12`, `2026-W52`, `month`). The dates alone cannot say:
 * `2026-12-01 - 2026-12-31` and `2026-12` span the same days.
 */
export function parseTimeWindow(
  input: string,
  fiscalYearEnd?: FiscalYearEndOption,
  today?: string,
): DateRange & { endsOnDay: boolean } {
  const [year, month, day] = (today ?? localTodayStr())
    .split("-")
    .map((part) => Number.parseInt(part, 10));
  let tokens: DateToken[];
  let range: [CalendarDay, CalendarDay];
  let endsOnDay: boolean;
  try {
    tokens = tokenizeDateExpression(input);
    ({ range, endsOnDay } = new DateExpressionParser(
      tokens,
      fiscalYearEndOf(fiscalYearEnd),
      calendarDay(year, month, day),
    ).parse());
  } catch (error) {
    if (error instanceof DateExpressionError) {
      throw new TimeFilterParseError(
        input,
        error.message
          ? `Failed to parse date: ${input} — ${error.message}`
          : undefined,
      );
    }
    throw error;
  }
  // Fava reads a fiscal period under the calendar year when the option does
  // not parse, and lists the error apart; `bea` refuses it (w31-routine/326).
  const refusal = tokens.some(readsFiscalYear)
    ? unreadableFiscalYearEndRefusal(
        fiscalYearEnd,
        `the fiscal period in time "${input}" is undefined`,
        "name the period by calendar dates",
      )
    : undefined;
  if (refusal !== undefined) throw new TimeFilterParseError(input, refusal);
  return { begin: isoText(range[0]), end: isoText(range[1]), endsOnDay };
}

/** Whether a token names a fiscal period: `FY2026`, `fiscal_year`, `fiscal_quarter`. */
function readsFiscalYear(token: DateToken): boolean {
  if (token.kind === "FY") return true;
  if (token.kind !== "VARIABLE") return false;
  const name = token.text.toLowerCase();
  return name === "fiscal_year" || name === "fiscal_quarter";
}

function localTodayStr(): string {
  const now = new Date();
  return isoText({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  });
}

function applyTimeFilter(
  directives: DirectiveJson[],
  time: string,
  fiscalYearEnd?: FiscalYearEndOption,
  today?: string,
): DirectiveJson[] {
  const range = parseDateRange(time, fiscalYearEnd, today);
  // Keep entries in [begin, end). Dates are ISO `YYYY-MM-DD`, so lexicographic
  // string comparison equals chronological comparison.
  return directives.filter(
    (directive) => directive.date >= range.begin && directive.date < range.end,
  );
}
