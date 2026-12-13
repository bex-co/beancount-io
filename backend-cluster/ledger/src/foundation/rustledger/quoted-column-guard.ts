import type { QueryResult } from "@rustledger/wasm";

/**
 * Double-quoted identifiers outside FROM table names (w23-routine/157,
 * w31-routine/509, w31-routine/515, w31-routine/518, w31-routine/536).
 *
 * Stock beanquery resolves `"name"` to the column when the query's table
 * has one (case-sensitively — `"Payee"` is a literal, like bare-unknown
 * names), falling back to a string literal only for unknown names, while
 * rustledger 0.24.0 lexes every `"…"` as a string literal. So
 * `SELECT "account"` returns the literal `account` where stock returns
 * the column, `WHERE "account" = '…'` matches nothing, and
 * `ORDER BY "date"` sorts by a constant — plausible-looking wrong data
 * on every surface, in every clause position. A quoted FROM table name
 * (`FROM "postings"`, `FROM "accounts"`) is the sole exception the pipeline
 * already unquotes (w23-routine/115, w23-routine/130). Refused before the
 * query runs, naming the bare spelling.
 *
 * The rule is table-aware, which bounds the guard:
 *
 * - The effective table is the top-level FROM table name (lowercased — table
 *   resolution agrees, with stock's optional `#` table sigil stripped), or
 *   `postings` for the default scope — including postings scope windows
 *   (`FROM OPEN ON …`, `FROM CLOSE …`, `FROM CLEAR`) and postings entry
 *   filters (`FROM year = 2026`, `FROM (year = 2026)`, `FROM NOT …`,
 *   literal-first `FROM '…' IN …` / `FROM 2026 = …` / `FROM TRUE`, function
 *   calls `FROM has_account(…)`, and `<postings-column> <expression-op>`).
 *   A quoted name fires only when it is exactly (case-sensitively) one of
 *   that table's stock columns — where the engine provably diverges. Unknown
 *   names stay on the literal path both sides share.
 * - Column sets are stock 0.2.0's, dumped from
 *   `beanquery/sources/beancount.py`, for the tables the engine knows.
 *   `options` is absent: the engine has no such table and errors loudly
 *   already, and stealing that message would mislead.
 * - A subquery (`FROM (SELECT …)` / `FROM ((SELECT …))`), bare fold-column
 *   (`FROM payee`, `FROM payee;`, `FROM payee LIMIT 1`), or unknown FROM
 *   abstains (the whole guard): the effective scope is unproven, so the
 *   status quo stands rather than a possibly wrong refusal.
 *   `SELECT "x" FROM (SELECT …)` stays silent-wrong — the known residual.
 * - `AS "name"` alias definitions are skipped (both sides define the
 *   alias; the engine even syntax-errors there, loudly), as is a quoted FROM
 *   table-name token itself (quoted tables are 115/130's rewrite, and a
 *   quoted table that is also a column name must not fire) — while quoted
 *   columns inside `FROM` entry filter expressions (`FROM year = 2026 AND
 *   "flag" = '*'`, `FROM ("flag" = '*')`) ARE checked and refused.
 * - String literals use the no-escape quote rule shared with the other
 *   scanners: the next matching quote ends the literal.
 * - Leading `SELECT`, `BALANCES`, and `JOURNAL` statements (after whitespace
 *   and block comments) are scanned. `BALANCES` and `JOURNAL` always operate
 *   on `postings`, and their `FROM` clause is always an entry filter or scope
 *   window (never a table name): `BALANCES` checks quoted spans in `FROM` and
 *   `WHERE`, and `JOURNAL` checks quoted spans in `FROM` only so its optional
 *   leading double-quoted account regex (`JOURNAL "Assets:…"`, `JOURNAL "date"`)
 *   and any `AT` function name stay unrefused. `PRINT` stays handled by
 *   `printFromError`.
 *
 * Remove once the engine resolves quoted identifiers (or refuses them);
 * the live check in `scripts/verify-rustledger.ts` shows when.
 */
type StatementKind = "select" | "balances" | "journal";

/** FROM keywords that keep the rows postings: `FROM OPEN ON …`, `CLOSE`, `CLEAR`. */
const FROM_KEYWORDS: ReadonlySet<string> = new Set(["open", "close", "clear"]);

/**
 * Filter-opening words that never name a table: `FROM NOT flag = '!'`,
 * `FROM TRUE AND …`, `FROM FALSE OR …`, `FROM NULL IS NULL`.
 */
export const FROM_FILTER_WORDS: ReadonlySet<string> = new Set([
  "not",
  "true",
  "false",
  "null",
]);

const IDENT = /[A-Za-z_][\w$]*/y;

/** Top-level single-word clauses that only follow `FROM` (`WHERE` is tracked explicitly). */
const POST_FROM_SINGLE_WORDS: ReadonlySet<string> = new Set([
  "having",
  "limit",
]);

/** Top-level `<word> BY` clauses that only follow `FROM`. */
const POST_FROM_BY_WORDS: ReadonlySet<string> = new Set([
  "group",
  "order",
  "pivot",
]);

/**
 * Operator or expression keyword starting a `FROM` entry filter after an
 * operand (`FROM year = 2026`, `FROM payee ~ 'Emp'`, `FROM flag IN ('*')`,
 * `FROM payee IS NOT NULL`, `FROM year BETWEEN 2025 AND 2026`,
 * `FROM meta['k'] = 'v'`, `FROM year AND flag = '*'`).
 */
const EXPRESSION_START =
  /(?:[=!<>~+\-*/%[]|(?:AND|OR|IN|IS|NOT|BETWEEN)(?![A-Za-z0-9_$]))/iy;

/** Stock 0.2.0 columns per engine-known table (see doc comment). */
export const TABLE_COLUMNS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    entries: [
      "accounts", "date", "day", "description", "filename", "flag", "id",
      "lineno", "links", "meta", "month", "narration", "payee", "tags",
      "type", "year",
    ],
    postings: [
      "account", "accounts", "balance", "cost_currency", "cost_date",
      "cost_label", "cost_number", "currency", "date", "day", "description",
      "entry", "filename", "flag", "id", "lineno", "links", "location",
      "meta", "month", "narration", "number", "other_accounts", "payee",
      "position", "posting_flag", "price", "tags", "type", "weight", "year",
    ],
    balances: ["account", "amount", "date", "discrepancy", "meta", "tolerance"],
    prices: ["amount", "currency", "date", "meta"],
    commodities: ["date", "meta", "name"],
    accounts: ["account", "close", "open"],
    events: ["date", "description", "meta", "type"],
    notes: ["account", "comment", "date", "links", "meta", "tags"],
    documents: ["account", "date", "filename", "links", "meta", "tags"],
    transactions: [
      "accounts", "date", "flag", "links", "meta", "narration", "payee", "tags",
    ],
  }).map(([table, columns]) => [table, new Set(columns)] as const),
);

/** A double-quoted span, its position, and whether it immediately follows `AS`. */
type QuotedSpan = { name: string; start: number; end: number; afterAs: boolean };

/** Effective table scope resolved from the top-level FROM clause, if any. */
type FromClassification =
  | { kind: "none" }
  | { kind: "abstain" }
  | { kind: "table"; name: string; skipStart?: number; skipEnd?: number };

/** The query error for a quoted column mention, or `undefined`. */
export function quotedColumnError(query: string): QueryResult | undefined {
  const statement = leadingStatement(query);
  if (statement === undefined) return undefined;
  const { spans, fromStart, whereStart } = scanQuery(query);
  let known: ReadonlySet<string> | undefined;
  let minStart = -1;
  let skipStart: number | undefined;
  let skipEnd: number | undefined;
  if (statement === "select") {
    const from =
      fromStart === undefined
        ? ({ kind: "none" } as const)
        : classifyFrom(query, fromStart);
    // An unproven scope abstains rather than risk a wrong refusal.
    if (from.kind === "abstain") return undefined;
    const table = from.kind === "table" ? from.name : "postings";
    known = TABLE_COLUMNS.get(table);
    skipStart = from.kind === "table" ? from.skipStart : undefined;
    skipEnd = from.kind === "table" ? from.skipEnd : undefined;
  } else {
    const exprStart =
      statement === "journal"
        ? fromStart
        : fromStart !== undefined && whereStart !== undefined
          ? Math.min(fromStart, whereStart)
          : (fromStart ?? whereStart);
    if (exprStart === undefined) return undefined;
    minStart = exprStart;
    known = TABLE_COLUMNS.get("postings");
  }
  if (known === undefined) return undefined;
  for (const span of spans) {
    if (span.start <= minStart) continue;
    if (
      skipStart !== undefined &&
      skipEnd !== undefined &&
      span.start >= skipStart &&
      span.end <= skipEnd
    ) {
      continue;
    }
    if (statement === "select" && span.afterAs) continue;
    if (known.has(span.name)) {
      return {
        columns: [],
        rows: [],
        errors: [
          {
            message: `Quoted identifiers are not supported by this query engine outside FROM: "${span.name}" reads as the string literal '${span.name}' here, while stock beanquery resolves the ${span.name} column. Use the bare column name (${span.name}) instead of the quoted spelling.`,
            code: null,
            phase: "query",
            hint: `Replace "${span.name}" with the bare column name ${span.name}.`,
            file: null,
            line: null,
            column: null,
            end_line: null,
            end_column: null,
            severity: "error",
          },
        ],
      };
    }
  }
  return undefined;
}

/**
 * Leading BQL statement keyword after whitespace and block comments, or
 * `undefined` for other statements (`PRINT`, unknown syntax, unclosed comment).
 */
function leadingStatement(query: string): StatementKind | undefined {
  const start = skipSpaceAndComments(query, 0);
  const word = matchIdentAt(query, start)?.toLowerCase();
  if (word === "select" || word === "balances" || word === "journal") {
    return word;
  }
  return undefined;
}

/**
 * One linear scan collecting double-quoted spans (tagging `AS "…"` aliases,
 * including across block comments) plus the offsets of the first top-level
 * `FROM` and `WHERE` keywords. Parens inside literals and block comments do
 * not count toward depth. `from`/`where` tokens preceded by `AS`, `.`, or `#`
 * (e.g. `AS from`, `AS where`, `entry.from`, `#from`) and `from` tokens after
 * a post-`FROM` clause (`WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `PIVOT BY`,
 * `LIMIT`) are aliases or references, never the top-level clause keyword
 * (w31-routine/536).
 */
function scanQuery(query: string): {
  spans: QuotedSpan[];
  fromStart: number | undefined;
  whereStart: number | undefined;
} {
  const spans: QuotedSpan[] = [];
  let depth = 0;
  let fromStart: number | undefined;
  let whereStart: number | undefined;
  let pastFrom = false;
  let afterAs = false;
  let afterDotOrHash = false;
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && query[i + 1] === "*") {
      const close = query.indexOf("*/", i + 2);
      if (close === -1) break;
      i = close + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const close = query.indexOf(ch, i + 1);
      if (close === -1) break;
      if (ch === '"') {
        spans.push({
          name: query.slice(i + 1, close),
          start: i,
          end: close + 1,
          afterAs,
        });
      }
      afterAs = false;
      afterDotOrHash = false;
      i = close + 1;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      afterAs = false;
      afterDotOrHash = false;
      i += 1;
      continue;
    }
    if (ch === ")") {
      depth = Math.max(0, depth - 1);
      afterAs = false;
      afterDotOrHash = false;
      i += 1;
      continue;
    }
    if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_") {
      const ident = matchIdentAt(query, i) as string;
      const word = ident.toLowerCase();
      const qualifiedOrAliased: boolean = afterAs || afterDotOrHash;
      if (depth === 0 && !qualifiedOrAliased) {
        if (fromStart === undefined && !pastFrom && word === "from") {
          fromStart = i;
        } else if (whereStart === undefined && word === "where") {
          whereStart = i;
          pastFrom = true;
        } else if (
          fromStart === undefined &&
          !pastFrom &&
          (POST_FROM_SINGLE_WORDS.has(word) ||
            (POST_FROM_BY_WORDS.has(word) &&
              isFollowedByWord(query, i + ident.length, "by")))
        ) {
          pastFrom = true;
        }
      }
      afterAs = !qualifiedOrAliased && word === "as";
      afterDotOrHash = false;
      i += ident.length;
      continue;
    }
    if ((ch >= "0" && ch <= "9") || ch === "$") {
      i += 1;
      while (i < query.length && /[A-Za-z0-9_$.]/.test(query[i] as string)) {
        i += 1;
      }
      afterAs = false;
      afterDotOrHash = false;
      continue;
    }
    afterAs = false;
    afterDotOrHash = ch === "." || ch === "#";
    i += 1;
  }
  return { spans, fromStart, whereStart };
}

function isFollowedByWord(query: string, i: number, word: string): boolean {
  const next = skipSpaceAndComments(query, i);
  return matchIdentAt(query, next)?.toLowerCase() === word;
}

/**
 * Classifies the top-level FROM target starting at `fromStart` into:
 * - a known named table (bare, `#`-sigilled, or quoted — skipping only the
 *   quoted table-name token itself, never later clauses or filter columns);
 * - postings scope for scope windows (`OPEN`, `CLOSE`, `CLEAR`) and entry
 *   filters (parenthesized non-`SELECT`, negated/boolean/null-leading,
 *   literal-first, function call, or `<postings-column> <expression-op>`);
 * - `abstain` for subqueries (`(SELECT …)` / `((SELECT …))`), bare
 *   fold-columns (`FROM payee`, `FROM payee;`, `FROM payee LIMIT 1`), and
 *   unknown tables or invalid syntax.
 */
function classifyFrom(query: string, fromStart: number): FromClassification {
  const at = skipSpaceAndComments(query, fromStart + 4);
  if (at >= query.length) return { kind: "abstain" };
  const ch = query[at] as string;

  if (ch === "(") {
    let inner = at;
    while (inner < query.length) {
      inner = skipSpaceAndComments(query, inner);
      if (query[inner] !== "(") break;
      inner += 1;
    }
    if (inner >= query.length || query[inner] === ")") {
      return { kind: "abstain" };
    }
    if (isWordAt(query, inner, "select")) return { kind: "abstain" };
    return { kind: "table", name: "postings" };
  }

  if (ch === "'") {
    const close = query.indexOf("'", at + 1);
    if (close === -1) return { kind: "abstain" };
    return { kind: "table", name: "postings" };
  }

  if (ch === '"') {
    const close = query.indexOf('"', at + 1);
    if (close === -1) return { kind: "abstain" };
    const afterToken = skipSpaceAndComments(query, close + 1);
    if (startsExpression(query, afterToken)) {
      return { kind: "table", name: "postings" };
    }
    const name = query.slice(at + 1, close).toLowerCase();
    if (!TABLE_COLUMNS.has(name)) return { kind: "abstain" };
    return { kind: "table", name, skipStart: at, skipEnd: close + 1 };
  }

  if (isDigit(ch) || (ch === "." && isDigit(query[at + 1]))) {
    return { kind: "table", name: "postings" };
  }

  if (ch === "-" || ch === "+") {
    const nextAt = skipSpaceAndComments(query, at + 1);
    const next = query[nextAt];
    if (next !== undefined && (isDigit(next) || /[A-Za-z_(]/.test(next))) {
      return { kind: "table", name: "postings" };
    }
    return { kind: "abstain" };
  }

  if (ch === "#") {
    const word = matchIdentAt(query, at + 1);
    if (word === undefined) return { kind: "abstain" };
    const lower = word.toLowerCase();
    return TABLE_COLUMNS.has(lower)
      ? { kind: "table", name: lower }
      : { kind: "abstain" };
  }

  const word = matchIdentAt(query, at);
  if (word === undefined) return { kind: "abstain" };
  const lower = word.toLowerCase();
  const afterWord = skipSpaceAndComments(query, at + word.length);

  if (FROM_KEYWORDS.has(lower) || FROM_FILTER_WORDS.has(lower)) {
    return { kind: "table", name: "postings" };
  }

  if (query[afterWord] === "(") {
    return { kind: "table", name: "postings" };
  }

  if (startsExpression(query, afterWord)) {
    return TABLE_COLUMNS.get("postings")?.has(lower) === true
      ? { kind: "table", name: "postings" }
      : { kind: "abstain" };
  }

  if (TABLE_COLUMNS.has(lower)) {
    return { kind: "table", name: lower };
  }

  return { kind: "abstain" };
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

function isWordAt(query: string, i: number, word: string): boolean {
  const prev = i > 0 ? (query[i - 1] as string) : "";
  if (prev !== "" && /[A-Za-z0-9_$]/.test(prev)) return false;
  if (query.slice(i, i + word.length).toLowerCase() !== word) return false;
  const next =
    i + word.length < query.length ? (query[i + word.length] as string) : "";
  return next === "" || !/[A-Za-z0-9_$]/.test(next);
}

function skipSpaceAndComments(query: string, i: number): number {
  let k = i;
  while (k < query.length) {
    if (/\s/.test(query[k] as string)) {
      k += 1;
      continue;
    }
    if (query[k] === "/" && query[k + 1] === "*") {
      const close = query.indexOf("*/", k + 2);
      k = close === -1 ? query.length : close + 2;
      continue;
    }
    break;
  }
  return k;
}

function matchIdentAt(query: string, i: number): string | undefined {
  IDENT.lastIndex = i;
  const match = IDENT.exec(query);
  return match !== null && match.index === i ? match[0] : undefined;
}

function startsExpression(query: string, i: number): boolean {
  EXPRESSION_START.lastIndex = i;
  return EXPRESSION_START.test(query);
}
