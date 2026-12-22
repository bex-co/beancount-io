import type { QueryResult } from "@rustledger/wasm";
import { tokenize } from "./bql-tokens";
import {
  applyEdits,
  declaresAlias,
  type Edit,
  isCallParen,
  lower,
  type Own,
  postingRowsOf,
  type Query,
  selectItems,
  selectScopes,
  subqueryOf,
  unwrapped,
} from "./bql-select-scopes";

/**
 * `entry.<name>` on a posting read as stock reads it (w31-routine/631).
 *
 * On a posting row, stock beanquery 0.2.0's `entry` is the posting's
 * transaction, a structure of eight attributes: `meta`, `date`, `flag`,
 * `payee`, `narration`, `tags`, `links` and `accounts`, the set of accounts its
 * postings name (`Transaction` in `beanquery/sources/beancount.py`). Any other
 * name is a compile error, `structured type has no attribute "<name>"`.
 * rustledger 0.24.0 reads the first seven and every other name, `accounts`
 * included, as NULL with no error, so `'Assets:Cash' IN entry.accounts`
 * counted no posting and `entry.bogus` read a NULL column. 0.25.0 refuses an
 * unknown attribute, `accounts` with it (w31-routine/404).
 *
 * In a SELECT whose rows are postings (no `FROM`, a `FROM` filter,
 * `FROM postings` or `#postings`):
 *
 * - `entry.accounts`, in any clause and any case, runs as `accounts`, which
 *   stock defines the same way (`{p.account for p in entry.postings}`). It is
 *   rewritten before every guard and the other `accounts` rewrites, so they
 *   read the column the user meant: `stock-posting-accounts.ts` lists an
 *   account a transaction names twice once.
 * - Any other name than the eight is refused before the query runs, as stock
 *   refuses it ({@link entryAttributeError}). A name inside a string literal
 *   is left alone.
 *
 * Over a `FROM (SELECT …)` whose items carry the plain `entry` column, an
 * unknown name is refused the same way. `entry.accounts` is refused there,
 * and in a `GROUP BY`, `HAVING`, `ORDER BY` or `PIVOT BY` of a SELECT that
 * declares an alias named `accounts`, which `accounts` would read instead:
 * the rewrite cannot reach either. Another table has no `entry` column, and
 * the engine refuses it there as stock does. Pinned against stock by the BQL
 * oracle (`scripts/bql-oracle/`, `source: w31-routine/631`). Remove with an
 * engine that reads `entry.accounts`; `verify:rustledger` checks the raw
 * engine and fails when it does.
 */

/** The attributes of stock's `Transaction` structure, in its order. */
const ATTRIBUTES = [
  "meta",
  "date",
  "flag",
  "payee",
  "narration",
  "tags",
  "links",
  "accounts",
] as const;

const KNOWN: ReadonlySet<string> = new Set(ATTRIBUTES);

/** The clauses where a name may read a SELECT alias (w31-routine/614). */
const ALIAS_CLAUSES: ReadonlySet<Own["clause"]> = new Set([
  "group",
  "having",
  "order",
  "pivot",
]);

/** One `entry.<name>` a SELECT reads. */
type Read = {
  /** From `entry` to the end of `<name>`. */
  start: number;
  end: number;
  /** The name as written. */
  name: string;
  /** Whether parentheses wrap `entry`, as the FROM fold writes it. */
  wrapped: boolean;
  /** Whether the read can run as the posting's `accounts`. */
  rewrites: boolean;
};

/** `query` with each posting's `entry.accounts` read as its `accounts`. */
export function withEntryAccounts(query: string): string {
  const edits: Edit[] = [];
  for (const read of readsOf(query)) {
    if (read.rewrites && read.name.toLowerCase() === "accounts") {
      // `FROM (accounts)` stays a filter, where `FROM accounts` is a table.
      const text = read.wrapped ? "(accounts)" : "accounts";
      edits.push({ start: read.start, end: read.end, text });
    }
  }
  return applyEdits(query, edits);
}

/**
 * The query error for the first `entry.<name>` stock refuses or the rewrite
 * cannot answer, in query order.
 */
export function entryAttributeError(query: string): QueryResult | undefined {
  for (const read of readsOf(query)) {
    const name = read.name.toLowerCase();
    if (!KNOWN.has(name)) {
      return refusal(
        `structured type has no attribute "${read.name}": entry, the posting's transaction, has ${ATTRIBUTES.slice(0, -1).join(", ")} and ${ATTRIBUTES[ATTRIBUTES.length - 1]}, as in stock beanquery.`,
        `Read one of entry.${ATTRIBUTES.join(", entry.")}.`,
      );
    }
    if (name === "accounts" && !read.rewrites) {
      return refusal(
        "entry.accounts is not supported in this form here: this engine reads it as NULL, and the query path reads it as the posting's accounts column, the same set, which it cannot do through a FROM (SELECT …) or beside an alias named accounts. Select accounts inside the subquery, or rename the alias.",
        "Select accounts inside the subquery, or rename the alias named accounts.",
      );
    }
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

/** Each `entry.<name>` of a SELECT whose `entry` is a posting's transaction. */
function readsOf(query: string): Read[] {
  if (!/\bentry\b[\s)]*\./i.test(query)) return [];
  const tokens = tokenize(query);
  if (tokens === undefined) return [];
  const significant = tokens.filter((token) => token.kind !== "space");
  const scopes = selectScopes(significant);
  const parsed: Query = { scopes, significant };
  const reads: Read[] = [];
  for (const { own } of scopes) {
    const rows = postingRowsOf(own, significant);
    if (rows === "other") continue;
    if (rows === "subquery" && !carriesEntry(parsed, subqueryOf(parsed, own))) {
      continue;
    }
    const aliased = declaresAlias(own, "accounts");
    for (let at = 0; at < own.length; at += 1) {
      const { token, clause } = own[at] as Own;
      if (lower(token) !== "entry") continue;
      // `(entry).date`: the FROM fold wraps a leading column (`bql-from-fold.ts`).
      let lo = at;
      let hi = at;
      while (
        own[lo - 1]?.token.text === "(" &&
        own[hi + 1]?.token.text === ")" &&
        !isCallParen(own, lo - 1)
      ) {
        lo -= 1;
        hi += 1;
      }
      const name = own[hi + 2]?.token;
      const before = own[lo - 1]?.token;
      if (
        own[hi + 1]?.token.text !== "." ||
        name?.kind !== "word" ||
        before?.text === "." ||
        lower(before) === "as"
      ) {
        continue;
      }
      reads.push({
        start: (own[lo] as Own).token.start,
        end: name.end,
        name: name.text,
        wrapped: lo < at,
        rewrites:
          rows !== "subquery" && !(aliased && ALIAS_CLAUSES.has(clause)),
      });
    }
  }
  return reads.sort((a, b) => a.start - b.start);
}

/**
 * Whether a subquery's items carry the plain `entry` column of postings (or
 * of a subquery that carries it in turn).
 */
function carriesEntry(parsed: Query, own: Own[] | undefined): boolean {
  if (own === undefined) return false;
  const plain = selectItems(own).some(({ expr, alias }) => {
    const inner = unwrapped(expr);
    return (
      inner.length === 1 &&
      lower(inner[0]?.token) === "entry" &&
      (alias === undefined || alias === "entry")
    );
  });
  if (!plain) return false;
  const rows = postingRowsOf(own, parsed.significant);
  if (rows === "subquery") return carriesEntry(parsed, subqueryOf(parsed, own));
  return rows !== "other";
}
