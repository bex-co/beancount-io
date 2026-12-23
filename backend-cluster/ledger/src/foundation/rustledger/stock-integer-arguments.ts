import { type ArgSpan, callSpans, unwrappedSpan } from "./bql-call-args";
import { applyEdits, type Edit } from "./bql-select-scopes";

/**
 * BQL `substr()`, `round()` and `root()` with the integer arguments stock
 * reads (w31-routine/641).
 *
 * Stock beanquery 0.2.0 types integer `+`, `-`, `*` and an integer `sum()`
 * as `int`, so `substr(narration, 0, length(narration) - 3)` cuts a suffix
 * and `root(account, year(date) - 2014)` counts components. rustledger
 * 0.24.0 does that arithmetic in exact decimals (w23-routine/215), and its
 * `SUBSTR`, `ROUND` and `ROOT` take only an integer value for a position, a
 * number of places or a count: a whole decimal there is a type error. So
 * each such argument that stock types as an integer and the engine computes
 * as a decimal runs inside `int(…)`, which reads the same whole number. A
 * literal, a negated literal, an integer column (`year`, `month`, `day`,
 * `lineno`), `length()` and the engine's other integer functions are
 * integers on both sides and stay as written. An argument stock types as a
 * decimal (`round(number, number)`, `4 / 2`), or one this scan cannot type
 * (a subquery's column, a metadata value), is left for the engine to refuse,
 * and the refusal names `int(…)` (`ledger-shell-service.ts`).
 *
 * Stock's `root(x, n)` is `':'.join(x.split(':')[:n])`, so a negative count
 * drops that many components from the end, and reads `''` once it has
 * dropped them all. The engine refuses any negative count. A literal one
 * from -1 to -{@link MAX_DROPPED} runs as that many of the engine's own
 * `parent()` calls under `coalesce(…, grep('^', x))`. The engine's `parent()`
 * drops the last component of a text with a `:` in it, as stock's split
 * does (`A::B` reads `A:`, `:` reads `''`), and reads NULL for a text with
 * none, where the chain has dropped every component. `grep('^', x)` then
 * reads `''`, or NULL where `x` is NULL, as stock reads it. This runs after
 * the `parent()` rewrite (`parent-leaf-functions.ts`), so these calls stay
 * the engine's own, which cost nothing like a pattern on each row. A
 * computed negative count, or one past the limit, is left for the engine to
 * refuse, naming `parent()`.
 *
 * The engine's query path runs this on the text it hands the engine and on
 * the text it runs again when that fails, so an error never reads a refusal
 * stock would not give. The column names come from the query as written.
 * The BQL oracle pins every answer against stock (`scripts/bql-oracle/`,
 * `source: w31-routine/641`), and `verify:rustledger` fails once the raw
 * engine reads a whole decimal or a negative count itself: this can go then.
 */
export function withStockIntegerArguments(query: string): string {
  return withStockNegativeRoots(withIntegerPositions(query));
}

/** The most components a literal negative `root()` count drops here. */
export const MAX_DROPPED = 32;

/**
 * The longest argument this scan types, and the most text it types in one
 * query. A position is a short expression. One longer, or past the budget
 * (the arguments of calls nested in each other's), is left as written, so
 * the scan stays linear in the query.
 */
const MAX_TYPED_ARGUMENT = 1024;
const MAX_TYPED = 262_144;

/**
 * The most text the negative `root()` rewrite may add, and the most of its
 * calls it reads inside each other: each reads its text twice.
 */
const MAX_ADDED = 65_536;
const MAX_NESTED = 8;

/** The arguments each function reads only as an integer value. */
const INTEGER_PARAMETERS: ReadonlyArray<readonly [string, readonly number[]]> =
  [
    ["substr", [1, 2]],
    ["round", [1]],
    ["root", [1]],
  ];

/**
 * How stock and the engine read an expression: `int` an integer on both,
 * `decimal` an integer in stock and a whole decimal in the engine, `other`
 * anything stock does not type as an integer.
 */
type Kind = "int" | "decimal" | "other";

/** Stock's integer functions, each an integer in the engine too (probed live). */
const INTEGER_FUNCTIONS: ReadonlySet<string> = new Set([
  "count",
  "date_diff",
  "date_part",
  "day",
  "int",
  "length",
  "month",
  "year",
]);

/** Functions whose value has their first argument's type on both sides. */
const SAME_KIND_FUNCTIONS: ReadonlySet<string> = new Set([
  "round",
  "min",
  "max",
  "first",
  "last",
]);

const INTEGER_COLUMNS: ReadonlySet<string> = new Set([
  "year",
  "month",
  "day",
  "lineno",
]);

/** Each computed integer argument the engine would read as a decimal, in `int(…)`. */
function withIntegerPositions(query: string): string {
  const edits: Edit[] = [];
  let typed = 0;
  for (const [name, positions] of INTEGER_PARAMETERS) {
    for (const { args } of callSpans(query, name)) {
      for (const position of positions) {
        const arg = args[position];
        if (arg === undefined) continue;
        const { start, end } = trimmed(query, arg);
        if (end - start > MAX_TYPED_ARGUMENT) continue;
        typed += end - start;
        if (typed > MAX_TYPED) return applyEdits(query, edits);
        if (kindOf(query.slice(start, end)) !== "decimal") continue;
        edits.push(
          { start, end: start, text: "int(" },
          { start: end, end, text: ")" },
        );
      }
    }
  }
  return applyEdits(query, edits);
}

/** `span` without the spaces around it. */
function trimmed(query: string, { start, end }: ArgSpan): ArgSpan {
  let lo = start;
  let hi = end;
  while (lo < hi && /\s/.test(query[lo] as string)) lo += 1;
  while (hi > lo && /\s/.test(query[hi - 1] as string)) hi -= 1;
  return { start: lo, end: hi };
}

/** The components a `root()` count drops: `-k` written as a literal, or 0. */
function droppedComponents(query: string, count: ArgSpan): number {
  const { start, end } = unwrappedSpan(query, count);
  if (query[start] !== "-") return 0;
  const digits = unwrappedSpan(query, { start: start + 1, end });
  const text = query.slice(digits.start, digits.end);
  return /^\d+$/.test(text) ? Number(text) : 0;
}

/** Each `root(x, -k)` with a literal k up to the limit, read as stock reads it. */
function withStockNegativeRoots(query: string): string {
  const calls = callSpans(query, "root").flatMap(({ start, args }) => {
    if (args.length !== 2) return [];
    const [text, count] = args as [ArgSpan, ArgSpan];
    const dropped = droppedComponents(query, count);
    return dropped >= 1 && dropped <= MAX_DROPPED
      ? [{ start, text, end: count.end + 1, dropped }]
      : [];
  });
  if (calls.length === 0) return query;
  // Calls come in the order they start, so one inside another's text comes
  // after it and is read into that text first. Its count is a literal and
  // holds none.
  let next = 0;
  let added = 0;
  const read = (
    from: number,
    to: number,
    depth: number,
  ): string | undefined => {
    let out = "";
    let cursor = from;
    while (next < calls.length && (calls[next]?.start as number) < to) {
      if (depth >= MAX_NESTED) return undefined;
      const call = calls[next] as (typeof calls)[number];
      next += 1;
      const inner = trimmed(query, call.text);
      const text = read(inner.start, inner.end, depth + 1);
      if (text === undefined) return undefined;
      const parents = `${"parent(".repeat(call.dropped)}${text}${")".repeat(call.dropped)}`;
      const rewritten = `coalesce(${parents}, grep('^', ${text}))`;
      added += rewritten.length - (call.end - call.start);
      if (added > MAX_ADDED) return undefined;
      out += query.slice(cursor, call.start) + rewritten;
      cursor = call.end;
    }
    return out + query.slice(cursor, to);
  };
  return read(0, query.length, 0) ?? query;
}

/** One token of an argument: a number, a date, a name, a string or a sign. */
type Token = {
  kind: "number" | "date" | "word" | "string" | "sign";
  text: string;
};

const TOKEN =
  /\s+|(\d{4}-\d{2}-\d{2}(?![\d.]))|(\d+(?:\.\d*)?|\.\d+)|([A-Za-z_][\w$.]*)|('[^']*'|"[^"]*")|(.)/sy;

function tokensOf(text: string): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(text); match; match = TOKEN.exec(text)) {
    const [, date, number, word, string, sign] = match;
    if (date !== undefined) tokens.push({ kind: "date", text: date });
    else if (number !== undefined)
      tokens.push({ kind: "number", text: number });
    else if (word !== undefined) {
      tokens.push({ kind: "word", text: word.toLowerCase() });
    } else if (string !== undefined)
      tokens.push({ kind: "string", text: string });
    else if (sign !== undefined) tokens.push({ kind: "sign", text: sign });
  }
  return tokens;
}

/** Deeper than this, an argument is left as written. */
const MAX_DEPTH = 64;

/**
 * How stock and the engine read one argument, or `undefined` when this
 * scan cannot read it: anything but arithmetic over numbers, names, strings
 * and calls (a comparison, `DISTINCT`, an unclosed string).
 */
function kindOf(text: string): Kind | undefined {
  const tokens = tokensOf(text);
  let at = 0;
  const peek = (): string | undefined => tokens[at]?.text;
  const take = (text: string): boolean => {
    if (peek() !== text || tokens[at]?.kind === "string") return false;
    at += 1;
    return true;
  };
  const integral = (kind: Kind) => kind !== "other";
  const sum = (depth: number): Kind | undefined => {
    let kind = product(depth);
    while (kind !== undefined && (peek() === "+" || peek() === "-")) {
      at += 1;
      const right = product(depth);
      if (right === undefined) return undefined;
      kind = integral(kind) && integral(right) ? "decimal" : "other";
    }
    return kind;
  };
  const product = (depth: number): Kind | undefined => {
    let kind = unary(depth);
    for (;;) {
      if (kind === undefined) return undefined;
      const op = peek();
      if (op !== "*" && op !== "/" && op !== "%") return kind;
      at += 1;
      const right = unary(depth);
      if (right === undefined) return undefined;
      if (op === "%" && kind === "int" && right === "int") kind = "int";
      else if (op !== "/" && integral(kind) && integral(right)) {
        kind = "decimal";
      } else kind = "other";
    }
  };
  // The engine negates an integer as an integer and keeps a decimal one.
  const unary = (depth: number): Kind | undefined => {
    if (depth > MAX_DEPTH) return undefined;
    return take("-") ? unary(depth + 1) : primary(depth);
  };
  const primary = (depth: number): Kind | undefined => {
    const token = tokens[at];
    if (token === undefined) return undefined;
    at += 1;
    switch (token.kind) {
      case "number":
        return /^\d+$/.test(token.text) ? "int" : "other";
      case "date":
      case "string":
        return "other";
      case "sign": {
        if (token.text !== "(") return undefined;
        const kind = sum(depth + 1);
        return take(")") ? kind : undefined;
      }
      case "word":
        if (!take("(")) {
          return INTEGER_COLUMNS.has(token.text) ? "int" : "other";
        }
        return call(token.text, depth + 1);
    }
  };
  const call = (name: string, depth: number): Kind | undefined => {
    const args: Kind[] = [];
    if (name === "count" && take("*")) {
      return take(")") ? "int" : undefined;
    }
    if (!take(")")) {
      do {
        const kind = sum(depth);
        if (kind === undefined) return undefined;
        args.push(kind);
      } while (take(","));
      if (!take(")")) return undefined;
    }
    const [first] = args;
    if (INTEGER_FUNCTIONS.has(name)) return "int";
    if (first === undefined) return "other";
    if (SAME_KIND_FUNCTIONS.has(name)) return first;
    // The engine sums integers in exact decimals (w23-routine/215).
    if (name === "sum") return integral(first) ? "decimal" : "other";
    return "other";
  };
  const kind = sum(0);
  return at === tokens.length ? kind : undefined;
}
