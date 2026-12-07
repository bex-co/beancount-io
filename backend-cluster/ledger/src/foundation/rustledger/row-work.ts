import type { QueryResult } from "@rustledger/wasm";
import { countOf, type Token, tokenize } from "./bql-tokens";
import { capped, selectWidths } from "./star-columns";
import { buildsStrings, stringCalls, VALUE_BYTES } from "./string-output";

/**
 * A query whose work on each row, times the rows the ledger holds, passes
 * what a worker does in about a second (w31-routine/384, w31-routine/385).
 *
 * rustledger 0.24.0 evaluates a SELECT's expressions on every row it reads:
 * its columns, its `WHERE`, `GROUP BY` and `ORDER BY` keys, its `HAVING`
 * and the filter of its `FROM`; a `BALANCES` or `JOURNAL` statement reads its
 * `FROM` on every entry. Every part of those expressions costs it something
 * on every row: a name read, an operator applied, a literal copied, and an
 * `IN (…)` list compares the row with each of its elements in turn. So a
 * query's work is its size times the rows, and the size cap bounds only the
 * first factor. In process, through the worker's query path:
 * `SELECT date WHERE account IN ('x', …(52,000))`, 260 KB, took 0.94 s over
 * 100 postings, 4.2 s over 1,000 and 18.8 s over 5,000; `SELECT '…'` with a
 * 250 KB literal took 0.5 s over 1,000 postings and 11.7 s over 5,000; and
 * `SELECT date, …(43,000)` trapped the instance (`unreachable`) over 1,000
 * postings after 45 s. A `LIMIT` spares nothing: the engine builds every row
 * before it keeps the first.
 *
 * The worker counts a query's work on each row in units, about what one
 * element of an `IN (…)` list costs the engine on one row (40 to 70 ns in
 * process), summed over all of its text, each SELECT's and each statement's:
 *
 * - each word (a name, a function or a keyword), literal and operator is
 *   one unit, an `IN (…)` list's elements one each;
 * - a string literal is one more for each {@link LITERAL_BYTES_PER_UNIT}
 *   bytes past its first {@link FREE_LITERAL_BYTES}: a column the engine
 *   copies it into, or a function it is read by, costs per byte on every
 *   row;
 * - so is each string a `subst()`, `upper()`, `lower()` or `joinstr()` call
 *   can build, a value read from the ledger counted as `VALUE_BYTES`
 *   (`string-output.ts`, w31-routine/386): the engine builds it on every row, and
 *   `subst('', '<4,096 × x>', '<4,096 × y>')` builds 16 MB;
 * - each column a SELECT builds, a `*` counting as the columns of the table
 *   or `FROM (SELECT …)` it reads, and each `GROUP BY` and `ORDER BY` key, is
 *   {@link VALUE_UNITS} more: the engine keeps it on each row it answers.
 *
 * A subquery's rows are at most those of the table under it, so the sum
 * times that table's rows bounds the query's work. A query of at most
 * {@link ANY_LEDGER_ROW_WORK} units is answered over any ledger: its cost
 * grows with the ledger alone, as `SELECT *`'s does. Past that, its units
 * times the rows of the ledger's largest table may not pass
 * {@link MAX_QUERY_WORK}. Only the worker knows the rows, so it checks each
 * text it hands the engine (`queryAsStock`); the request thread does not.
 */

/**
 * What a column or key costs on each row beyond the words that spell it: a
 * date column costs the engine about 500 ns on each row of a wide query
 * (1,048 of them over 2,000 postings took 1 s), eight `IN (…)` elements.
 */
export const VALUE_UNITS = 8;

/**
 * The bytes of a string literal that cost no more than a short one: a
 * comparison reads it at the cost of any other element, and a column of it
 * costs about one unit for each {@link LITERAL_BYTES_PER_UNIT} bytes (2 to
 * 7 ns a byte on each row). Account names, payees and patterns fit.
 */
const FREE_LITERAL_BYTES = 64;
const LITERAL_BYTES_PER_UNIT = 16;

/**
 * Units on each row a query may do over a ledger of any size: about four
 * times the 252 of `SELECT * FROM #postings`, so such a query costs at most
 * about four times what `SELECT *` costs over the same ledger. The queries
 * people and agents write do a few dozen units. An `IN (…)` list of 200
 * accounts or dates does 213, the widest query in the BQL oracle corpus,
 * `SELECT count(*) FROM (SELECT * FROM (SELECT * FROM #postings))`, 515, and
 * three `SELECT *` nested 754.
 */
export const ANY_LEDGER_ROW_WORK = 1024;

/**
 * Most units a query may do over a ledger past {@link ANY_LEDGER_ROW_WORK}:
 * its units on each row times the rows of the ledger's largest table. At the
 * limit `IN ('x', …(52,000))` over 322 postings answers in about 1.6 s in
 * process, and a query of columns alone keeps about w31-routine/384's bound of
 * 2,097,152 values: 1,864 dates on each of 1,000 postings answer in 0.7 s,
 * as many positions in 1.3 s.
 */
export const MAX_QUERY_WORK = 16_777_216;

/**
 * A query's units on each row: its words and literals, the strings its calls
 * build, and its values.
 */
type RowWork = {
  /** Its words, literals and operators, long literals by their bytes. */
  terms: number;
  /** The strings its calls build, by their bytes as long literals. */
  built: number;
  /** The columns and keys its SELECTs build, a `*` as its columns. */
  values: number;
  /** `terms`, `built`, and {@link VALUE_UNITS} for each value. */
  work: number;
};

const NONE: RowWork = { terms: 0, built: 0, values: 0, work: 0 };

/**
 * The units `query` does on each row it reads. None for a text with an
 * unterminated literal, a syntax error the engine reports before it reads a
 * row.
 */
export function rowWork(query: string): RowWork {
  const tokens = tokenize(query);
  if (tokens === undefined) return NONE;
  const significant = tokens.filter((token) => token.kind !== "space");
  const terms = termsOf(significant);
  let built = 0;
  if (buildsStrings(query)) {
    for (const bytes of stringCalls(significant).outputs) {
      built = capped(built + bytesPast(bytes - FREE_LITERAL_BYTES));
    }
  }
  let values = 0;
  for (const { columns, keys } of selectWidths(significant)) {
    values = capped(values + columns + keys);
  }
  return {
    terms,
    built,
    values,
    work: capped(terms + built + VALUE_UNITS * values),
  };
}

/** One unit for each {@link LITERAL_BYTES_PER_UNIT} of `past` bytes. */
function bytesPast(past: number): number {
  return Math.max(0, Math.ceil(past / LITERAL_BYTES_PER_UNIT));
}

/** Parentheses, commas and the marks inside a name: the engine reads none. */
const PUNCTUATION: ReadonlySet<string> = new Set([
  "(",
  ")",
  ",",
  ".",
  "#",
  ";",
]);

function termsOf(significant: Token[]): number {
  let terms = 0;
  for (let at = 0; at < significant.length; at += 1) {
    const { kind, text } = significant[at] as Token;
    if (kind === "string") {
      terms += 1 + bytesPast(Buffer.byteLength(text) - FREE_LITERAL_BYTES);
    } else if (kind === "word" || !PUNCTUATION.has(text)) {
      terms += 1;
      at += dateRest(significant, at);
    }
  }
  return terms;
}

/** A date literal's year, then the four tokens of its `-MM-DD`. */
const DATE_SHAPE = [/^\d{4}$/, /^-$/, /^\d{2}$/, /^-$/, /^\d{2}$/];

/** The four tokens after a date literal's year (`-MM-DD`), else none. */
function dateRest(significant: Token[], at: number): number {
  for (let i = 0; i < DATE_SHAPE.length; i += 1) {
    const token = significant[at + i];
    if (
      token === undefined ||
      DATE_SHAPE[i]?.test(token.text) !== true ||
      (i > 0 && token.start !== significant[at + i - 1]?.end)
    ) {
      return 0;
    }
  }
  return DATE_SHAPE.length - 1;
}

/**
 * The user-facing refusal of a query that does too much work over the
 * `rows` of the ledger's largest table, read only for a query past
 * {@link ANY_LEDGER_ROW_WORK}.
 */
export function rowWorkRefusal(
  query: string,
  rows: () => number,
): string | undefined {
  // Each unit of a word, literal or operator takes a character at least,
  // and without a `*` each SELECT builds its commas and one for each of its
  // three lists at most (a list written twice is a syntax error the engine
  // reports before it reads a row): a query that short, and with no call
  // that builds a string, is not parsed.
  if (
    !query.includes("*") &&
    query.length + VALUE_UNITS * (countOf(query, ",") + 3 * selects(query)) <=
      ANY_LEDGER_ROW_WORK &&
    !buildsStrings(query)
  ) {
    return undefined;
  }
  const { terms, built, values, work } = rowWork(query);
  if (work <= ANY_LEDGER_ROW_WORK) return undefined;
  const n = rows();
  const total = capped(work * n);
  if (total <= MAX_QUERY_WORK) return undefined;
  const strings =
    built === 0
      ? ""
      : `, each string a subst(), upper(), lower() or joinstr() call can build one more for each ${LITERAL_BYTES_PER_UNIT} bytes past its first ${FREE_LITERAL_BYTES}, a value read from the ledger counted as ${VALUE_BYTES} bytes (${count(built)} units here)`;
  return `Query refused: it does ${count(work)} units of work on each row it reads, and this ledger's tables hold up to ${count(n)} rows: ${count(total)} units, more than the limit of ${count(MAX_QUERY_WORK)}. Each word, literal and operator is a unit, each element of an IN (…) list included and a string literal one more for each ${LITERAL_BYTES_PER_UNIT} bytes past its first ${FREE_LITERAL_BYTES} (${count(terms)} units here)${strings}, and each column and GROUP BY or ORDER BY key its SELECTs build is ${VALUE_UNITS} more, a * building the columns of the table or FROM (SELECT …) it reads (${count(VALUE_UNITS * values)} units here). ${HINT}`;
}

/** {@link rowWorkRefusal} as the query error the engine path returns. */
export function rowWorkError(
  query: string,
  rows: () => number,
): QueryResult | undefined {
  const message = rowWorkRefusal(query, rows);
  if (message === undefined) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint: HINT,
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

const HINT = `Shorten its IN (…) lists, literals and expressions, or build fewer columns and keys (${count(ANY_LEDGER_ROW_WORK)} units or fewer run over any ledger), or split it across queries.`;

/** How many SELECTs `query` can hold at most: each spells the word. */
function selects(query: string): number {
  return query.match(/select/gi)?.length ?? 0;
}

function count(n: number): string {
  return n.toLocaleString("en-US");
}
