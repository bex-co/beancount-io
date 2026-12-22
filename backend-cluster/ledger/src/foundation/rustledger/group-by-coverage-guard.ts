import type { QueryResult } from "@rustledger/wasm";
import { blankCommentsAndStrings, stripBlockComments } from "./bql-guard-scans";
import {
  lower,
  type Own,
  selectItems,
  selectScopes,
  textOf,
  unwrapped,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * Non-aggregate targets that read a non-grouped column under `GROUP BY`
 * (w23-routine/131, w31-routine/529, w31-routine/591, w31-routine/632).
 *
 * rustledger 0.24.0 answers `SELECT account, date … GROUP BY account` with
 * each group's first-row date — silently arbitrary (the group's postings
 * span many dates) — while stock beanquery refuses (`all non-aggregates
 * must be covered by GROUP-BY clause`). It evaluates any expression of such
 * a column on the same first row: `month(date)`, `abs(number)`, `-number`,
 * `str(date)`, and the `number` beside an aggregate in `sum(number) + number`
 * (stock: `mixed aggregates and non-aggregates are not allowed`). The pick is
 * row-consistent and stable under ORDER BY / HAVING, so the arbitrary value
 * propagates through the whole query. When the query succeeds, return an
 * error naming the uncovered targets and the explicit `first()` spelling
 * (which exists on both sides and is byte-identical to the pick).
 *
 * The guard fires ONLY on proven violations, and abstains everywhere else —
 * a false negative keeps the status quo, never refuses a working query:
 *
 * - Each `SELECT` scope (outer queries and subqueries alike) is checked
 *   independently against its own `SELECT` list and its own `GROUP BY`
 *   clause via `selectScopes`, so subqueries with inner parentheses or
 *   their own `GROUP BY` never mask uncovered columns in either scope.
 * - A target a key names (by ordinal or alias) is covered. So is a bare
 *   column (single identifier, optionally dotted, after AS-alias,
 *   DISTINCT/ALL, and balanced outer grouping parentheses stripping) that a
 *   bare-column key, or a target a key names, groups by.
 * - Any other target is read for its column references outside aggregate
 *   calls (`sum`, `count`, `min`, `max`, `avg`, `first`, `last`, the
 *   engine's seven): identifiers not followed by `(`, outside strings, and
 *   not `NULL`, `TRUE`, `FALSE` or an operator word. A call or parenthesized
 *   group that is itself a grouped expression (an expression key, or the
 *   expression of a target a key names) counts as grouped. It fires when a
 *   reference is not grouped. So `length(account)` under `GROUP BY account`,
 *   `year(date) + 1` under `GROUP BY year(date)` and `length(account) +
 *   count(*)` keep working, deterministic and benign, though stock refuses
 *   them; constants and aggregates of anything abstain.
 * - `GROUP BY` keys resolve as rustledger 0.24.0 evaluates them:
 *   - An unparenthesized integer ordinal (`1`, `2`, …) covers only that
 *     1-based `SELECT` item (`(1)` is the constant `1`, not ordinal 1).
 *   - An unparenthesized single identifier (`name`) binds to the last
 *     `SELECT` item declaring an explicit `AS name` alias when one exists —
 *     shadowing any bare column of the same name and any earlier duplicate
 *     `AS name` item — and otherwise covers the underlying column `name`.
 *   - A parenthesized identifier (`(col)`) or dotted name (`table.col`)
 *     never binds to an explicit `AS` alias in rustledger; it always covers
 *     the underlying column (dotted names match liberally on either side).
 *   - An alias never shadows a column inside a `SELECT` target, so
 *     `month(date)` beside `account AS date` reads the column `date`.
 * - Constants, ORDER BY, HAVING, and `*` are unchecked even though stock is
 *   stricter there: constants and key filters are harmless, ORDER BY picks
 *   are deterministic, and the engine already refuses bare HAVING refs,
 *   stars, and bad ordinals loudly (all verified live). A target with a
 *   window (`OVER`) abstains: the engine refuses windows beside `GROUP BY`.
 *
 * Remove once the engine validates GROUP-BY coverage; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const GROUP_BY = /\bgroup\s+by\b/i;
const IDENTIFIER = /^[A-Za-z_]\w*$/;
const CONSTANT_WORDS: ReadonlySet<string> = new Set(["null", "true", "false"]);
/** The engine's aggregate functions: what their arguments read is aggregated. */
const AGGREGATE_CALLS: ReadonlySet<string> = new Set([
  "avg",
  "count",
  "first",
  "last",
  "max",
  "min",
  "sum",
]);
/** Words an expression holds that never name a column. */
const OPERATOR_WORDS: ReadonlySet<string> = new Set([
  ...CONSTANT_WORDS,
  "all",
  "and",
  "as",
  "between",
  "case",
  "distinct",
  "else",
  "end",
  "in",
  "is",
  "like",
  "not",
  "or",
  "then",
  "when",
]);

/** The query error for uncovered GROUP-BY targets, or `undefined`. */
export function groupByCoverageError(query: string): QueryResult | undefined {
  if (!/\bgroup\b/i.test(query)) return undefined;
  // Literals and block comments may narrate grouping queries.
  const unquoted = blankCommentsAndStrings(query);
  if (!GROUP_BY.test(unquoted)) return undefined;
  // Strip only block comments before tokenizing so quoted aliases (`AS "date"`)
  // remain visible to `selectItems` / `aliasName` even on raw unnormalized SQL.
  const text = stripBlockComments(query);
  const tokens = tokenize(text);
  if (tokens === undefined) return undefined;
  const significant = tokens.filter((token) => token.kind !== "space");
  for (const { own } of selectScopes(significant)) {
    const keys = scopeGroupKeys(own);
    if (keys === undefined) continue;
    const uncovered = uncoveredTargets(own, keys, text);
    if (uncovered.length > 0) return refusal(uncovered);
  }
  return undefined;
}

/**
 * The raw comma-separated `GROUP BY` key token lists of one `SELECT` scope,
 * or `undefined` when this scope has no `GROUP BY` clause. Keys run to the
 * next clause (`HAVING`, `ORDER BY`, `PIVOT BY`, `LIMIT`), `OFFSET`, `;`, or
 * the end of the scope.
 */
function scopeGroupKeys(own: Own[]): Own[][] | undefined {
  const keys: Own[][] = [];
  let current: Own[] | undefined;
  for (let i = 0; i < own.length; i += 1) {
    const entry = own[i] as Own;
    if (entry.clause !== "group") {
      if (current !== undefined) {
        keys.push(current);
        current = undefined;
      }
      continue;
    }
    const word = entry.rel === 0 ? lower(entry.token) : "";
    const isGroupBy = word === "group" && lower(own[i + 1]?.token) === "by";
    if (current === undefined) {
      if (isGroupBy) {
        current = [];
        i += 1;
      }
      continue;
    }
    if (entry.rel === 0 && (entry.token.text === ";" || word === "offset")) {
      keys.push(current);
      current = undefined;
      continue;
    }
    if (isGroupBy) {
      keys.push(current);
      current = [];
      i += 1;
      continue;
    }
    if (entry.rel === 0 && entry.token.text === ",") {
      keys.push(current);
      current = [];
      continue;
    }
    current.push(entry);
  }
  if (current !== undefined) keys.push(current);
  return keys.length === 0 ? undefined : keys;
}

/** One target that reads a column no key groups by. */
type Uncovered = {
  /** The target as written. */
  name: string;
  bare: boolean;
  /** The non-grouped columns it reads outside an aggregate. */
  columns: string[];
  /** What to add to `GROUP BY` instead: the target, or a mixed one's columns. */
  groupable: string[];
  /** The target with its first-row pick spelled out. */
  pick: string;
};

/** What one grouped `SELECT` scope's keys group by. */
type Grouped = {
  /** Items a key names by ordinal or alias. */
  indices: Set<number>;
  /** Bare columns, full and last-segment names, lowercased. */
  columns: Set<string>;
  /** Span keys ({@link SpanKeys}) of grouped expressions. */
  exprs: Set<string>;
};

/** The uncovered targets of one grouped `SELECT` scope. */
function uncoveredTargets(own: Own[], rawKeys: Own[][], text: string) {
  const items = selectItems(own);
  // Explicit `AS` aliases take precedence over underlying column names for
  // unparenthesized single-identifier `GROUP BY` keys; duplicate aliases
  // resolve to the last declaring item (verified on both rustledger 0.24.0
  // and stock beanquery 0.2.0).
  const aliasTarget = new Map<string, number>();
  for (let index = 0; index < items.length; index += 1) {
    const alias = items[index]?.alias;
    if (alias !== undefined) aliasTarget.set(alias, index);
  }

  const grouped: Grouped = {
    indices: new Set(),
    columns: new Set(),
    exprs: new Set(),
  };
  const groupedExprs: Own[][] = [];
  for (const key of rawKeys) {
    if (key.length === 0) continue;
    // Only an unparenthesized integer is a 1-based SELECT ordinal; `(1)` is
    // the constant expression `1` in both stock beanquery and rustledger.
    if (key.length === 1 && /^\d+$/.test((key[0] as Own).token.text)) {
      grouped.indices.add(Number.parseInt((key[0] as Own).token.text, 10) - 1);
      continue;
    }
    const column = bareColumn(key);
    // Only an unparenthesized single identifier binds to an explicit `AS`
    // alias in rustledger 0.24.0; parenthesized `(col)` and dotted `table.col`
    // keys always resolve to the underlying column instead.
    const aliased =
      column !== undefined && key.length === 1
        ? aliasTarget.get(column.lastLower)
        : undefined;
    if (aliased !== undefined) grouped.indices.add(aliased);
    else groupedExprs.push(key);
  }
  // A target a key names groups by what it reads: `date AS d … GROUP BY d`
  // groups `month(date)` as `GROUP BY date` would.
  for (const index of grouped.indices) {
    const item = items[index];
    if (item !== undefined) groupedExprs.push(item.expr);
  }
  const spans = new SpanKeys();
  for (const expr of groupedExprs) {
    const column = bareColumn(expr);
    if (column !== undefined) {
      grouped.columns.add(column.fullLower);
      grouped.columns.add(column.lastLower);
    } else {
      const inner = unwrapped(expr);
      grouped.exprs.add(spans.of(inner, 0, inner.length));
    }
  }

  const uncovered: Uncovered[] = [];
  for (let index = 0; index < items.length; index += 1) {
    if (grouped.indices.has(index)) continue;
    const item = items[index] as (typeof items)[number];
    const column = bareColumn(item.expr);
    if (column !== undefined) {
      if (!groups(grouped, column)) {
        uncovered.push({
          name: column.display,
          bare: true,
          columns: [column.display],
          groupable: [column.display],
          pick: `first(${column.display})`,
        });
      }
      continue;
    }
    const target = ungroupedTarget(item.expr, grouped, spans, text);
    if (target !== undefined) uncovered.push(target);
  }
  return uncovered;
}

/** Whether a key groups the column `column` names. */
function groups(grouped: Grouped, column: BareColumn): boolean {
  return (
    grouped.columns.has(column.fullLower) ||
    grouped.columns.has(column.lastLower)
  );
}

type Read = BareColumn & { start: number; end: number };

/**
 * The non-bare target `expr` when it reads a column no key groups by outside
 * an aggregate, or `undefined`. Abstains on what it cannot read: unbalanced
 * parentheses and windows.
 */
function ungroupedTarget(
  expr: Own[],
  grouped: Grouped,
  spans: SpanKeys,
  text: string,
): Uncovered | undefined {
  const inner = unwrapped(expr);
  const n = inner.length;
  if (n === 0 || grouped.exprs.has(spans.of(inner, 0, n))) return undefined;
  const close = closingParens(inner);
  if (close === undefined) return undefined;
  const reads: Read[] = [];
  let aggregated = false;
  for (let at = 0; at < n;) {
    const { token } = inner[at] as Own;
    const word = lower(token);
    if (word === "over") return undefined;
    if (token.text === "(") {
      const end = close[at] as number;
      if (grouped.exprs.has(spans.of(inner, at + 1, end))) at = end + 1;
      else at += 1;
      continue;
    }
    const isCall =
      word !== "" &&
      !OPERATOR_WORDS.has(word) &&
      inner[at + 1]?.token.text === "(";
    if (isCall) {
      const end = close[at + 1] as number;
      if (AGGREGATE_CALLS.has(word)) {
        aggregated = true;
        at = end + 1;
      } else if (grouped.exprs.has(spans.of(inner, at, end + 1))) {
        at = end + 1;
      } else {
        at += 2;
      }
      continue;
    }
    const read = columnRead(inner, at);
    if (read === undefined) {
      at += 1;
      continue;
    }
    if (!groups(grouped, read)) reads.push(read);
    at += read.display.includes(".") ? 3 : 1;
  }
  if (reads.length === 0) return undefined;
  const first = (inner[0] as Own).token.start;
  const written = text.slice(first, (inner[n - 1] as Own).token.end);
  const name = textOf(text, expr);
  const columns = [...new Set(reads.map((read) => read.display))];
  if (!aggregated) {
    return {
      name,
      bare: false,
      columns,
      groupable: [name],
      pick: `first(${written})`,
    };
  }
  // Beside an aggregate, only the column itself can take `first()`.
  let pick = "";
  let copied = 0;
  for (const read of reads) {
    pick += `${written.slice(copied, read.start - first)}first(${read.display})`;
    copied = read.end - first;
  }
  pick += written.slice(copied);
  return { name, bare: false, columns, groupable: columns, pick };
}

/** The column reference that starts at `inner[at]`, or `undefined`. */
function columnRead(inner: Own[], at: number): Read | undefined {
  const token = (inner[at] as Own).token;
  if (token.kind !== "word" || !IDENTIFIER.test(token.text)) return undefined;
  const before = inner[at - 1]?.token.text;
  if (before === "." || before === "#") return undefined;
  const low = token.text.toLowerCase();
  if (OPERATOR_WORDS.has(low)) return undefined;
  const dot = inner[at + 1]?.token;
  const col = inner[at + 2]?.token;
  if (dot?.text === "." && col !== undefined) {
    // A member read: `entry.date`, `t.account`, never a method call.
    if (col.kind !== "word" || !IDENTIFIER.test(col.text)) return undefined;
    if (inner[at + 3]?.token.text === "(") return undefined;
    const display = `${token.text}.${col.text}`;
    return {
      display,
      fullLower: display.toLowerCase(),
      lastLower: col.text.toLowerCase(),
      start: token.start,
      end: col.end,
    };
  }
  return {
    display: token.text,
    fullLower: low,
    lastLower: low,
    start: token.start,
    end: token.end,
  };
}

/** Each `(`'s matching `)` index in `inner`, or `undefined` if unbalanced. */
function closingParens(inner: Own[]): number[] | undefined {
  const close: number[] = [];
  const open: number[] = [];
  for (let at = 0; at < inner.length; at += 1) {
    const { text } = (inner[at] as Own).token;
    if (text === "(") open.push(at);
    else if (text === ")") {
      const start = open.pop();
      if (start === undefined) return undefined;
      close[start] = at;
    }
  }
  return open.length === 0 ? close : undefined;
}

/** Primes below 2^26, so a product of two residues stays an exact double. */
const MODULI = [67_108_859, 67_108_837] as const;
const BASES = [1_000_003, 999_983] as const;

/**
 * A key for any token span, the same for spans that are the same tokens
 * (words compared case-insensitively), in time that grows with the tokens
 * read once each: a polynomial hash over interned tokens, by prefix. Two
 * spans that collide read as one grouped expression, which can only keep a
 * query working (a false negative), never refuse one.
 */
class SpanKeys {
  private readonly ids = new Map<string, number>();
  private readonly prefixes = new WeakMap<Own[], Float64Array[]>();
  private readonly powers: number[][] = [[1], [1]];

  /** The key of `inner[start..end)`. */
  of(inner: Own[], start: number, end: number): string {
    const [a, b] = this.prefixesOf(inner) as [Float64Array, Float64Array];
    const length = end - start;
    return `${length}:${this.span(0, a, start, end)}:${this.span(1, b, start, end)}`;
  }

  private span(hash: 0 | 1, prefix: Float64Array, start: number, end: number) {
    const modulus = MODULI[hash] as number;
    const power = this.power(hash, end - start);
    const shifted = ((prefix[start] as number) * power) % modulus;
    return ((prefix[end] as number) - shifted + modulus) % modulus;
  }

  private power(hash: 0 | 1, length: number): number {
    const powers = this.powers[hash] as number[];
    const modulus = MODULI[hash] as number;
    const base = BASES[hash] as number;
    while (powers.length <= length) {
      powers.push(((powers[powers.length - 1] as number) * base) % modulus);
    }
    return powers[length] as number;
  }

  private prefixesOf(inner: Own[]): Float64Array[] {
    const known = this.prefixes.get(inner);
    if (known !== undefined) return known;
    const made = [0, 1].map((hash) => {
      const modulus = MODULI[hash] as number;
      const base = BASES[hash] as number;
      const prefix = new Float64Array(inner.length + 1);
      for (let at = 0; at < inner.length; at += 1) {
        const id = this.id((inner[at] as Own).token);
        prefix[at + 1] =
          ((((prefix[at] as number) * base) % modulus) + id) % modulus;
      }
      return prefix;
    });
    this.prefixes.set(inner, made);
    return made;
  }

  private id(token: Own["token"]): number {
    const text = token.kind === "word" ? token.text.toLowerCase() : token.text;
    let id = this.ids.get(text);
    if (id === undefined) {
      id = this.ids.size + 1;
      this.ids.set(text, id);
    }
    return id;
  }
}

type BareColumn = { display: string; fullLower: string; lastLower: string };

/**
 * If `expr` (after unwrapping balanced outer grouping parentheses) is a bare
 * column reference (`col` or `table.col`, excluding `NULL`/`TRUE`/`FALSE`),
 * returns its display spelling and lowercased full and last-segment names.
 */
function bareColumn(expr: Own[]): BareColumn | undefined {
  const inner = unwrapped(expr);
  if (inner.length === 1) {
    const token = (inner[0] as Own).token;
    if (token.kind !== "word" || !IDENTIFIER.test(token.text)) return undefined;
    const low = token.text.toLowerCase();
    if (CONSTANT_WORDS.has(low)) return undefined;
    return { display: token.text, fullLower: low, lastLower: low };
  }
  if (inner.length === 3) {
    const table = (inner[0] as Own).token;
    const dot = (inner[1] as Own).token;
    const col = (inner[2] as Own).token;
    if (
      table.kind !== "word" ||
      !IDENTIFIER.test(table.text) ||
      dot.text !== "." ||
      col.kind !== "word" ||
      !IDENTIFIER.test(col.text)
    ) {
      return undefined;
    }
    const display = `${table.text}.${col.text}`;
    return {
      display,
      fullLower: display.toLowerCase(),
      lastLower: col.text.toLowerCase(),
    };
  }
  return undefined;
}

function refusal(uncovered: Uncovered[]): QueryResult {
  const quoted = (names: string[]) =>
    names.map((name) => `"${name}"`).join(", ");
  const plural = uncovered.length > 1;
  const names = quoted(uncovered.map((target) => target.name));
  const firsts = uncovered.map((target) => target.pick).join(", ");
  let message: string;
  let hint: string;
  if (uncovered.every((target) => target.bare)) {
    message = `Bare column${plural ? "s" : ""} ${names} ${plural ? "are" : "is"} not grouped and not aggregated: this query engine would silently report each group's first-row value. Add ${names} to GROUP BY, aggregate it, or name the pick explicitly with ${firsts}.`;
    hint = `Group by ${names}, aggregate it, or wrap it in first().`;
  } else {
    const columns = [...new Set(uncovered.flatMap((target) => target.columns))];
    const groupable = quoted([
      ...new Set(uncovered.flatMap((target) => target.groupable)),
    ]);
    const many = columns.length > 1;
    message = `Target${plural ? "s" : ""} ${names} read${plural ? "" : "s"} column${many ? "s" : ""} ${quoted(columns)}, which ${many ? "are" : "is"} not grouped and not aggregated: this query engine would silently report each group's first-row value. Add ${groupable} to GROUP BY, aggregate ${many ? "them" : "it"}, or name the pick explicitly with ${firsts}.`;
    hint = `Group by ${groupable}, aggregate ${many ? "them" : "it"}, or wrap ${many ? "them" : "it"} in first().`;
  }
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint,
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
