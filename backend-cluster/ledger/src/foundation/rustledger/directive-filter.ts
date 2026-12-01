import BigNumber from "bignumber.js";
import type { DirectiveJson, PostingJson } from "@rustledger/wasm";
import { MAX_PATTERN_LENGTH, patternRefusal } from "./pattern-complexity";
import { getRustledgerWorkerPool } from "./rustledger-worker-pool";
import { directiveStringList } from "./source-slice";
import { utcDate } from "./utc-date";
import { bookedCostPerUnit } from "./lot-inventory";

/**
 * Fava `FavaLedger.get_filtered(account, filter, time)` reimplemented as a pure
 * walk over a parsed `DirectiveJson[]` — the three entry filters from
 * `fava/core/filters.py` (`AccountFilter`, `AdvancedFilter`, `TimeFilter`) plus
 * the date-range parsing from `fava/util/date.py` (`parse_date`/`substitute`).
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
 *    and parentheses). Two deliberate deviations: bare `account:` also scans
 *    transaction postings (see `keyPredicate`), where Fava sees only
 *    directives that have an `account` attribute; and the singular
 *    `tag:`/`link:` keys member-match entry tags/links (see
 *    `memberPredicate`), where Fava has no such entry attribute and
 *    the keys silently match nothing.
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
   * Fiscal-year end used by `time` parsing, as `MM-DD` (Fava default `12-31`).
   * Mirrors `FavaOptions.fiscal_year_end`.
   */
  fiscalYearEnd?: string;
  /**
   * "Today", as `YYYY-MM-DD`, used to resolve relative `time` variables
   * (`year`, `month`, `quarter`, …). Defaults to the real local date, matching
   * Fava's `local_today()`.
   */
  today?: string;
}

/**
 * Thrown when `time` cannot be parsed to a range — mirrors Fava's
 * `TimeFilterParseError`. AccountFilter never raises (an invalid account regex
 * degrades to exact-string comparison, Fava `Match`); an unparseable
 * advanced-filter expression raises {@link AdvancedFilterParseError}, mirroring
 * Fava's `FilterParseError`. Both are mapped to a `BadUserInputError` (400) by
 * the consuming services.
 */
export class TimeFilterParseError extends Error {
  public constructor(value: string) {
    // The prefix is what the dashboard maps to its own words; the rest names
    // the argument and a form it takes, which the bare value did not (w1/216).
    super(
      `Failed to parse date: ${value} — time takes a year, quarter, month or day such as 2016, 2016-Q1, 2016-01 or 2016-01-15, or a range such as 2016-01 - 2016-03`,
    );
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
 * `.search()` (substring, not anchored) decides the match; on an invalid regex
 * fall back to exact string equality.
 */
type FilterValueMatcher = (value: unknown) => boolean;

/** The compiled search, with the pattern text it was compiled from. */
function compileMatcherRegex(search: string): {
  regex: RegExp;
  source: string;
} {
  try {
    return { regex: new RegExp(search, "i"), source: search };
  } catch (originalError) {
    // Translate the common Python-only constructs accepted by Fava's `re` so
    // they do not silently degrade to literal equality under JavaScript.
    let source = search;
    const flags = new Set(["i"]);
    const inlineFlags = source.match(/^\(\?([ims]+)\)/u);
    if (inlineFlags) {
      for (const flag of inlineFlags[1]) flags.add(flag);
      source = source.slice(inlineFlags[0].length);
    }
    source = source
      .replace(/\(\?P<([A-Za-z_][A-Za-z0-9_]*)>/gu, "(?<$1>")
      .replace(/\(\?P=([A-Za-z_][A-Za-z0-9_]*)\)/gu, "\\k<$1>");
    if (source === search) throw originalError;
    return { regex: new RegExp(source, [...flags].join("")), source };
  }
}

/**
 * The Turkish capital dotted İ (U+0130), and the "i" + combining dot a
 * lowercase pass leaves, as a plain "i". A case-insensitive regex never matches
 * `i` against `İ` (their case mapping is language-specific, and the `i` flag
 * uses the language-neutral one), so "iş" and "izmir" missed "İşBank ATM" and
 * "İZMİR Kahve" (w21/569). Applied to the pattern and to the text it searches.
 */
function foldDottedI(text: string): string {
  return text.replace(/\u0130/gu, "i").replace(/i\u0307/gu, "i");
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

/** What a search and the text it searches are compared as. */
function foldForSearch(text: string): string {
  return foldArabicScript(foldDottedI(foldWidth(text)));
}

function makeMatcher(rawSearch: string): FilterValueMatcher {
  if (rawSearch.length > MAX_PATTERN_LENGTH) {
    throw new AdvancedFilterParseError(
      `Filter pattern exceeds ${MAX_PATTERN_LENGTH} characters`,
    );
  }
  const search = foldForSearch(rawSearch);
  let compiled: ReturnType<typeof compileMatcherRegex>;
  try {
    compiled = compileMatcherRegex(search);
  } catch {
    // Fava deliberately treats a regex that Python cannot compile as a literal
    // exact match. Keep that behavior after attempting the compatibility
    // translations above.
    return (value): boolean =>
      foldForSearch(stringifyFilterValue(value)) === search;
  }
  // Refused before any text is searched, on the API thread's validation pass
  // and again in the worker (see `pattern-complexity.ts`).
  const { regex, source } = compiled;
  const refusal = patternRefusal(source, regex.flags);
  if (refusal !== undefined) {
    throw new AdvancedFilterParseError(`Filter pattern is ${refusal}`);
  }
  return (value): boolean =>
    regex.test(foldForSearch(stringifyFilterValue(value)));
}

/** Characters that make a filter value a pattern rather than an account name. */
const REGEX_SYNTAX = /[.*+?^${}()|[\]\\]/;

/**
 * The account filter. A plain account name (letters, digits, `-` and `:`, as
 * Beancount allows) matches that account, its children, or a whole run of
 * components anywhere ("Food" → `Expenses:Food`), case-insensitively. Fava's
 * unanchored search made `Assets:Cash` also return `Assets:CashApp`, and
 * `Assets:Cas` match at all, under a picker that names one account (w21/113;
 * the CLI's w5/292). A value with regex syntax keeps Fava's search, so a
 * pattern such as `^Expenses:(Food|Rent)` still works. One rule for REST,
 * GraphQL and MCP, which all filter here.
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
    ? makeMatcher(value)
    : makeComponentRunMatcher(value);
  return (accountName) => matches(accountName);
}

/** A whole run of `:`-delimited components, case-insensitively. */
function makeComponentRunMatcher(run: string): FilterValueMatcher {
  if (run.length > MAX_PATTERN_LENGTH) {
    throw new AdvancedFilterParseError(
      `Filter pattern exceeds ${MAX_PATTERN_LENGTH} characters`,
    );
  }
  const regex = new RegExp(`(^|:)${escapeRegExp(run)}(:|$)`, "i");
  return (value): boolean => regex.test(stringifyFilterValue(value));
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
  | { kind: "posting"; posting: PostingJson };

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
 * name the fix (w1/215, w31/162): quote the whole word that holds the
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
    // fix (w23/m2/t003). The grammar has no escape sequences, so a quote is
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
 */
class FilterParser {
  private pos = 0;

  public constructor(
    private readonly tokens: FilterToken[],
    private readonly source: string,
  ) {}

  public parse(): EntryPredicate {
    const expr = this.parseOr();
    if (this.pos !== this.tokens.length) {
      // An unquoted colon inside a value parses as a second lookup, leaving
      // `:…` trailing — point at quoting (w23/m2/t003).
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

  private parseOr(): EntryPredicate {
    let left = this.parseAnd();
    while (this.peek()?.type === ",") {
      this.next();
      const right = this.parseAnd();
      const l = left;
      left = (entry): boolean => l(entry) || right(entry);
    }
    return left;
  }

  private parseAnd(): EntryPredicate {
    let left = this.parseUnary();
    while (this.startsExpr()) {
      const right = this.parseUnary();
      const l = left;
      left = (entry): boolean => l(entry) && right(entry);
    }
    return left;
  }

  private parseUnary(): EntryPredicate {
    if (this.peek()?.type === "-") {
      this.next();
      const inner = this.parseUnary();
      return (entry): boolean => !inner(entry);
    }
    return this.parsePrimary();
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
      this.next();
      const inner = this.parseOr();
      this.expect(")");
      return inner;
    }
    if (token.type === "ALL" || token.type === "ANY") {
      this.next();
      const inner = this.parseOr();
      this.expect(")");
      return token.type === "ALL"
        ? matchAllPostings(inner)
        : matchAnyPostings(inner);
    }
    return this.parseSimple();
  }

  private parseSimple(): EntryPredicate {
    const token = this.next();
    switch (token.type) {
      case "TAG" as TokenType:
        return tagPredicate(token.value);
      case "LINK":
        return linkPredicate(token.value);
      case "STRING":
        return stringPredicate(token.value);
      case "KEY": {
        const opToken = this.next();
        if (opToken.type === "EQ_OP") {
          this.throwForMistakableValue(token.value);
          const valueToken = this.expect("STRING");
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
   * the fix: a `#tag`/`^link` after the colon (w23/m2/t002) or a value starting
   * with a digit, which lexes as NUMBER (w23/m2/t005). The example quotes the
   * whole value (w31/162): the NUMBER token is only its digits, and quoting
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

// Fava `Match.__call__(obj)` stringifies via `str(obj)`; our values are already
// strings, so `makeMatcher` (case-insensitive substring regex) applies directly.

/** Fava `MatchAmount`: compare `abs(number)` against the threshold. */
function makeAmountMatcher(op: string, rawValue: string): FilterValueMatcher {
  const threshold = new BigNumber(rawValue);
  return (value): boolean => {
    const raw = amountNumber(value);
    if (raw === undefined) return false;
    const number = new BigNumber(raw);
    if (number.isNaN()) return false;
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
 * Member-match for the singular `tag:`/`link:` keys (w23/m2 deviation —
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
    case "note": {
      const values: Record<string, unknown> = {
        account: directive.account,
        comment: directive.comment,
      };
      return ownAttribute(values, key);
    }
    case "document": {
      const values: Record<string, unknown> = {
        account: directive.account,
        filename: directive.path,
        tags: directive.tags,
        links: directive.links,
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
    cost: posting.cost,
    price: posting.price,
    flag: posting.flag,
    meta: posting.meta ?? {},
  };
  return ownAttribute(values, key);
}

/**
 * Fava `_key`: if the object has the attribute, match its value (or `""`);
 * otherwise, if `key` is in `obj.meta`, match the meta value. Meta values that
 * are not plain strings are stringified the way Python's `str()` renders them
 * for the common cases.
 *
 * Deviation (w23/m2): bare `account:` also scans a transaction's postings.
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
      // Fava compares the booked per-unit amount. Keep the original cost
      // value for string searches such as cost:"USD".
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
    return false;
  };
  if (key !== "account") return direct;
  return (target): boolean => {
    if (direct(target)) return true;
    if (target.kind !== "directive") return false;
    return getPostings(target.directive).some((posting) =>
      direct({ kind: "posting", posting }),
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
  if (typeof value === "object" && "number" in value && "currency" in value) {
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
      inner({ kind: "posting", posting }),
    );
  };
}

/** `any(...)` — some posting satisfies the inner predicate (`any([])` is `False`). */
function matchAnyPostings(inner: EntryPredicate): EntryPredicate {
  return (target): boolean => {
    if (target.kind !== "directive") return inner(target);
    return getPostings(target.directive).some((posting) =>
      inner({ kind: "posting", posting }),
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

// ── Time filter / date parsing (util/date.py) ────────────────────────────────

interface DateRange {
  begin: string; // inclusive, YYYY-MM-DD
  end: string; // exclusive, YYYY-MM-DD
}

const IS_RANGE_RE = /^(.*?)(?:-|to)(?=\s*(?:fy)*\d{4})(.*)$/;
const YEAR_RE = /^\d{4}$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEK_RE = /^(\d{4})-w(\d{2})$/;
const QUARTER_RE = /^(\d{4})-q([1234])$/;
const FY_RE = /^fy(\d{4})$/;
const FY_QUARTER_RE = /^fy(\d{4})-q([1234])$/;
const VARIABLE_RE =
  /\(?(fiscal_year|year|fiscal_quarter|quarter|month|week|day)(?:([-+])(\d+))?\)?/g;

interface FiscalYearEnd {
  month: number;
  day: number;
}

const END_OF_YEAR: FiscalYearEnd = { month: 12, day: 31 };

function monthOfYear(fye: FiscalYearEnd): number {
  // Python floor-mod (`(month - 1) % 12 + 1`): month 0 is December of the
  // previous year, months above 12 a fiscal-year offset. JavaScript `%`
  // truncates toward zero, so adjust — same shape as `parseFiscalYearEnd`
  // in `fava-options.ts`, which mirrors the donor's validation formula.
  return ((((fye.month - 1) % 12) + 12) % 12) + 1;
}

function yearOffset(fye: FiscalYearEnd): number {
  return Math.floor((fye.month - 1) / 12);
}

// ── minimal UTC date arithmetic (avoids TZ drift; matches datetime.date) ──────

/**
 * A year with Fava's `:04` digits (`util/date.py`, w5/936): `parse_date`
 * requires four digits, so a replacement before year 1000 is rejected as
 * unparseable without the padding. Pads the magnitude to four digits and
 * keeps the sign (`-5` → `"-0005"`, never `"00-5"`).
 */
function padYear(year: number): string {
  return `${year < 0 ? "-" : ""}${String(Math.abs(year)).padStart(4, "0")}`;
}

function ymd(year: number, month: number, day: number): string {
  const pad = (n: number, width: number): string =>
    String(n).padStart(width, "0");
  // The year keeps its sign (`padYear`): several helpers re-split the
  // emitted string on `-`, and a zero-padded negative (`"00-5"`) would
  // mis-split into a wrong-but-valid year 0/month 5 instead of failing
  // the four-digit checks like every other sub-year-1 intermediate.
  return `${padYear(year)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}

function isCalendarDate(year: number, month: number, day: number): boolean {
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

function validDateRange(begin: string, end: string): DateRange | undefined {
  if (!isIsoDate(begin) || !isIsoDate(end) || begin >= end) return undefined;
  return { begin, end };
}

function nextYearStart(year: number): string {
  return ymd(year + 1, 1, 1);
}

function nextMonthStart(year: number, month: number): string {
  const nextMonth = (month % 12) + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return ymd(nextYear, nextMonth, 1);
}

function nextDay(dateStr: string): string {
  return addDays(dateStr, 1);
}

function nextQuarterStart(year: number, month: number): string {
  for (const boundary of [4, 7, 10]) {
    if (month < boundary) return ymd(year, boundary, 1);
  }
  return ymd(year + 1, 1, 1);
}

/** Offset a `YYYY-MM-DD` by whole months, keeping the day (may clamp). */
function monthOffset(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map((part) => Number.parseInt(part, 10));
  const total = m - 1 + months;
  const yearDelta = Math.floor(total / 12);
  const newMonth = ((total % 12) + 12) % 12;
  const newYear = y + yearDelta;
  const clampedDay = Math.min(d, daysInMonth(newYear, newMonth + 1));
  return ymd(newYear, newMonth + 1, clampedDay);
}

function parseFyeString(fye: string): FiscalYearEnd | undefined {
  const match = /^(\d{2})-(\d{2})$/.exec(fye);
  if (!match) return undefined;
  const month = Number.parseInt(match[1], 10);
  const day = Number.parseInt(match[2], 10);
  // Fava validates the day against the normalized month-of-year
  // (`datetime.date(2001, (month - 1) % 12 + 1, day)`): month 0 is December
  // of the previous year and months above 12 are a fiscal-year offset
  // (`15-31` means March 31 in the following year). Validate the calendar
  // day against the normalized month while returning the original offset
  // month — mirroring `parseFiscalYearEnd` in `fava-options.ts`, which
  // already accepts `00-31` from the same ledger option.
  const normalizedMonth = ((((month - 1) % 12) + 12) % 12) + 1;
  if (day < 1 || day > daysInMonth(2001, normalizedMonth)) return undefined;
  return { month, day };
}

function hasQuarters(fye: FiscalYearEnd): boolean {
  // Fava: (date(2001, month_of_year, day) + ONE_DAY).day == 1 — i.e. the fiscal
  // year ends on the last day of a month.
  const moy = monthOfYear(fye);
  return fye.day === daysInMonth(2001, moy);
}

function getFiscalPeriod(
  year: number,
  fye: FiscalYearEnd,
  quarter?: number,
): DateRange | undefined {
  const startBase = monthOffset(
    ymd(year - 1 + yearOffset(fye), monthOfYear(fye), fye.day),
    0,
  );
  let start = nextDay(startBase);
  // Special-case 02-28 for leap years (Fava replaces to 03-01).
  if (monthOfYear(fye) === 2 && fye.day === 28) {
    const [sy] = start.split("-").map((part) => Number.parseInt(part, 10));
    start = ymd(sy, 3, 1);
  }

  if (quarter === undefined) {
    const [sy, sm, sd] = start
      .split("-")
      .map((part) => Number.parseInt(part, 10));
    return { begin: start, end: ymd(sy + 1, sm, sd) };
  }
  if (!hasQuarters(fye)) return undefined;
  if (quarter < 1 || quarter > 4) return undefined;

  const qStart = monthOffset(start, (quarter - 1) * 3);
  return { begin: qStart, end: monthOffset(qStart, 3) };
}

/** ISO week (`%G-W%V`) Monday for a given year/week. */
function isoWeekStart(year: number, week: number): string {
  // ISO 8601: week 1 is the week containing the year's first Thursday. The
  // Monday of week `w` is: (Monday of week 1) + (w-1)*7 days.
  const jan4 = utcDate(year, 0, 4);
  const jan4Dow = (jan4.getUTCDay() + 6) % 7; // Monday=0
  const week1Monday = utcDate(year, 0, 4 - jan4Dow);
  const target = new Date(week1Monday.getTime() + (week - 1) * 7 * 86_400_000);
  return ymd(
    target.getUTCFullYear(),
    target.getUTCMonth() + 1,
    target.getUTCDate(),
  );
}

function isoWeeksInYear(year: number): number {
  const finalWeek = isoFormatWeek(utcDate(year, 11, 28));
  return Number.parseInt(finalWeek.slice(-2), 10);
}

/** Port of `util/date.substitute` for the relative time variables. */
function substitute(input: string, fye: FiscalYearEnd, today: string): string {
  const [ty, tm, td] = today
    .split("-")
    .map((part) => Number.parseInt(part, 10));
  let result = input;
  // JavaScript `replace` changes one occurrence while `matchAll` enumerates the
  // original input. This deliberately avoids Fava's overlapping-token quirk:
  // Python's all-occurrence `str.replace("year", ...)` rewrites the `year`
  // prefix inside `year+1` before that second token is handled, producing an
  // unparseable expression. The TypeScript port resolves each token once.
  for (const match of input.matchAll(VARIABLE_RE)) {
    const complete = match[0];
    const interval = match[1];
    const sign = match[2];
    const modRaw = match[3];
    const mod = modRaw ? Number.parseInt(modRaw, 10) : 0;
    const offset = sign === "+" ? mod : -mod;

    if (interval === "fiscal_year") {
      // `02-28` is February's last day (`getFiscalPeriod` starts the next
      // year on March 1 in leap years too), so leap day is still in the
      // year that ends on it (w5/966).
      const endDay =
        monthOfYear(fye) === 2 && fye.day === 28 ? daysInMonth(ty, 2) : fye.day;
      const afterFye =
        tm > monthOfYear(fye) || (tm === monthOfYear(fye) && td > endDay);
      const year = ty + (afterFye ? 1 : 0) - yearOffset(fye);
      result = result.replace(complete, `FY${padYear(year + offset)}`);
    } else if (interval === "year") {
      result = result.replace(complete, padYear(ty + offset));
    } else if (interval === "fiscal_quarter") {
      if (!hasQuarters(fye)) {
        throw new TimeFilterParseError(input);
      }
      const target = monthOffset(ymd(ty, tm, 1), offset * 3);
      const [tgy, tgm] = target
        .split("-")
        .map((part) => Number.parseInt(part, 10));
      const afterFye = tgm > monthOfYear(fye);
      const year = tgy + (afterFye ? 1 : 0) - yearOffset(fye);
      // Fava: `(target.month - fye.month_of_year - 1) // 3 % 4 + 1` — the
      // months-since-fiscal-year-start, floor-divided by 3 (a quarter is three
      // months), then Python-mod 4. `Math.floor` matches Python `//` for the
      // negative operands that arise when tgm precedes the FY start month.
      const quarter =
        (((Math.floor((tgm - monthOfYear(fye) - 1) / 3) % 4) + 4) % 4) + 1;
      result = result.replace(complete, `FY${padYear(year)}-Q${quarter}`);
    } else if (interval === "quarter") {
      const quarterToday = Math.floor((tm - 1) / 3) + 1;
      const year = ty + Math.floor((quarterToday + offset - 1) / 4);
      const quarter = ((((quarterToday + offset - 1) % 4) + 4) % 4) + 1;
      result = result.replace(complete, `${padYear(year)}-Q${quarter}`);
    } else if (interval === "month") {
      const year = ty + Math.floor((tm + offset - 1) / 12);
      const month = ((((tm + offset - 1) % 12) + 12) % 12) + 1;
      result = result.replace(
        complete,
        `${padYear(year)}-${String(month).padStart(2, "0")}`,
      );
    } else if (interval === "week") {
      const base = utcDate(ty, tm - 1, td + offset * 7);
      result = result.replace(complete, isoFormatWeek(base));
    } else if (interval === "day") {
      const base = utcDate(ty, tm - 1, td + offset);
      result = result.replace(
        complete,
        ymd(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate()),
      );
    }
  }
  return result;
}

function isoFormatWeek(date: Date): string {
  // %G-W%V — ISO year and week.
  const target = new Date(date.getTime());
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3); // Thursday of this week
  const isoYear = target.getUTCFullYear();
  const firstThursday = utcDate(isoYear, 0, 4);
  const firstDayNr = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNr + 3);
  const week =
    1 +
    Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
  return `${padYear(isoYear)}-W${String(week).padStart(2, "0")}`;
}

/**
 * Port of `util/date.parse_date`. Returns `[begin, end)` as `YYYY-MM-DD`
 * strings, or `undefined` when the string is empty/unparseable (Fava returns
 * `(None, None)`).
 */
export function parseDateRange(
  input: string,
  fiscalYearEnd?: string,
  today?: string,
): DateRange | undefined {
  const fye = (fiscalYearEnd && parseFyeString(fiscalYearEnd)) || END_OF_YEAR;
  const nowStr = today ?? localTodayStr();

  let string = input.trim().toLowerCase();
  if (!string) return undefined;
  string = substitute(string, fye, nowStr).toLowerCase();

  const rangeMatch = IS_RANGE_RE.exec(string);
  if (rangeMatch) {
    const left = parseDateRange(rangeMatch[1], fiscalYearEnd, nowStr);
    const right = parseDateRange(rangeMatch[2], fiscalYearEnd, nowStr);
    const begin = left?.begin;
    const end = right?.end;
    if (begin === undefined || end === undefined) return undefined;
    return validDateRange(begin, end);
  }

  if (YEAR_RE.test(string)) {
    const year = Number.parseInt(string, 10);
    return validDateRange(ymd(year, 1, 1), nextYearStart(year));
  }
  const monthMatch = MONTH_RE.exec(string);
  if (monthMatch) {
    const year = Number.parseInt(monthMatch[1], 10);
    const month = Number.parseInt(monthMatch[2], 10);
    return validDateRange(ymd(year, month, 1), nextMonthStart(year, month));
  }
  const dayMatch = DAY_RE.exec(string);
  if (dayMatch) {
    const begin = ymd(
      Number.parseInt(dayMatch[1], 10),
      Number.parseInt(dayMatch[2], 10),
      Number.parseInt(dayMatch[3], 10),
    );
    return validDateRange(begin, nextDay(begin));
  }
  const weekMatch = WEEK_RE.exec(string);
  if (weekMatch) {
    const year = Number.parseInt(weekMatch[1], 10);
    const week = Number.parseInt(weekMatch[2], 10);
    if (year < 1 || year > 9999 || week < 1 || week > isoWeeksInYear(year)) {
      return undefined;
    }
    const begin = isoWeekStart(year, week);
    return validDateRange(begin, nextDay(addDays(begin, 6)));
  }
  const quarterMatch = QUARTER_RE.exec(string);
  if (quarterMatch) {
    const year = Number.parseInt(quarterMatch[1], 10);
    const quarter = Number.parseInt(quarterMatch[2], 10);
    const begin = ymd(year, (quarter - 1) * 3 + 1, 1);
    const [by, bm] = begin.split("-").map((part) => Number.parseInt(part, 10));
    return validDateRange(begin, nextQuarterStart(by, bm));
  }
  const fyMatch = FY_RE.exec(string);
  if (fyMatch) {
    const range = getFiscalPeriod(Number.parseInt(fyMatch[1], 10), fye);
    return range ? validDateRange(range.begin, range.end) : undefined;
  }
  const fyQuarterMatch = FY_QUARTER_RE.exec(string);
  if (fyQuarterMatch) {
    const range = getFiscalPeriod(
      Number.parseInt(fyQuarterMatch[1], 10),
      fye,
      Number.parseInt(fyQuarterMatch[2], 10),
    );
    return range ? validDateRange(range.begin, range.end) : undefined;
  }
  return undefined;
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map((part) => Number.parseInt(part, 10));
  const jsDate = utcDate(y, m - 1, d + days);
  return ymd(
    jsDate.getUTCFullYear(),
    jsDate.getUTCMonth() + 1,
    jsDate.getUTCDate(),
  );
}

function localTodayStr(): string {
  const now = new Date();
  return ymd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function applyTimeFilter(
  directives: DirectiveJson[],
  time: string,
  fiscalYearEnd?: string,
  today?: string,
): DirectiveJson[] {
  const range = parseDateRange(time, fiscalYearEnd, today);
  if (!range) {
    throw new TimeFilterParseError(time);
  }
  // Keep entries in [begin, end). Dates are ISO `YYYY-MM-DD`, so lexicographic
  // string comparison equals chronological comparison.
  return directives.filter(
    (directive) => directive.date >= range.begin && directive.date < range.end,
  );
}
