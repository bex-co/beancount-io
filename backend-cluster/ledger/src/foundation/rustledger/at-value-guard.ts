import type { QueryResult } from "@rustledger/wasm";
import { blankBlockComments, blankStringLiterals } from "./bql-guard-scans";

/**
 * `BALANCES … AT <fn>` and `JOURNAL … AT <fn>` (w23-routine/020,
 * w31-routine/522).
 *
 * rustledger 0.24.0 accepts any identifier after `AT` in `BALANCES` and
 * `JOURNAL`, only implements `units` and `cost`, and silently returns raw
 * units for everything else — including `AT value` (`{VHT: 4}` where stock
 * beanquery returns `{USD: 480.00}`), stock-valid `JOURNAL … AT str`, and
 * unknown or incompatible functions (`AT convert`, `AT weight`, `AT nosuchfn`).
 * Refused before the query runs: `AT units` and `AT cost` pass through,
 * `AT value` keeps its tailored market-value refusal naming
 * `sum(value(position))` / `value(position), value(balance)` (w31-routine/360),
 * and every other `AT <fn>` is refused naming `<fn>` and pointing to
 * `AT units`, `AT cost`, or an explicit `SELECT … <fn>(position)` query.
 * Not a rewrite: the user's query is never answered with another query's rows.
 * Remove once the engine honours or rejects unsupported `AT` functions; the
 * live check in `scripts/verify-rustledger.ts` shows when.
 */

const ALLOWED_AT_FUNCTIONS: ReadonlySet<string> = new Set(["units", "cost"]);

/**
 * Keywords that introduce or join an expression rather than ending one, so an
 * `AT` immediately after them in `FROM`/`WHERE` is an operand, not a trailing
 * `AT <fn>` clause (`BALANCES FROM at IS NULL`, `… AND at IN (…)`).
 */
const EXPRESSION_BEFORE_AT: ReadonlySet<string> = new Set([
  "from",
  "where",
  "and",
  "or",
  "not",
  "is",
  "in",
  "like",
  "between",
  "open",
  "on",
]);

/**
 * Keywords that cannot be the `<fn>` of a post-clause `AT <fn>` (`FROM … AT
 * <fn>` / `WHERE … AT <fn>`) because they form expression or clause syntax
 * after an operand (`at IS NULL`, `at IN (…)`, `at AND …`, `at WHERE …`,
 * `at CLEAR`). In the canonical leading position (`BALANCES AT <fn>` /
 * `JOURNAL ['…'] AT <fn>`), rustledger accepts even keyword spellings as
 * identifiers and returns raw units, so canonical `AT <fn>` does not exempt
 * them.
 */
const POST_CLAUSE_NON_FN: ReadonlySet<string> = new Set([
  "from",
  "where",
  "and",
  "or",
  "not",
  "is",
  "in",
  "like",
  "between",
  "open",
  "close",
  "clear",
  "on",
]);

type StatementKind = "BALANCES" | "JOURNAL";

type ScanToken = {
  kind: "word" | "string" | "number" | "other";
  text: string;
  lower: string;
  depth: number;
};

/**
 * Linear scan of `unquoted` (already passed through `blankBlockComments` and
 * `blankStringLiterals`) into tokens with paren/bracket nesting depth. Emits a
 * sentinel `"other"` token and stops on an unclosed quote or block comment so
 * text inside one is never scanned and never masquerades as end-of-input.
 */
function scanTokens(unquoted: string): ScanToken[] {
  const tokens: ScanToken[] = [];
  let depth = 0;
  let i = 0;
  while (i < unquoted.length) {
    const ch = unquoted[i] as string;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "'" && unquoted[i + 1] === "'") {
      tokens.push({ kind: "string", text: "''", lower: "''", depth });
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || (ch === "/" && unquoted[i + 1] === "*")) {
      tokens.push({ kind: "other", text: ch, lower: ch, depth });
      break;
    }
    if (ch === "(" || ch === "[") {
      tokens.push({ kind: "other", text: ch, lower: ch, depth });
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ")" || ch === "]") {
      depth = Math.max(0, depth - 1);
      tokens.push({ kind: "other", text: ch, lower: ch, depth });
      i += 1;
      continue;
    }
    if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_") {
      const start = i;
      i += 1;
      while (i < unquoted.length) {
        const c = unquoted[i] as string;
        if (
          (c >= "A" && c <= "Z") ||
          (c >= "a" && c <= "z") ||
          (c >= "0" && c <= "9") ||
          c === "_"
        ) {
          i += 1;
        } else {
          break;
        }
      }
      const text = unquoted.slice(start, i);
      tokens.push({ kind: "word", text, lower: text.toLowerCase(), depth });
      continue;
    }
    if (ch >= "0" && ch <= "9") {
      const start = i;
      i += 1;
      while (i < unquoted.length) {
        const c = unquoted[i] as string;
        if ((c >= "0" && c <= "9") || c === ".") {
          i += 1;
        } else {
          break;
        }
      }
      const text = unquoted.slice(start, i);
      tokens.push({ kind: "number", text, lower: text, depth });
      continue;
    }
    tokens.push({ kind: "other", text: ch, lower: ch, depth });
    i += 1;
  }
  return tokens;
}

/** Whether `tokens` from `index` onward is clean end-of-statement (`EOF` or trailing `;`). */
function isEndOfStatement(
  tokens: readonly ScanToken[],
  index: number,
): boolean {
  const tok = tokens[index];
  if (tok === undefined) return true;
  return tok.text === ";" && tokens[index + 1] === undefined;
}

/** Whether `prev` can end an expression or `FROM` window before a trailing `AT`. */
function canPrecedeTrailingAt(prev: ScanToken | undefined): boolean {
  if (prev === undefined) return false;
  if (prev.kind === "string" || prev.kind === "number") return true;
  if (prev.text === ")" || prev.text === "]") return true;
  return prev.kind === "word" && !EXPRESSION_BEFORE_AT.has(prev.lower);
}

/**
 * Finds the `AT <fn>` clause of a leading `BALANCES` or `JOURNAL` statement,
 * in either its canonical position (`BALANCES AT <fn> …`, `JOURNAL ['…'] AT
 * <fn> …`) or a trailing position after `FROM`/`WHERE` (`BALANCES FROM … AT
 * <fn>`). Returns `undefined` when no `AT <fn>` clause is present.
 */
function findAtClause(
  query: string,
): { statement: StatementKind; fn: string } | undefined {
  // Block comments and string literals may contain "at <fn>" without forming
  // an AT clause, or may separate tokens of a real AT clause.
  const unquoted = blankStringLiterals(blankBlockComments(query));
  const tokens = scanTokens(unquoted);
  const head = tokens[0];
  if (head?.kind !== "word") return undefined;
  if (head.lower !== "balances" && head.lower !== "journal") return undefined;
  const statement: StatementKind =
    head.lower === "balances" ? "BALANCES" : "JOURNAL";

  let cursor = 1;
  if (statement === "JOURNAL" && tokens[cursor]?.kind === "string") {
    cursor += 1;
  }

  // Canonical grammar position: `BALANCES AT <fn>` / `JOURNAL ['…'] AT <fn>`.
  const atToken = tokens[cursor];
  const fnToken = tokens[cursor + 1];
  if (atToken?.kind === "word" && atToken.lower === "at") {
    if (fnToken?.kind !== "word") return undefined;
    const after = tokens[cursor + 2];
    const validAfter =
      isEndOfStatement(tokens, cursor + 2) ||
      (after?.kind === "word" &&
        (after.lower === "from" ||
          (statement === "BALANCES" && after.lower === "where")));
    return validAfter ? { statement, fn: fnToken.text } : undefined;
  }

  // Trailing/post-clause position: `BALANCES FROM … AT <fn> [WHERE …]`,
  // `BALANCES WHERE … AT <fn>`, `JOURNAL ['…'] FROM … AT <fn>`.
  const firstClause = tokens[cursor];
  if (
    firstClause?.kind !== "word" ||
    (firstClause.lower !== "from" &&
      !(statement === "BALANCES" && firstClause.lower === "where"))
  ) {
    return undefined;
  }
  let clause: "from" | "where" = firstClause.lower as "from" | "where";
  for (let i = cursor + 1; i + 1 < tokens.length; i += 1) {
    const tok = tokens[i] as ScanToken;
    if (tok.depth !== 0 || tok.kind !== "word") continue;
    if (statement === "BALANCES" && tok.lower === "where") {
      clause = "where";
      continue;
    }
    if (tok.lower !== "at") continue;
    const next = tokens[i + 1] as ScanToken;
    if (
      next.depth !== 0 ||
      next.kind !== "word" ||
      POST_CLAUSE_NON_FN.has(next.lower)
    ) {
      continue;
    }
    if (!canPrecedeTrailingAt(tokens[i - 1])) continue;
    const after = tokens[i + 2];
    const validAfter =
      isEndOfStatement(tokens, i + 2) ||
      (statement === "BALANCES" &&
        clause === "from" &&
        after?.kind === "word" &&
        after.lower === "where");
    if (validAfter) {
      return { statement, fn: next.text };
    }
  }
  return undefined;
}

/** The query error for an unsupported `AT <fn>` shorthand, or `undefined`. */
export function atValueError(query: string): QueryResult | undefined {
  const found = findAtClause(query);
  if (found === undefined) return undefined;
  const { statement, fn } = found;
  const fnLower = fn.toLowerCase();
  if (ALLOWED_AT_FUNCTIONS.has(fnLower)) return undefined;

  if (fnLower === "value") {
    const supported =
      statement === "BALANCES"
        ? "SELECT account, sum(value(position)) GROUP BY account"
        : "SELECT date, account, value(position), value(balance) WHERE account ~ '…'";
    return {
      columns: [],
      rows: [],
      errors: [
        {
          message: `${statement} … AT value is not supported by this query engine: it would return units, not market values. Use ${supported} instead.`,
          code: null,
          phase: "query",
          hint: `Replace the AT value shorthand with ${supported}.`,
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

  const supported =
    statement === "BALANCES"
      ? `SELECT account, sum(${fn}(position)) GROUP BY account`
      : `SELECT date, account, ${fn}(position), ${fn}(balance) WHERE account ~ '…'`;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `${statement} … AT ${fn} is not supported by this query engine: only AT units and AT cost are supported on ${statement} (any other AT function would silently return raw units). Use AT units, AT cost, or an explicit ${supported} query instead.`,
        code: null,
        phase: "query",
        hint: `Use AT units, AT cost, or an explicit ${supported} query.`,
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
