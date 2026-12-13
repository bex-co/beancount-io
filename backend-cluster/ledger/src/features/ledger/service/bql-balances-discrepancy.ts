import { BadUserInputError } from "@/shared/errors";
import {
  aliasName,
  fromAt,
  isKeywordToken,
  latestFirst,
  lower,
  type Own,
  plainItemAt,
  type Query,
  selectItems,
  selectScopes,
  subqueryOf,
} from "@/foundation/rustledger/bql-select-scopes";
import { type Token, tokenize } from "@/foundation/rustledger/bql-tokens";
import type { QueryResult } from "@rustledger/wasm";
import { stripBqlBlockComments } from "./bql-comments";

/**
 * `balances.discrepancy` (w23-routine/196, m19; w31-routine/494).
 *
 * The pinned engine never fills the column: a failing assertion reads NULL
 * where stock reports the difference. The service has the figure (the
 * validator's, the one the journal already serves), but a query result row
 * names its assertion only through `date`, `account` and `amount`, so those
 * are added to the query as hidden columns, the cell is filled from the
 * validator's differences, and the hidden columns are dropped again.
 *
 * Only a top-level row-by-row projection can be answered that way.
 * `discrepancy` used to filter, order, group, aggregate, deduplicate
 * (`DISTINCT`), or read through a subquery over `balances` would be evaluated
 * by the engine over NULL and answer silently wrong, so it is refused with the
 * supported form. A subquery that selects `*` over `balances` without the outer
 * query reading `discrepancy` (such as `SELECT count(*) FROM (SELECT * FROM
 * #balances)`) never consumes the NULL cell and passes through untouched.
 */
export type DiscrepancyPlan =
  | { kind: "none" }
  | {
      kind: "fill";
      /** The query to run: the user's, with the key columns appended. */
      query: string;
      /** How many key columns the rewrite appended (0 for bare `SELECT *`). */
      hidden: number;
      /** Result positions of the visible columns to fill. */
      columns: number[] | "named";
    };

const SUPPORTED =
  "Select discrepancy as a plain column of a query without GROUP BY or aggregates, for example SELECT date, account, amount, discrepancy FROM balances; this engine does not compute it for filters, ordering, grouping or functions.";

const AGGREGATES: ReadonlySet<string> = new Set([
  "sum",
  "count",
  "min",
  "max",
  "avg",
  "first",
  "last",
  "only",
  "any_value",
  "every",
]);

const BALANCES_TAINTED: ReadonlySet<string> = new Set(["discrepancy"]);

/**
 * Shape of `*` over `balances` (`date`, `account`, `amount`, `tolerance`,
 * `discrepancy`): locates `discrepancy` and the visible width in multi-item
 * wildcard lists (`SELECT *, date FROM #balances`) and positional `ORDER BY`
 * checks (`SELECT * FROM #balances ORDER BY 5`).
 */
const BALANCES_STAR_COLUMNS = 5;
const BALANCES_DISCREPANCY_OFFSET = 4;

function refuseDiscrepancy(): never {
  throw new BadUserInputError(
    `Invalid BQL query: balances.discrepancy cannot be used here. ${SUPPORTED}`,
    "query",
  );
}

/** The `balances` table token in this SELECT's own FROM, if it reads balances. */
function balancesTableToken(own: Own[]): Token | undefined {
  const from = fromAt(own);
  if (from === -1) return undefined;
  const first = own[from + 1]?.token;
  const table = first?.text === "#" ? own[from + 2]?.token : first;
  return table?.kind === "word" && lower(table) === "balances"
    ? table
    : undefined;
}

/**
 * The tainted column name `own[at]` references (including attribute access
 * like `discrepancy.number`), excluding `AS <name>` alias definitions, field
 * lookups (`meta.discrepancy`), and function calls.
 */
function taintedMentionAt(
  own: Own[],
  at: number,
  tainted: ReadonlySet<string>,
): string | undefined {
  const token = own[at]?.token;
  if (token?.kind !== "word") return undefined;
  const name = lower(token);
  if (!tainted.has(name)) return undefined;
  const previous = own[at - 1]?.token;
  const next = own[at + 1]?.token;
  if (previous?.text === "." || next?.text === "(") return undefined;
  return lower(previous) === "as" ? undefined : name;
}

function isWildcardItem(item: {
  expr: Own[];
  alias: string | undefined;
}): boolean {
  return (
    item.alias === undefined &&
    item.expr.length === 1 &&
    item.expr[0]?.token.text === "*"
  );
}

function hasGroupedOrAggregated(own: Own[]): boolean {
  const grouped = own.some(
    ({ rel, clause }) =>
      rel === 0 &&
      (clause === "group" || clause === "having" || clause === "pivot"),
  );
  if (grouped) return true;
  return own.some(
    ({ token, clause }, at) =>
      clause === "select" &&
      AGGREGATES.has(lower(token)) &&
      own[at + 1]?.token.text === "(",
  );
}

/**
 * True when an alias of a bare tainted projection (other than one already in
 * `tainted`, such as `AS discrepancy`) is read anywhere else in the same
 * scope: `ORDER BY d`, `WHERE d IS NOT NULL`, or a later SELECT item. The one
 * forgiven occurrence is the table name after FROM (`AS balances ... FROM
 * balances` aliases the column, not the table).
 */
function leaksScopeAlias(
  own: Own[],
  significant: Token[],
  aliases: string[],
  tainted: ReadonlySet<string>,
  tableToken: Token | undefined,
): boolean {
  const checked = aliases.filter((alias) => !tainted.has(alias));
  if (checked.length === 0) return false;
  const counts = new Map<string, number>();
  for (let i = 0; i < own.length; i += 1) {
    const token = (own[i] as Own).token;
    if (token === tableToken || isKeywordToken(significant, token)) continue;
    const prev = own[i - 1]?.token;
    const next = own[i + 1]?.token;
    if (token.kind === "word") {
      if (prev?.text === "." || next?.text === "(") continue;
      const word = lower(token);
      counts.set(word, (counts.get(word) ?? 0) + 1);
    } else if (
      prev !== undefined &&
      isKeywordToken(significant, prev) &&
      lower(prev) === "as"
    ) {
      const alias = aliasName(token);
      if (alias !== undefined) counts.set(alias, (counts.get(alias) ?? 0) + 1);
    }
  }
  return checked.some((alias) => (counts.get(alias) ?? 0) > 1);
}

/** Whether `entry` may immediately follow a 1-based ORDER BY ordinal. */
function endsOrderOrdinal(entry: Own | undefined): boolean {
  if (entry === undefined || entry.clause !== "order") return true;
  const { token } = entry;
  if (token.text === "," || token.text === ";" || token.text === ")") {
    return true;
  }
  const word = lower(token);
  return word === "asc" || word === "desc";
}

/**
 * True when an ORDER BY term addresses a tainted column by 1-based position
 * (`ORDER BY 4`, `ORDER BY 5` on `SELECT *`), or — when hidden key columns
 * will be appended — addresses a position past the last visible column (which
 * the appended keys would rescue instead of letting the engine report `out of
 * range`). When `unknownStarLayout` is set (an inner subquery projecting `*`
 * from another tainted subquery), any positional ORDER BY is refused.
 */
function ordersByDiscrepancyPosition(
  own: Own[],
  discrepancyColumns: ReadonlySet<number>,
  visibleWidth: number,
  appendsHidden: boolean,
  unknownStarLayout: boolean,
): boolean {
  return own.some(({ token, rel, clause }, at) => {
    if (rel !== 0 || clause !== "order" || !/^\d+$/.test(token.text)) {
      return false;
    }
    const previous = own[at - 1]?.token;
    if (previous?.text !== "," && lower(previous) !== "by") return false;
    if (!endsOrderOrdinal(own[at + 1])) return false;
    const index = Number(token.text) - 1;
    if (index < 0) return false;
    return (
      unknownStarLayout ||
      discrepancyColumns.has(index) ||
      (appendsHidden && index >= visibleWidth)
    );
  });
}

/** End offset of the SELECT list in `query` (the end of its last token). */
function selectListEnd(own: Own[]): number {
  let end = 0;
  for (const { token, clause } of own) {
    if (clause === "select") end = token.end;
    else break;
  }
  return end;
}

/** Decides how a query reading `balances.discrepancy` is answered. */
export function planDiscrepancy(query: string): DiscrepancyPlan {
  if (!/\bbalances\b/i.test(query)) return { kind: "none" };
  const tokens = tokenize(stripBqlBlockComments(query));
  if (tokens === undefined) return { kind: "none" };
  const significant = tokens.filter((token) => token.kind !== "space");
  const scopes = selectScopes(significant);
  const parsed: Query = { scopes, significant };

  // Record which SELECT each `FROM (SELECT …)` subquery feeds so tainted
  // `balances.discrepancy` columns propagate innermost-first.
  const topOwn = scopes.find((scope) => scope.top)?.own;
  const fedParent = new Set<Own[]>();
  for (const { own } of scopes) {
    const inner = subqueryOf(parsed, own);
    if (inner !== undefined) fedParent.add(inner);
  }
  const taintedOut = new Map<Own[], ReadonlySet<string>>();

  for (const own of latestFirst(scopes)) {
    const table = balancesTableToken(own);
    const inner = table === undefined ? subqueryOf(parsed, own) : undefined;
    const taintedIn =
      table !== undefined
        ? BALANCES_TAINTED
        : inner !== undefined
          ? taintedOut.get(inner)
          : undefined;
    if (taintedIn === undefined || taintedIn.size === 0) continue;

    const items = selectItems(own);
    const hasWildcard = items.some(isWildcardItem);
    const mentions: Array<{ at: number; name: string }> = [];
    for (let at = 0; at < own.length; at += 1) {
      const name = taintedMentionAt(own, at, taintedIn);
      if (name !== undefined) mentions.push({ at, name });
    }
    if (!hasWildcard && mentions.length === 0) continue;

    // A top-level query over a subquery that projects `*` or mentions any
    // tainted column from the subquery cannot be filled row-by-row.
    if (own === topOwn && table === undefined) refuseDiscrepancy();

    const distinct = lower(own[1]?.token) === "distinct";
    if (distinct || hasGroupedOrAggregated(own)) refuseDiscrepancy();

    // `discrepancy` anywhere but as a bare SELECT item: a filter, an ordering,
    // a function argument, an attribute lookup or a computed column. An alias
    // of a bare projection (`AS d` then `ORDER BY d` or `WHERE d IS NOT NULL`),
    // a SELECT position holding one (`ORDER BY 4`, `ORDER BY 5` on `SELECT *`),
    // and a position past the last visible column when hidden keys are appended
    // reach the same NULL cell without naming it, so they refuse the same way;
    // a redundant alias (`AS discrepancy`) still names the plain projection.
    const bareItems = new Map<number, string>();
    const aliases: string[] = [];
    for (const { at, name } of mentions) {
      const plain = plainItemAt(own, at);
      if (plain === undefined) refuseDiscrepancy();
      bareItems.set(plain.item, plain.alias ?? name);
      if (plain.alias !== undefined) aliases.push(plain.alias);
    }
    if (leaksScopeAlias(own, significant, aliases, taintedIn, table)) {
      refuseDiscrepancy();
    }

    const columns: number[] = [];
    const outNames = new Set<string>();
    let visibleWidth = 0;
    const unknownStarLayout = hasWildcard && table === undefined;
    items.forEach((item, index) => {
      if (isWildcardItem(item)) {
        for (const name of taintedIn) outNames.add(name);
        if (table !== undefined) {
          columns.push(visibleWidth + BALANCES_DISCREPANCY_OFFSET);
          visibleWidth += BALANCES_STAR_COLUMNS;
        }
        return;
      }
      const outName = bareItems.get(index);
      if (outName !== undefined) {
        outNames.add(outName);
        columns.push(visibleWidth);
      }
      visibleWidth += 1;
    });

    const soleWildcard = items.length === 1 && hasWildcard;
    if (
      ordersByDiscrepancyPosition(
        own,
        new Set(columns),
        visibleWidth,
        own === topOwn && !soleWildcard,
        unknownStarLayout,
      )
    ) {
      refuseDiscrepancy();
    }

    if (own !== topOwn) {
      if (outNames.size > 0) {
        if (!fedParent.has(own)) refuseDiscrepancy();
        taintedOut.set(own, outNames);
      }
      continue;
    }

    if (soleWildcard) {
      return { kind: "fill", query, hidden: 0, columns: "named" };
    }
    const insertAt = selectListEnd(own);
    const rewritten = `${query.slice(0, insertAt)}, date, account, amount${query.slice(insertAt)}`;
    return { kind: "fill", query: rewritten, hidden: 3, columns };
  }

  return { kind: "none" };
}

type Diff = { number: string; currency: string };

/** The key under which a failed assertion's difference is looked up. */
export function discrepancyKey(
  date: unknown,
  account: unknown,
  amount: unknown,
): string | undefined {
  if (typeof date !== "string" || typeof account !== "string") return undefined;
  const a = amount as { number?: unknown; currency?: unknown } | null;
  if (a === null || typeof a !== "object") return undefined;
  if (typeof a.number !== "string" || typeof a.currency !== "string")
    return undefined;
  return JSON.stringify([date, account, a.currency, a.number]);
}

/**
 * Fills the `discrepancy` cells from the validator's differences and drops the
 * key columns the rewrite added. A row whose assertion passed keeps NULL.
 */
export function applyDiscrepancy(
  result: QueryResult,
  plan: Extract<DiscrepancyPlan, { kind: "fill" }>,
  diffs: ReadonlyMap<string, Diff>,
): QueryResult {
  const width = result.columns.length;
  const visible = width - plan.hidden;
  const at =
    plan.columns === "named"
      ? {
          date: result.columns.indexOf("date"),
          account: result.columns.indexOf("account"),
          amount: result.columns.indexOf("amount"),
        }
      : { date: visible, account: visible + 1, amount: visible + 2 };
  const targets =
    plan.columns === "named"
      ? [result.columns.indexOf("discrepancy")].filter((i) => i >= 0)
      : plan.columns;
  if (at.date < 0 || at.account < 0 || at.amount < 0) return result;

  const rows = result.rows.map((row) => {
    const diff = diffs.get(
      discrepancyKey(row[at.date], row[at.account], row[at.amount]) ?? "",
    );
    const next = row.slice(0, visible);
    if (diff !== undefined) for (const i of targets) next[i] = diff;
    return next;
  });
  return {
    ...result,
    columns: result.columns.slice(0, visible),
    rows,
  };
}
