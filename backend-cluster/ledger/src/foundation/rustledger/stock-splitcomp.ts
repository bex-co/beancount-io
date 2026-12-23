import type { QueryResult } from "@rustledger/wasm";
import {
  type ArgSpan,
  callSpans,
  unwrappedSpan,
  unwrappedStringLiteral,
} from "./bql-call-args";
import { applyEdits, type Edit } from "./bql-select-scopes";

/**
 * BQL `splitcomp(x, separator, index)` with a negative index (w6/050).
 *
 * Stock beanquery 0.2.0 runs it as `x.split(separator)[index]`, so -1 is the
 * last component. rustledger 0.25.0 reads every negative index as 0, so a
 * query for an account's last component read its root, with no error.
 *
 * A literal index from -1 to -{@link MAX_FROM_END} at the separator `':'`
 * runs as `leaf(parent(… x))`, one `parent()` fewer than the index counts.
 * This runs after the `parent()` and `leaf()` rewrite
 * (`parent-leaf-functions.ts`), so the calls stay the engine's own, which read
 * an empty component as stock's split does. A text with too few components
 * reads NULL, as an index past the end does; stock stops with an IndexError
 * on both.
 *
 * Any other index that may be negative is refused
 * ({@link splitcompIndexError}). The BQL oracle pins both
 * (`scripts/bql-oracle/`, `source: w6/050`), and `verify:rustledger` fails
 * once the raw engine counts from the end itself: this can go then.
 */
export function withStockSplitcomp(query: string): string {
  const edits: Edit[] = [];
  for (const { start, args } of callSpans(query, "splitcomp")) {
    if (args.length !== 3) continue;
    const [text, separator, index] = args as [ArgSpan, ArgSpan, ArgSpan];
    const fromEnd = componentsFromEnd(query, separator, index);
    if (fromEnd === undefined) continue;
    const parents = fromEnd - 1;
    edits.push(
      { start, end: text.start, text: `leaf(${"parent(".repeat(parents)}` },
      { start: text.end, end: index.end + 1, text: ")".repeat(parents + 1) },
    );
  }
  return applyEdits(query, edits);
}

/**
 * The refusal of a `splitcomp()` index that may be negative and that
 * {@link withStockSplitcomp} does not answer, or undefined. An index is let
 * through when it is built only from what is never negative: numbers, the
 * integer columns and the calls of {@link NEVER_NEGATIVE_CALLS}, without `-`.
 */
export function splitcompIndexError(query: string): QueryResult | undefined {
  const refused = callSpans(query, "splitcomp").find(({ args }) => {
    if (args.length !== 3) return false;
    const [, separator, index] = args as [ArgSpan, ArgSpan, ArgSpan];
    return (
      componentsFromEnd(query, separator, index) === undefined &&
      !neverNegative(query.slice(index.start, index.end))
    );
  });
  if (refused === undefined) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `splitcomp() is refused where its index is or may be negative: this query engine reads a negative index as 0 and would answer the first component. It counts from the end only for the separator ':' and an index written as a literal from -1 to -${MAX_FROM_END}. Use leaf(x) for the last component of an account and leaf(parent(x)) for the one before it, grep('[^,]*$', x) for the last part at another one-character separator (here a comma), or an index written as 0 or more.`,
        code: null,
        phase: "query",
        hint: "Use leaf(x) for the last component of an account.",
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

/** The furthest component from the end answered; it bounds the text added. */
export const MAX_FROM_END = 8;

/** The longest index read; a longer one is refused, so the scan stays linear. */
const MAX_INDEX = 1024;

const NEVER_NEGATIVE_CALLS = ["length", "count", "year", "month", "day"];

/** `k` for the separator `':'` and a literal index `-k` up to the limit. */
function componentsFromEnd(
  query: string,
  separator: ArgSpan,
  index: ArgSpan,
): number | undefined {
  const literal = unwrappedStringLiteral(query, separator);
  if (
    literal === undefined ||
    query.slice(literal.start + 1, literal.end - 1) !== ":"
  ) {
    return undefined;
  }
  const { start, end } = unwrappedSpan(query, index);
  if (query[start] !== "-") return undefined;
  const digits = unwrappedSpan(query, { start: start + 1, end });
  const text = query.slice(digits.start, digits.end);
  const fromEnd = /^\d+$/.test(text) ? Number(text) : 0;
  return fromEnd >= 1 && fromEnd <= MAX_FROM_END ? fromEnd : undefined;
}

/** Whether the index `text` can only read 0 or more. */
function neverNegative(text: string): boolean {
  if (text.length > MAX_INDEX) return false;
  // `-0` is 0 on both sides.
  if (/^[\s()]*-[\s()]*0+[\s()]*$/.test(text)) return true;
  const calls = NEVER_NEGATIVE_CALLS.flatMap((name) => callSpans(text, name))
    .map(({ start, args }) => ({
      start,
      end: (args[args.length - 1] as ArgSpan).end + 1,
    }))
    .sort((a, b) => a.start - b.start);
  let rest = "";
  let cursor = 0;
  for (const { start, end } of calls) {
    // One inside another call's argument went with that call.
    if (start < cursor) continue;
    rest += `${text.slice(cursor, start)}0`;
    cursor = end;
  }
  rest += text.slice(cursor);
  return /^[\d\s.+*/%()]*$/.test(
    rest
      .replace(/(?<![\w.$])int\s*\(/gi, "(")
      .replace(/(?<![\w.$])(?:year|month|day|lineno)(?![\w.$])/gi, "0"),
  );
}
