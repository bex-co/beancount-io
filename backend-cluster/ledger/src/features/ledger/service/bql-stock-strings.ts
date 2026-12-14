import {
  callOf,
  fromAt,
  isWildcardItem,
  latestFirst,
  lower,
  type Own,
  postingRowsOf,
  type Query,
  selectItems,
  selectScopes,
  subqueryOf,
  unwrapped,
} from "@/foundation/rustledger/bql-select-scopes";
import { type Token, tokenize } from "@/foundation/rustledger/bql-tokens";
import { MAX_SELECT_COLUMNS } from "@/foundation/rustledger/star-columns";
import { stripBqlBlockComments } from "./bql-comments";

/**
 * Set-typed BQL columns whose members never contain `", "` (`tags`, `links`,
 * `other_accounts`, `accounts`), so `joinstr(<column>)` can safely convert the
 * engine's `", "` separator to stock beanquery's `","` (w31-routine/197).
 */
export const SET_COLUMNS: ReadonlySet<string> = new Set([
  "tags",
  "links",
  "other_accounts",
  "accounts",
]);

/** Which stock-compatibility string rewrite applies to one result column. */
export type StockStringKind = "description" | "joinstr";

/**
 * Positional stock-string rewrite plan for a query's result columns
 * (w31-routine/617):
 * - array: `plan[i]` is the rewrite for result column `i` (`undefined` keeps
 *   the engine cell verbatim)
 * - `"none"`: no column receives a stock-string rewrite (e.g. `PIVOT BY`,
 *   whose runtime column headers can coincidentally match `"description"`)
 */
export type StockStringPlan = readonly (StockStringKind | undefined)[] | "none";

type ColumnOrigin = {
  /** Lowercased output column name visible to an enclosing SELECT, if any. */
  name: string | undefined;
  rewrite: StockStringKind | undefined;
  isSet: boolean;
};

type ScopeOutput =
  | {
      kind: "columns";
      columns: readonly ColumnOrigin[];
      byName: ReadonlyMap<string, ColumnOrigin>;
    }
  | { kind: "pivot" }
  | { kind: "unknown" };

type ScopeSource =
  { kind: "subquery"; output: ScopeOutput } | { kind: "table"; table: string };

/**
 * Tables whose `description` column is the engine's `payee | narration` join
 * (w31-routine/161). `#events.description` is the event directive's raw value
 * string and is never stripped.
 */
const DESCRIPTION_TABLES: ReadonlySet<string> = new Set([
  "default",
  "postings",
  "entries",
]);

/** Literals that tokenize as words but never read a subquery column. */
const KEYWORD_LITERALS: ReadonlySet<string> = new Set([
  "true",
  "false",
  "null",
]);

const QUOTED_TABLE_IDENT = /^"[A-Za-z_][\w$]*"$/;
const EXPR_OP_WORDS = /^(?:and|or|in|is|not|between)$/i;
const EXPR_OP_PUNCT = /^[=!<>~+\-*/%[]$/;

function tableColumn(table: string, name: string): ColumnOrigin {
  return {
    name,
    rewrite:
      name === "description" && DESCRIPTION_TABLES.has(table)
        ? "description"
        : undefined,
    isSet: SET_COLUMNS.has(name),
  };
}

/**
 * Exact `SELECT *` column expansion for the default postings scope and every
 * system table in `@rustledger/wasm` 0.24.0, in engine column order.
 */
const TABLE_STAR_COLUMNS: ReadonlyMap<string, readonly ColumnOrigin[]> =
  new Map(
    Object.entries({
      default: ["date", "flag", "payee", "narration", "account", "position"],
      postings: [
        "type",
        "id",
        "date",
        "year",
        "month",
        "day",
        "filename",
        "lineno",
        "location",
        "flag",
        "payee",
        "narration",
        "description",
        "tags",
        "links",
        "posting_flag",
        "account",
        "other_accounts",
        "number",
        "currency",
        "cost_number",
        "cost_currency",
        "cost_date",
        "cost_label",
        "position",
        "price",
        "weight",
        "balance",
        "account_balance",
        "meta",
        "accounts",
      ],
      entries: [
        "id",
        "type",
        "filename",
        "lineno",
        "date",
        "year",
        "month",
        "day",
        "flag",
        "payee",
        "narration",
        "description",
        "tags",
        "links",
        "meta",
        "accounts",
      ],
      transactions: [
        "date",
        "flag",
        "payee",
        "narration",
        "tags",
        "links",
        "accounts",
      ],
      balances: ["date", "account", "amount", "tolerance", "discrepancy"],
      prices: ["date", "currency", "amount"],
      commodities: ["meta", "date", "name"],
      accounts: ["account", "open", "close", "currencies", "booking"],
      events: ["date", "type", "description"],
      notes: ["date", "account", "comment", "tags", "links"],
      documents: ["date", "account", "filename", "tags", "links"],
    }).map(([table, names]) => [
      table,
      names.map((name) => tableColumn(table, name)),
    ]),
  );

const UNKNOWN: ScopeOutput = { kind: "unknown" };
const PIVOT: ScopeOutput = { kind: "pivot" };

/**
 * Resolves which result column positions need `stockDescription` or
 * `stockJoinstr` normalization (w31-routine/617), matching each result column
 * by its positional origin through top-level SELECT items, `SELECT *`
 * expansions, and `FROM (SELECT …)` subqueries rather than by a name-keyed
 * alias map.
 *
 * Returns `undefined` when the statement is not a top-level `SELECT`, cannot
 * be parsed, references an unknown table, or would expand wildcards past
 * {@link MAX_SELECT_COLUMNS}; callers fall back to name-based lookup.
 */
export function planStockStrings(query: string): StockStringPlan | undefined {
  const stripped = stripBqlBlockComments(query);
  const rawTokens = tokenize(stripped);
  if (rawTokens === undefined) return undefined;
  const significant = rawTokens.filter((token) => token.kind !== "space");
  if (significant.length === 0) return undefined;
  const scopes = selectScopes(significant);
  const topScope = scopes.find((scope) => scope.top);
  if (topScope === undefined || topScope.own[0]?.token !== significant[0]) {
    return undefined;
  }

  const parsed: Query = { scopes, significant };
  const outputs = new Map<Own[], ScopeOutput>();
  for (const own of latestFirst(scopes)) {
    outputs.set(own, resolveScope(own, parsed, outputs, own === topScope.own));
  }

  const top = outputs.get(topScope.own);
  if (top === undefined || top.kind === "unknown") return undefined;
  if (top.kind === "pivot") return "none";
  return top.columns.map((column) => column.rewrite);
}

function resolveScope(
  own: Own[],
  parsed: Query,
  outputs: ReadonlyMap<Own[], ScopeOutput>,
  isTop: boolean,
): ScopeOutput {
  if (own.some((entry) => entry.clause === "pivot")) return PIVOT;

  const inner = subqueryOf(parsed, own);
  let source: ScopeSource;
  if (inner !== undefined) {
    source = { kind: "subquery", output: outputs.get(inner) ?? UNKNOWN };
  } else {
    const table = baseTableOf(own, parsed.significant);
    if (table === undefined) return UNKNOWN;
    source = { kind: "table", table };
  }

  const items = selectItems(own);
  if (
    items.length === 1 &&
    items[0] !== undefined &&
    isWildcardItem(items[0]) &&
    source.kind === "subquery"
  ) {
    return source.output;
  }

  const columns: ColumnOrigin[] = [];
  for (const item of items) {
    if (isWildcardItem(item)) {
      let expanded: readonly ColumnOrigin[];
      if (source.kind === "subquery") {
        if (source.output.kind !== "columns") return source.output;
        expanded = source.output.columns;
      } else {
        const tableCols = TABLE_STAR_COLUMNS.get(source.table);
        if (tableCols === undefined) return UNKNOWN;
        expanded = tableCols;
      }
      if (columns.length + expanded.length > MAX_SELECT_COLUMNS) return UNKNOWN;
      for (const col of expanded) columns.push(col);
      continue;
    }

    if (columns.length + 1 > MAX_SELECT_COLUMNS) return UNKNOWN;
    const resolved = resolveItem(item, source);
    if (resolved === undefined) return UNKNOWN;
    columns.push(resolved);
  }

  const byName = new Map<string, ColumnOrigin>();
  if (!isTop) {
    for (const col of columns) {
      if (col.name !== undefined) byName.set(col.name, col);
    }
  }
  return { kind: "columns", columns, byName };
}

function resolveItem(
  item: { expr: Own[]; alias: string | undefined },
  source: ScopeSource,
): ColumnOrigin | undefined {
  const inner = unwrapped(item.expr);
  if (inner.length === 1 && inner[0]?.token.kind === "word") {
    const col = lower(inner[0].token);
    if (KEYWORD_LITERALS.has(col)) {
      return { name: item.alias, rewrite: undefined, isSet: false };
    }
    const name = item.alias ?? col;
    if (source.kind === "subquery") {
      if (source.output.kind === "unknown") return undefined;
      if (source.output.kind === "pivot") {
        return { name, rewrite: undefined, isSet: false };
      }
      const origin = source.output.byName.get(col);
      return {
        name,
        rewrite: origin?.rewrite,
        isSet: origin?.isSet === true,
      };
    }
    const base = tableColumn(source.table, col);
    return { name, rewrite: base.rewrite, isSet: base.isSet };
  }

  const call = callOf(inner);
  if (call !== undefined && call.name === "joinstr" && call.args.length === 1) {
    const arg = unwrapped(call.args[0] as Own[]);
    if (arg.length === 1 && arg[0]?.token.kind === "word") {
      const argCol = lower(arg[0].token);
      if (source.kind === "subquery") {
        if (source.output.kind === "unknown") return undefined;
        const isSet =
          source.output.kind === "columns" &&
          source.output.byName.get(argCol)?.isSet === true;
        return {
          name: item.alias,
          rewrite: isSet ? "joinstr" : undefined,
          isSet: false,
        };
      }
      return {
        name: item.alias,
        rewrite: SET_COLUMNS.has(argCol) ? "joinstr" : undefined,
        isSet: false,
      };
    }
  }

  return { name: item.alias, rewrite: undefined, isSet: false };
}

function baseTableOf(own: Own[], significant: Token[]): string | undefined {
  const from = fromAt(own);
  if (from === -1) return "default";
  const first = own[from + 1]?.token;
  if (first === undefined) return undefined;
  // Handle unnormalized `FROM "table"` when called outside `LedgerShellService`.
  if (first.kind === "string" && QUOTED_TABLE_IDENT.test(first.text)) {
    const quoted = first.text.slice(1, -1).toLowerCase();
    const after = own[from + 2]?.token;
    const isExpr =
      after !== undefined &&
      (after.kind === "word"
        ? EXPR_OP_WORDS.test(after.text)
        : EXPR_OP_PUNCT.test(after.text));
    if (!isExpr && TABLE_STAR_COLUMNS.has(quoted)) return quoted;
  }
  const rows = postingRowsOf(own, significant);
  if (rows === "default" || rows === "postings") return rows;
  if (rows === "subquery") return undefined;
  const table = first.text === "#" ? own[from + 2]?.token : first;
  const name = lower(table);
  return TABLE_STAR_COLUMNS.has(name) ? name : undefined;
}
