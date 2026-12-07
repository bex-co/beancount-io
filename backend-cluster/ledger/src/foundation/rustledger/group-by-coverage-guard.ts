import type { QueryResult } from "@rustledger/wasm";
import { blankBlockComments, blankStringLiterals } from "./bql-guard-scans";
import { itemSpans, keyLists } from "./bql-key-lists";
import { splitTopLevel } from "./mixed-comparison-guard";

/**
 * Bare non-grouped columns under `GROUP BY` (w23-routine/131).
 *
 * rustledger 0.24.0 answers `SELECT account, date … GROUP BY account` with
 * each group's first-row date — silently arbitrary (the group's postings
 * span many dates) — while stock beanquery refuses (`all non-aggregates
 * must be covered by GROUP-BY clause`). The pick is row-consistent and
 * stable under ORDER BY / HAVING, so the arbitrary value propagates
 * through the whole query. When the query succeeds, return an error naming
 * the uncovered columns and the explicit `first()` spelling (which exists on
 * both sides and is byte-identical to the pick).
 *
 * The guard fires ONLY on proven bare-column violations, and abstains
 * everywhere else — a false negative keeps the status quo, never refuses
 * a working query:
 *
 * - Single query level only: subqueries without their own GROUP BY are
 *   stripped first (positions preserved), and anything still holding two
 *   SELECTs — nested grouping — abstains.
 * - Only bare-column items can fire (single identifier, optionally
 *   dotted, after AS-alias and DISTINCT/ALL stripping). Aggregates
 *   (`count`, `sum`, `min`, `max`, `first`, `last` — the complete stock
 *   0.2.0 inventory, read from its `EvalAggregator` subclasses),
 *   constants, and every other expression shape abstain. In particular
 *   `length(account)` stays working: deterministic and benign.
 * - A bare item is covered by a textual key, an alias it defines that a
 *   key names, or an ordinal resolving to its position (dotted names
 *   match liberally on either side). Constants, ORDER BY, HAVING, and
 *   `*` are unchecked even though stock is stricter there: constants
 *   and key filters are harmless, ORDER BY picks are deterministic, and
 *   the engine already refuses bare HAVING refs, stars, and bad
 *   ordinals loudly (all verified live).
 *
 * Remove once the engine validates GROUP-BY coverage; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const AGGREGATES = ["count", "sum", "min", "max", "first", "last"] as const;
const GROUP_BY = /\bgroup\s+by\b/i;
const LIST_END_WORD = /^(?:having|order\s+by|pivot\s+by|limit|offset)\b/i;
const SELECT_SPAN =
  /\bselect\b([\s\S]*?)(?:\bfrom\b|\bwhere\b|\bgroup\s+by\b|\bhaving\b|\border\s+by\b|\blimit\b|\boffset\b|;|$)/i;
const PLAIN_PARENS = /\([^()]*\)/g;
const BARE_COLUMN = /^(?:[A-Za-z_]\w*\.)?[A-Za-z_]\w*$/;
const CONSTANT = /^(?:\d+(?:\.\d+)?|''|null|true|false)$/i;

/** The query error for uncovered bare GROUP-BY columns, or `undefined`. */
export function groupByCoverageError(query: string): QueryResult | undefined {
  // Literals and block comments may narrate grouping queries.
  const unquoted = blankStringLiterals(blankBlockComments(query));
  if (!GROUP_BY.test(unquoted)) return undefined;
  // Subqueries without their own grouping cannot hold a violation;
  // grouped ones keep the query multi-level, which abstains below.
  let stripped = unquoted;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = stripped.replace(PLAIN_PARENS, (group) =>
      /\bselect\b/i.test(group) && !GROUP_BY.test(group) ? "" : group,
    );
    if (next === stripped) break;
    stripped = next;
  }
  if ((stripped.match(/\bselect\b/gi) ?? []).length !== 1) return undefined;
  const items = splitTopLevel(SELECT_SPAN.exec(stripped)?.[1] ?? "").map(
    (item, index) =>
      index === 0 ? item.replace(/^(?:distinct|all)\s+/i, "") : item,
  );
  const bare = items.flatMap((item, index) =>
    isBareColumn(item) ? [{ item, index, names: namesOf(item) }] : [],
  );
  if (bare.length === 0) return undefined;
  let longest = 0;
  for (const { names } of bare) {
    for (const name of names) longest = Math.max(longest, name.length);
  }
  const keys = groupKeys(stripped, longest);
  const uncovered = bare
    .filter(
      ({ index, names }) =>
        !keys.ordinals.has(index) && ![...names].some((n) => keys.names.has(n)),
    )
    .map(({ item }) => item);
  if (uncovered.length === 0) return undefined;
  const exprs = uncovered.map((item) => splitAlias(item).expr);
  const names = exprs.map((expr) => `"${expr}"`).join(", ");
  const firsts = exprs.map((expr) => `first(${expr})`).join(", ");
  const plural = exprs.length > 1;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `Bare column${plural ? "s" : ""} ${names} ${plural ? "are" : "is"} not grouped and not aggregated: this query engine would silently report each group's first-row value. Add ${names} to GROUP BY, aggregate it, or name the pick explicitly with ${firsts}.`,
        code: null,
        phase: "query",
        hint: `Group by ${names}, aggregate it, or wrap it in first().`,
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
 * The GROUP BY key list starting at `from`: up to the first clause word
 * (HAVING/ORDER BY/PIVOT BY/LIMIT/OFFSET), `;`, or unbalanced `)` at paren
 * depth 0. Parens inside a key (`month(date)`) belong to the key, so a
 * function key never truncates the keys after it (w23-routine/189).
 */
const isSpace = (ch: string | undefined): boolean =>
  ch !== undefined && /\s/.test(ch);
const isDigit = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= "0" && ch <= "9";

/**
 * What the `GROUP BY` keys name: the item each numeral key picks (from 0),
 * and each other key's lowercased text and last dotted segment, which a
 * bare item is covered by when one of its own names is among them. Each
 * list is split at its top-level commas (`bql-key-lists.ts`), and a key is
 * read only as far as a numeral, or a name no longer than `longest`, the
 * longest a bare item has, could reach: a key that holds a nested list is
 * not read through (w31-routine/379).
 */
function groupKeys(
  text: string,
  longest: number,
): { ordinals: Set<number>; names: Set<string> } {
  const ordinals = new Set<number>();
  const names = new Set<string>();
  const clauses = [...text.matchAll(/\bgroup\s+by\b/gi)];
  const lists = keyLists(
    text,
    clauses.map((m) => (m.index as number) + m[0].length),
    LIST_END_WORD,
  );
  // The last `.` before each offset, for a key's last segment.
  const dots = new Int32Array(text.length + 1);
  let dot = -1;
  for (let at = 0; at <= text.length; at += 1) {
    dots[at] = dot;
    if (text[at] === ".") dot = at;
  }
  const trimmedEnds = new Map<number, number>();
  const read = new Set<number>();
  for (const list of lists) {
    for (const { start, end, comma } of itemSpans(list)) {
      if (comma !== undefined) {
        if (read.has(comma)) break;
        read.add(comma);
      }
      let from = start;
      while (from < end && isSpace(text[from])) from += 1;
      if (from === end) continue;
      let to = trimmedEnds.get(end);
      if (to === undefined) {
        to = end;
        while (isSpace(text[to - 1])) to -= 1;
        trimmedEnds.set(end, to);
      }
      let digits = from;
      while (digits < to && isDigit(text[digits])) digits += 1;
      if (digits === to) {
        ordinals.add(Number.parseInt(text.slice(from, to), 10) - 1);
        continue;
      }
      if (to - from <= longest) names.add(text.slice(from, to).toLowerCase());
      const segment = Math.max(from, (dots[to] as number) + 1);
      if (to - segment <= longest) {
        names.add(text.slice(segment, to).toLowerCase());
      }
    }
  }
  return { ordinals, names };
}

function splitAlias(item: string): { expr: string; alias: string } {
  const m = asAlias(item);
  return m
    ? { expr: m.expr.trim(), alias: m.alias }
    : { expr: item.trim(), alias: "" };
}

const isWord = (ch: string | undefined): boolean =>
  ch !== undefined && /\w/.test(ch);

/**
 * What `/^(.*?)\s+as\s+([A-Za-z_]\w*)$/i` captures in `item`, read back
 * from its end: the alias is the word that ends it, after spaces, `AS` and
 * more spaces, and the expression is all before those, on one line. The
 * expression tries every space of the item and reads the spaces after each
 * one, so a long run of them costs time that grows with its square
 * (w31-routine/379).
 */
function asAlias(item: string): { expr: string; alias: string } | undefined {
  let alias = item.length;
  while (isWord(item[alias - 1])) alias -= 1;
  if (
    alias === item.length ||
    !/[A-Za-z_]/.test(item[alias] as string) ||
    !isSpace(item[alias - 1])
  ) {
    return undefined;
  }
  let as = alias;
  while (isSpace(item[as - 1])) as -= 1;
  if (as < 2 || !/^as$/i.test(item.slice(as - 2, as))) return undefined;
  let expr = as - 2;
  if (!isSpace(item[expr - 1])) return undefined;
  while (isSpace(item[expr - 1])) expr -= 1;
  const head = item.slice(0, expr);
  if (/[\n\r\u2028\u2029]/.test(head)) return undefined;
  return { expr: head, alias: item.slice(alias) };
}

/** Whether a select item is a bare column (only these can fire). */
function isBareColumn(item: string): boolean {
  const { expr } = splitAlias(item);
  if (
    new RegExp(`^(?:${AGGREGATES.join("|")})\\s*\\(`, "i").test(expr) ||
    CONSTANT.test(expr)
  ) {
    return false;
  }
  return BARE_COLUMN.test(expr);
}

/** Whether a bare item is covered by name, alias, or ordinal. */
/** The names a bare item is covered by: its own and its alias's. */
function namesOf(item: string): Set<string> {
  const { expr, alias } = splitAlias(item);
  return new Set(
    [expr, alias]
      .filter((n) => n !== "")
      .flatMap((n) => [n.toLowerCase(), lastSegment(n)]),
  );
}

function lastSegment(name: string): string {
  return (name.split(".").pop() as string).toLowerCase();
}
