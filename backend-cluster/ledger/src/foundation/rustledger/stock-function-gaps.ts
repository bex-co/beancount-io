import type { QueryResult } from "@rustledger/wasm";
import {
  type ArgSpan,
  callArgSpans,
  callSpans,
  unwrappedSpan,
} from "./bql-call-args";
import { applyEdits, type Edit } from "./bql-select-scopes";

/**
 * Three stock beanquery 0.2.0 function forms rustledger 0.24.0 has no
 * equivalent of, refused naming the spelling that works, and one it can
 * answer (w31-routine/328).
 *
 * - `getitem(open_meta(account), key)`, the beancount 2 spelling of an open
 *   directive's metadata value, runs as `open_meta(account, key)`. Stock reads
 *   both as `open_entry.meta.get(key)`, and NULL when nothing opens the
 *   account, as the engine's two-argument form does.
 * - `open_meta(account)` anywhere else is refused: stock returns the open
 *   directive's metadata as a dict, and the engine has no dict value to
 *   return (its own one-argument `commodity_meta()` reads a string).
 * - `getitem(dict, key, default)` is refused: the engine takes two arguments.
 *   `coalesce(getitem(dict, key), default)` reads the default where the key is
 *   missing, as stock does, but also where the dict itself is NULL (a currency
 *   with no `commodity` directive), which stock reads as NULL. The engine has
 *   no `CASE` to tell the two apart, so the query is not rewritten to it.
 * - `repr(x)` is refused: stock returns Python's `repr()` text
 *   (`'lunch'`, `datetime.date(2025, 3, 5)`, `Decimal('10.00')`), which the
 *   engine cannot build: it has no string concatenation.
 *
 * The engine's own refusals (`no function matches "REPR"`, `expected 2
 * argument(s), got 3`) say what failed but not what to write. Each refusal
 * here names it, before the query runs, so REST, GraphQL and MCP read the same
 * words. The BQL oracle pins the rewrite and allowlists the refusals
 * (`scripts/bql-oracle/`, `source: w31-routine/328`), and `verify:rustledger` fails
 * when an engine bump answers one of them itself.
 */
export function withStockOpenMeta(query: string): string {
  const opens = new Map(
    callSpans(query, "open_meta")
      .filter(({ args }) => args.length === 1)
      .map((call) => [call.start, call.args[0] as ArgSpan]),
  );
  if (opens.size === 0) return query;
  // Each `getitem(open_meta(account), key)` reads `open_meta(account, key)`,
  // the account and key trimmed. One that nests in another's account or key
  // is rewritten inside it, so the three edits that turn one into the other
  // touch none of another's: written all at once, they read what rewriting
  // the innermost first and reading the query again after each read, at the
  // cost of a pass over the query for each rewrite (w31-routine/379).
  const edits: Edit[] = [];
  for (const { start, args } of callSpans(query, "getitem")) {
    if (args.length !== 2) continue;
    const [dict, key] = args as [ArgSpan, ArgSpan];
    const inner = unwrappedSpan(query, dict);
    const account = opens.get(inner.start);
    if (account === undefined || account.end + 1 !== inner.end) {
      continue;
    }
    edits.push(
      { start, end: trimmedStart(query, account), text: "open_meta(" },
      {
        start: trimmedEnd(query, account),
        end: trimmedStart(query, key),
        text: ", ",
      },
      { start: trimmedEnd(query, key), end: key.end + 1, text: ")" },
    );
  }
  return applyEdits(query, edits);
}

/** Where the text of `span` starts, past its leading spaces. */
function trimmedStart(query: string, { start, end }: ArgSpan): number {
  let at = start;
  while (at < end && /\s/.test(query[at] as string)) at += 1;
  return at;
}

/** Where the text of `span` ends, before its trailing spaces. */
function trimmedEnd(query: string, { start, end }: ArgSpan): number {
  let at = end;
  while (at > start && /\s/.test(query[at - 1] as string)) at -= 1;
  return at;
}

/** The refusal of a form above the engine has no equivalent of, or undefined. */
export function functionGapError(query: string): QueryResult | undefined {
  const given = (args: ArgSpan[]) =>
    args.filter(({ start, end }) => query.slice(start, end).trim() !== "")
      .length;
  if (callArgSpans(query, "repr").some((args) => given(args) === 1)) {
    return refusal(
      "repr() is not supported on this query engine: it cannot build Python's repr() text of a value. Use str(x) for text, or select the value itself.",
      "Use str(x), or select the value itself.",
    );
  }
  if (callArgSpans(query, "getitem").some((args) => given(args) === 3)) {
    return refusal(
      "getitem() takes two arguments on this query engine: it has no default value. Write coalesce(getitem(dict, key), default), which reads the default where the key is missing, as stock beanquery does, and also where the dict itself is NULL, where stock reads NULL.",
      "Use coalesce(getitem(dict, key), default).",
    );
  }
  const rewritten = withStockOpenMeta(query);
  const opensWithoutKey = callSpans(rewritten, "open_meta").some(
    ({ args }) =>
      args.length === 1 &&
      rewritten.slice(args[0]?.start, args[0]?.end).trim() !== "",
  );
  if (opensWithoutKey) {
    return refusal(
      "open_meta(account) with no key is not supported on this query engine: it cannot return an open directive's metadata as a dict. Write open_meta(account, 'key') for one value; getitem(open_meta(account), 'key') runs as that.",
      "Use open_meta(account, 'key').",
    );
  }
  return undefined;
}

function refusal(message: string, hint: string): QueryResult {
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
