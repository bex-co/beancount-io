import type { QueryResult } from "@rustledger/wasm";
import { type ArgSpan, callSpans, unwrappedSpan } from "./bql-call-args";
import { applyEdits, type Edit } from "./bql-select-scopes";
import { readsAmountOrPosition } from "./stock-group-keys";

/**
 * BQL `getprice()` and `convert()` read a NULL date as stock reads it
 * (w31-routine/643).
 *
 * A date that reads NULL on some rows is ordinary BQL: `cost_date` on every
 * posting held without a cost, `close_date(account)` on every account still
 * open. Stock beanquery 0.2.0 answers NULL for any function given a NULL
 * argument. rustledger reads a NULL third argument of `GETPRICE` as
 * today and of `CONVERT` as no date, so both answer the latest price, a
 * figure that looks historical (0.25 keeps this on purpose).
 *
 * So each call whose date can read NULL runs as `possign(<call>,
 * str(<date>))`. `str()` of a NULL is NULL, and the engine's `possign()`
 * answers NULL for a NULL account and keeps a number or an amount as it is
 * for any other text, since the text of a date names no account type. That
 * is every `getprice()`, which reads a number, and a `convert()` of an
 * amount or a position, which reads an amount: a row with a NULL date reads
 * NULL in every clause and inside aggregates. The engine's query path runs
 * this on the text it hands the engine and on the text it runs again when
 * that fails, and the column names come from the query as written.
 *
 * `possign()` refuses an inventory the engine holds in more than one
 * currency, so a `convert()` of anything else (`sum(position)`, `balance`, a
 * subquery's column) is checked once the query has answered instead
 * ({@link nullPriceDateError}), as is a date past the copy budget below.
 *
 * A date that cannot read NULL stays as written: a date literal, `today()`,
 * the `date` column (`entry.date`), and `min`, `max`, `first` or `last` of
 * one. `date` counts only in a query with one SELECT and no `AS date`, where
 * it names no subquery column or alias. The BQL oracle pins the answers
 * against stock (`scripts/bql-oracle/`, `source: w31-routine/643`), and
 * `verify:rustledger` fails once the raw engine answers NULL itself: this can
 * go then.
 */
export function withStockNullPriceDates(query: string): string {
  const { wraps } = planOf(query);
  return applyEdits(query, wraps);
}

/**
 * The refusal of a query whose `convert()` (or `getprice()`) date this file
 * leaves to the engine reads NULL on a row the query converts, or undefined
 * (w31-routine/643).
 *
 * After the query has answered, it runs again with each such date inside
 * `date(coalesce(<date>, '…'))`, the same day on every other row, where the
 * engine refuses the text a NULL reads as (`date_add()` of a NULL is NULL
 * since 0.25, w6/m14). Nothing else changed, so a refusal there is a NULL
 * date the answer converted at the latest price. Filtering those rows out
 * first (`WHERE close_date(account) IS NOT NULL`) lets the query answer. The
 * engine evaluates every operand of `AND` and `OR`, so a filter in the same
 * `WHERE` or `HAVING` as the call does not.
 */
export function nullPriceDateError(
  query: string,
  run: (text: string) => QueryResult,
): QueryResult | undefined {
  const { checks } = planOf(query);
  if (checks.length === 0) return undefined;
  const edits: Edit[] = checks.flatMap(({ date }) => [
    { start: date.start, end: date.start, text: "date(coalesce(" },
    { start: date.end, end: date.end, text: `, '${NULL_DATE}'))` },
  ]);
  let probed: QueryResult;
  try {
    probed = run(applyEdits(query, edits));
  } catch {
    return undefined;
  }
  const failure = probed.errors.find((error) => error.severity === "error");
  if (failure === undefined || !failure.message.includes(NULL_DATE)) {
    return undefined;
  }
  return refusal(
    checks.map(({ name, date }) => ({
      name,
      text: query.slice(date.start, date.end),
    })),
  );
}

/** What a NULL date reads as in the check, which the engine's refusal of it quotes. */
const NULL_DATE = "NULL price date";

/**
 * The longest date this copies into `str(…)`, and the most text the copies
 * add in one query: past either, a call is checked after the query instead,
 * so the rewrite stays linear in the query.
 */
const MAX_DATE = 1024;
const MAX_ADDED = 65_536;

/**
 * The longest `convert()` argument typed, and the most text typed in one
 * query (each typing reads the argument's nested calls again).
 */
const MAX_TYPED_ARGUMENT = 1024;
const MAX_TYPED = 262_144;

const PRICE_CALL = /(?<![\w.$])(?:getprice|convert)\s*\(/i;
const SELECT_WORD = /(?<![\w.$])select(?![\w$])/gi;
const DATE_ALIAS = /(?<![\w.$])as\s+(?:date|"date")(?![\w$])/i;
const DATE_LITERAL = /^\d{4}-\d{2}-\d{2}$/;
const TODAY = /^today\s*\(\s*\)$/i;
const DATE_COLUMN = /^(?:entry\s*\.\s*)?date$/i;
const PICK = /^(?:min|max|first|last)\s*\([\s\S]*\)$/i;

type Check = { name: "getprice" | "convert"; date: ArgSpan };

/** The calls run inside `possign()`, and the dates checked after the query. */
function planOf(query: string): { wraps: Edit[]; checks: Check[] } {
  const wraps: Edit[] = [];
  const checks: Check[] = [];
  if (!PRICE_CALL.test(query)) return { wraps, checks };
  const scopes = query.match(SELECT_WORD)?.length ?? 0;
  const dateIsColumn = scopes <= 1 && !DATE_ALIAS.test(query);
  let added = 0;
  let typed = 0;
  const copies = (date: ArgSpan) => {
    const length = date.end - date.start;
    if (length > MAX_DATE || added + length > MAX_ADDED) return false;
    added += length;
    return true;
  };
  for (const name of ["getprice", "convert"] as const) {
    for (const { start, args } of callSpans(query, name)) {
      if (args.length !== 3) continue;
      const [value, , written] = args as [ArgSpan, ArgSpan, ArgSpan];
      const date = trimmed(query, written);
      if (date.end === date.start || neverNull(query, date, dateIsColumn)) {
        continue;
      }
      let reads = name === "getprice";
      if (!reads && scopes <= 1) {
        const operand = trimmed(query, value);
        const length = operand.end - operand.start;
        if (length <= MAX_TYPED_ARGUMENT && typed + length <= MAX_TYPED) {
          typed += length;
          reads = readsAmountOrPosition(
            query.slice(operand.start, operand.end),
          );
        }
      }
      // Insertions only: a call nested in another's arguments opens after
      // it and closes before it, so the pairs stay balanced in any order.
      if (reads && copies(date)) {
        const end = written.end + 1;
        wraps.push(
          { start, end: start, text: "possign(" },
          {
            start: end,
            end,
            text: `, str(${query.slice(date.start, date.end)}))`,
          },
        );
      } else {
        checks.push({ name, date });
      }
    }
  }
  return { wraps, checks };
}

/** Whether the date `span` holds can never read NULL. */
function neverNull(
  query: string,
  span: ArgSpan,
  dateIsColumn: boolean,
  depth = 0,
): boolean {
  if (span.end - span.start > MAX_DATE || depth > 4) return false;
  const inner = unwrappedSpan(query, span);
  const text = query.slice(inner.start, inner.end);
  if (DATE_LITERAL.test(text) || TODAY.test(text)) return true;
  if (DATE_COLUMN.test(text)) return dateIsColumn;
  const picked = pickedOf(text);
  return (
    picked !== undefined &&
    neverNull(
      query,
      { start: inner.start + picked.start, end: inner.start + picked.end },
      dateIsColumn,
      depth + 1,
    )
  );
}

/**
 * Where the argument of a whole `min(…)`, `max(…)`, `first(…)` or `last(…)`
 * sits in `text`, or undefined when `text` is not one such call.
 */
function pickedOf(text: string): ArgSpan | undefined {
  if (!PICK.test(text)) return undefined;
  const start = text.indexOf("(") + 1;
  let depth = 0;
  for (let at = start; at < text.length - 1; at += 1) {
    if (text[at] === "(") depth += 1;
    else if (text[at] === ")" && --depth < 0) return undefined;
  }
  return depth === 0 ? { start, end: text.length - 1 } : undefined;
}

/** `span` without the spaces around it. */
function trimmed(query: string, { start, end }: ArgSpan): ArgSpan {
  let lo = start;
  let hi = end;
  while (lo < hi && /\s/.test(query[lo] as string)) lo += 1;
  while (hi > lo && /\s/.test(query[hi - 1] as string)) hi -= 1;
  return { start: lo, end: hi };
}

/** The longest date text a refusal quotes. */
const QUOTED = 80;

function refusal(dates: { name: string; text: string }[]): QueryResult {
  const texts = [
    ...new Set(dates.map(({ text }) => text.replace(/\s+/g, " "))),
  ];
  const names = [...new Set(dates.map(({ name }) => `${name}()`))].join(
    " and ",
  );
  const quoted = texts
    .slice(0, 3)
    .map((text) =>
      text.length > QUOTED ? `${text.slice(0, QUOTED - 1)}…` : text,
    );
  const named = `${quoted.join(", ")}${texts.length > 3 ? ", …" : ""}`;
  const first = texts[0] as string;
  const picked = pickedOf(first);
  const filter =
    first.length > QUOTED
      ? "<date>"
      : picked === undefined
        ? first
        : first.slice(picked.start, picked.end).trim();
  const message = `A date given to ${names} reads NULL on a row it converts (${named}). Stock beanquery answers NULL there, and this query engine would answer the latest price, so the query is refused. Drop those rows first (WHERE ${filter} IS NOT NULL), or pass a date that is never NULL, such as date or max(date).`;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint: `Add WHERE ${filter} IS NOT NULL.`,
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
