import type { QueryResult } from "@rustledger/wasm";
import {
  blankBlockComments,
  blankStringLiterals,
  matchesWhere,
  numberOperandMayStart,
} from "./bql-guard-scans";
import {
  DATE_COLUMNS,
  DATE_FUNCTIONS,
  INT_FUNCTIONS,
  PASSTHROUGH_FUNCTIONS,
  scanCallAndGroupFrames,
  uniquePlaceholderSuffix,
} from "./mixed-comparison-guard";

/**
 * Date arithmetic with `+`/`-` (w23-routine/165, extended w31-routine/520,
 * w31-routine/538).
 *
 * Stock beanquery shifts dates by day counts (`date + 7`, `7 + date`,
 * `date - 7`) and counts days (`date - date`), while rustledger 0.24.0
 * adds numbers only and refuses with the generic
 * `arithmetic requires numeric values`. There is no operator spelling to
 * rewrite to, so the gap is engine-upstream (w23-routine/blocked/022) — but the
 * refusal should name the limitation and its `date_add`/`date_diff`
 * workaround instead of the generic numeric hint. Refused before the
 * query runs, only where stock would have answered.
 *
 * Operands resolve syntactically through a single-pass bottom-up parenthesis
 * and call evaluator, mirroring w23-routine/132's classes; anything unproven
 * abstains, so the guard never steals a working query:
 *
 * - `+` fires on date/int pairs in either order; `-` fires on date−int
 *   and date−date. Every other pairing (`7 - date`, `date + date`,
 *   `date + TRUE`, `date + 1.5`, `date + number`, `date + id`, `date * 2`)
 *   refuses in stock too, so it keeps the generic refusal.
 * - Dates are 132's date columns, `YYYY-MM-DD` tokens, and date calls;
 *   ints are int literals, stock-int columns (`year`, `month`, `day`,
 *   `lineno` — `id` is str in stock, `number` Decimal), and int calls.
 *   `min`/`max`/`first`/`last` pass a single argument through to arbitrary
 *   balanced depth (`min((date))`, `min(date_add(date, 1))`,
 *   `date_add(min(date), 1)`, `length(upper(payee))`); `sum` may widen to
 *   Decimal, so it abstains, as do unknown and overloaded functions and
 *   dotted names (stock has no table aliases — `p.date` parse-errors).
 * - A leading `-` on the date side is neg, which stock refuses
 *   (`neg(date)` has no overload), so it keeps the generic refusal;
 *   `+date` passes possign through and fires like the bare date. Signs
 *   after operand content belong to the previous pair (`7 - date + 7`)
 *   or a product (`2 * +date`), never to this operand. `++` is left for
 *   the engine's syntax error, like w23-routine/154.
 * - A name shadowed by an `AS <name>` alias anywhere in a `SELECT` query
 *   is skipped, since the alias may retype it (the 128 convention);
 *   `BALANCES` and `JOURNAL` carry no `AS` aliases.
 * - Leading `SELECT`, `BALANCES`, and `JOURNAL` statements (after
 *   whitespace and block comments) are scanned; block comments are
 *   stripped and string literals blanked first, so neither joins nor
 *   splits a pair.
 * - Grouping parentheses unwrap bottom-up to arbitrary depth (`((((date))))`,
 *   `(+date)`, `((-date))`), while calls collapse by return type even spaced
 *   (`min (date)`). Subqueries and parens holding binary expressions collapse
 *   to an unknown placeholder after their own inner expressions scan, so
 *   cross-paren pairs (`date - (7 - date)`, `(7 - date) + 1`) are never
 *   forged.
 *
 * Each rule was probed against stock beanquery 0.2.0. Two accepted
 * noise shapes, both shared with 132/154's guards: an aggregate beside
 * a bare column fires where stock reports a grouping error
 * (`min(date) + year`), and precedence inside one side is unread
 * (`date + 2 * -date` fires where neg refuses).
 *
 * Remove once the engine shifts dates itself (or refuses them with its
 * own specific error); the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const ALIAS_DEF = /\bas\s+([A-Za-z_]\w*)/gi;
const QUERY_STMT = /^(select|balances|journal)\b/i;
// Clause, bool, and test keywords can never start an operand — else `SELECT`
// reads as a name (`SELECT +date`) or a call head (`SELECT (date + 1)`)
// and swallows the real pair.
const KEYWORD_LIST = [
  "select",
  "from",
  "where",
  "group",
  "order",
  "limit",
  "having",
  "pivot",
  "and",
  "or",
  "not",
  "in",
  "between",
  "is",
  "like",
  "as",
  "asc",
  "desc",
  "distinct",
  "by",
];
const KEYWORDS = `(?:${KEYWORD_LIST.join("|")})`;
const OPERAND = String.raw`(?:''|\d{4}-\d{2}-\d{2}|[+-]?(?:\d+(?:\.\d+)?|\.\d+)|true|false|null|(?<![\w.])(?!${KEYWORDS}\b)[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)`;
const PLUS = String.raw`(?<!\+)\+(?!\+)`;

const plusPair = new RegExp(
  String.raw`(${OPERAND})\s*${PLUS}\s*([+-]?)\s*(${OPERAND})`,
  "gi",
);
const minusPair = new RegExp(
  String.raw`(${OPERAND})\s*-\s*([+-]?)\s*(${OPERAND})`,
  "gi",
);

/** Stock-int columns for the day-count side (probed per column). */
const INT_COLUMNS = new Set(["year", "month", "day", "lineno"]);

/** Words that bound the scan back from a left operand. */
const BOUNDARY_WORDS = new Set(KEYWORD_LIST);

const INT_RE = /^\d+$/;
const DATE_LIT_RE = /^\d{4}-\d{2}-\d{2}$/;
const IDENT_RE = /^[A-Za-z_]\w*$/;
const PLACEHOLDER_SCAN = /__da_(?:date|neg_date|int|other)(_*)__/gi;
/**
 * The word that ends at `end`, as `/[A-Za-z_]\w*$/` reads it in
 * `text.slice(0, end + 1)`, or "". Read back from `end` alone: the
 * expression tries every offset of the text before it (w31-routine/379).
 */
function trailingWord(text: string, end: number): string {
  let start = end;
  while (start >= 0 && /\w/.test(text[start] as string)) start -= 1;
  for (let at = start + 1; at <= end; at += 1) {
    if (/[A-Za-z_]/.test(text[at] as string)) return text.slice(at, end + 1);
  }
  return "";
}

/** One operand's class: a negated date is its own class (never fires). */
type Side = "date" | "neg-date" | "int" | undefined;

/** The query error for date arithmetic with `+`/`-`, or `undefined`. */
export function dateArithmeticError(query: string): QueryResult | undefined {
  // String literals are blanked (a `+` inside one is not syntax) and block
  // comments stripped (they may join unrelated operands) — as in w23-routine/154.
  const unquoted = blankStringLiterals(blankBlockComments(query));
  const stmt = QUERY_STMT.exec(unquoted.trimStart())?.[1]?.toLowerCase();
  if (stmt === undefined) return undefined;
  const shadowed =
    stmt === "select"
      ? new Set(
          [...unquoted.matchAll(ALIAS_DEF)].map((m) =>
            (m[1] as string).toLowerCase(),
          ),
        )
      : new Set<string>();
  const suffix = uniquePlaceholderSuffix(unquoted, PLACEHOLDER_SCAN);
  const dateToken = `__da_date${suffix}__`;
  const negDateToken = `__da_neg_date${suffix}__`;
  const intToken = `__da_int${suffix}__`;
  const otherToken = `__da_other${suffix}__`;
  const placeholders = new Set([dateToken, negDateToken, intToken, otherToken]);

  const classify = (text: string): Side => {
    let rest = text.trim();
    let negated = false;
    // possign passes dates through; neg has no date overload.
    if (rest.startsWith("+")) {
      rest = rest.slice(1).trim();
    } else if (rest.startsWith("-")) {
      negated = true;
      rest = rest.slice(1).trim();
    }
    const date = (): Side => (negated ? "neg-date" : "date");
    if (rest === dateToken) return date();
    if (rest === negDateToken) return "neg-date";
    if (rest === intToken) return "int";
    if (rest === "" || rest === otherToken || rest === "''") return undefined;
    if (DATE_LIT_RE.test(rest)) return date();
    if (INT_RE.test(rest)) return "int";
    // Dotted names are table-alias refs, which stock parse-errors.
    if (!IDENT_RE.test(rest)) return undefined;
    const head = rest.toLowerCase();
    if (shadowed.has(head)) return undefined;
    if (DATE_COLUMNS.has(head)) return date();
    if (INT_COLUMNS.has(head)) return "int";
    return undefined;
  };

  const classifyCall = (fn: string, inner: string): Side => {
    if (fn === "" || shadowed.has(fn)) return undefined;
    if (DATE_FUNCTIONS.has(fn)) return "date";
    if (INT_FUNCTIONS.has(fn)) return "int";
    // `sum` may widen ints to Decimal (unprobed) — only the exact
    // passthroughs resolve, through any balanced inner argument.
    if (fn !== "sum" && PASSTHROUGH_FUNCTIONS.has(fn)) {
      const arg = inner.trim();
      if (arg === "" || arg === "*" || arg.includes(",")) return undefined;
      return classify(arg);
    }
    return undefined;
  };

  const placeholderFor = (side: Side): string => {
    switch (side) {
      case "date":
        return ` ${dateToken} `;
      case "neg-date":
        return ` ${negDateToken} `;
      case "int":
        return ` ${intToken} `;
      case undefined:
        return ` ${otherToken} `;
    }
  };

  const scanFrame = (frameText: string): QueryResult | undefined => {
    for (const [pairs, op] of [
      [plusPair, "+"],
      [minusPair, "-"],
    ] as const) {
      for (const m of matchesWhere(
        frameText,
        pairs,
        numberOperandMayStart(frameText),
      )) {
        const left = leftSide(frameText, m.index, m[1] as string, classify);
        const right = classify(`${m[2] as string}${m[3] as string}`);
        if (
          (op === "+" &&
            ((left === "date" && right === "int") ||
              (left === "int" && right === "date"))) ||
          (op === "-" &&
            left === "date" &&
            (right === "int" || right === "date"))
        ) {
          return dateArithmeticResult();
        }
      }
    }
    return undefined;
  };

  return scanCallAndGroupFrames(unquoted, placeholders, {
    scan: scanFrame,
    collapseCall: (fn, inner) => placeholderFor(classifyCall(fn, inner)),
    collapseGroup: (inner) => placeholderFor(classify(inner)),
  });
}

function dateArithmeticResult(): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message:
          "Date arithmetic with + and - is not supported by this query engine: it adds numbers only, while stock beanquery shifts dates by day counts. Spell it with date_add(date, days) and date_diff(first, second) instead.",
        code: null,
        phase: "query",
        hint: "Spell the shift with date_add(date, days) and the day count with date_diff(first, second).",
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

/**
 * The left operand's class: a sign before the match is the operand's own
 * leading sign only past a boundary (else the previous pair's operator
 * or a product's — `7 - date + 7`, `2 * +date` — and the pair abstains).
 */
function leftSide(
  text: string,
  matchIndex: number,
  matched: string,
  classify: (text: string) => Side,
): Side {
  let j = matchIndex - 1;
  while (j >= 0 && /\s/.test(text[j] as string)) j -= 1;
  let sign = "";
  if (text[j] === "+" || text[j] === "-") {
    sign = text[j] as string;
    j -= 1;
    while (j >= 0 && /\s/.test(text[j] as string)) j -= 1;
  }
  if (j < 0 || ",;()=!<>&|~".includes(text[j] as string)) {
    return classify(`${sign}${matched}`);
  }
  if (/[A-Za-z_]/.test(text[j] as string)) {
    const word = trailingWord(text, j);
    if (BOUNDARY_WORDS.has(word.toLowerCase())) {
      return classify(`${sign}${matched}`);
    }
  }
  return undefined;
}
