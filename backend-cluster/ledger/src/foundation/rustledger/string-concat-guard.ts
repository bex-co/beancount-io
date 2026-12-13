import type { QueryResult } from "@rustledger/wasm";
import {
  blankBlockComments,
  blankStringLiterals,
  matchesWhere,
  numberOperandMayStart,
} from "./bql-guard-scans";
import {
  scanCallAndGroupFrames,
  STR_COLUMNS,
  STR_FUNCTIONS,
  uniquePlaceholderSuffix,
} from "./mixed-comparison-guard";

/**
 * String concatenation with `+` (w23-routine/154, extended w31-routine/520,
 * w31-routine/538).
 *
 * Stock beanquery concatenates strings with `+` (`'a' + 'b'` → `ab`,
 * `payee + '!'` → `CITY BUS!`) and offers no `concat()` spelling, while
 * rustledger 0.24.0 only adds numbers and refuses with the generic
 * `arithmetic requires numeric values`. The engine has no concat-capable
 * spelling to rewrite to (`||` is a syntax error, `concat()` is
 * unknown, `joinstr` joins with a `", "` separator), so the gap is
 * engine-upstream (w23-routine/blocked/022) — but the refusal should name the
 * limitation instead of the generic numeric hint. Refused before the
 * query runs, only where stock would have concatenated.
 *
 * Operands resolve syntactically through a single-pass bottom-up parenthesis
 * and call evaluator, mirroring w23-routine/132's classes; anything unproven
 * abstains, so the guard never steals a working query or a more specific
 * refusal:
 *
 * - A side counts as str when it is a string literal, a str column, or a str
 *   function from 132's sets — including through arbitrary balanced grouping
 *   parentheses (`('a')`, `(((payee)))`, `(upper(payee))`) and nested calls
 *   (`upper(lower(payee))`, `upper((payee))`). Dates, numbers, bools, NULL,
 *   unknown or overloaded functions, and `sum`/`min`/`max`/`first`/`last`
 *   abstain — mixed and NULL `+` keep 132's or the engine's refusal.
 * - Only binary `+` fires (`++` is left for the engine's syntax
 *   error). `-`, `*`, `/`, `%` co-refuse on both sides already.
 * - A name shadowed by an `AS <name>` alias anywhere in a `SELECT` query
 *   is skipped, since the alias may retype it (the 128 convention);
 *   `BALANCES` and `JOURNAL` carry no `AS` aliases.
 * - Leading `SELECT`, `BALANCES`, and `JOURNAL` statements (after
 *   whitespace and block comments) are scanned.
 *
 * Remove once the engine concatenates (or refuses `+` on strings with
 * its own specific error); the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const ALIAS_DEF = /\bas\s+([A-Za-z_]\w*)/gi;
const QUERY_STMT = /^(select|balances|journal)\b/i;
const DOTTED_IDENT = /^(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)$/;
const PLACEHOLDER_SCAN = /__sc_(?:str|other)(_*)__/gi;
const OPERAND = String.raw`(?:''|\d{4}-\d{2}-\d{2}|[+-]?(?:\d+(?:\.\d+)?|\.\d+)|true|false|null|(?<![\w.])[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)`;
const PLUS = String.raw`(?<!\+)\+(?!\+)`;

const plusCompared = new RegExp(
  String.raw`(${OPERAND})\s*${PLUS}\s*(${OPERAND})`,
  "gi",
);

/** The query error for string concatenation with `+`, or `undefined`. */
export function stringConcatError(query: string): QueryResult | undefined {
  // String literals are rewritten to placeholders (which still count as
  // str); block comments may join unrelated operands.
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
  const strToken = `__sc_str${suffix}__`;
  const otherToken = `__sc_other${suffix}__`;
  const placeholders = new Set([strToken, otherToken]);

  const isStr = (text: string): boolean => {
    const trimmed = text.trim();
    if (trimmed === "''" || trimmed === strToken) return true;
    if (trimmed === "" || trimmed === otherToken) return false;
    const match = DOTTED_IDENT.exec(trimmed);
    if (match === null) return false;
    const head = (match[1] as string).toLowerCase();
    if (shadowed.has(head)) return false;
    return STR_COLUMNS.has(head);
  };

  const isStrCall = (fn: string): boolean =>
    fn !== "" && !shadowed.has(fn) && STR_FUNCTIONS.has(fn);

  const scanFrame = (frameText: string): QueryResult | undefined => {
    for (const m of matchesWhere(
      frameText,
      plusCompared,
      numberOperandMayStart(frameText),
    )) {
      if (isStr(m[1] as string) && isStr(m[2] as string)) {
        return stringConcatResult();
      }
    }
    return undefined;
  };

  return scanCallAndGroupFrames(unquoted, placeholders, {
    scan: scanFrame,
    collapseCall: (fn) => (isStrCall(fn) ? ` ${strToken} ` : ` ${otherToken} `),
    collapseGroup: (inner) =>
      isStr(inner) ? ` ${strToken} ` : ` ${otherToken} `,
  });
}

function stringConcatResult(): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message:
          "String concatenation with + is not supported by this query engine: it adds numbers only, while stock beanquery concatenates ('a' + 'b' → ab). BQL has no concat() spelling to rewrite to; concatenate outside the query instead.",
        code: null,
        phase: "query",
        hint: "Concatenate outside the query — BQL here has no string-concat spelling.",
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
