import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import { type Token, tokenize } from "./bql-tokens";
import {
  answersItems,
  applyEdits,
  type Edit,
  fromAt,
  isFromSubquery,
  isMention,
  isWildcardItem,
  lower,
  type Member,
  memberAt,
  onlyIndex,
  type Own,
  ordersByOrdinal,
  plainItemAt,
  type Query,
  readsAlias,
  selectItems,
  selectScopes,
  starItem,
  subqueryOf,
} from "./bql-select-scopes";

/**
 * `accounts` on `#entries` read as stock reads it (w31-routine/249).
 *
 * Stock beanquery 0.2.0 fills the column with `getters.get_entry_accounts`:
 * an `open`, `close`, `balance`, `note` or `document` gives its account, a
 * `pad` its account and its source account, and a transaction its postings'
 * accounts. rustledger 0.24.0 fills it for a transaction only and reads an
 * empty set on every other row, so `WHERE 'Assets:Cash' IN accounts` silently
 * dropped the account's open, balance assertions, notes, documents and close
 * on MCP, REST and GraphQL. Upstream fixed it after 0.24.0 (rustledger
 * `e3e082a4a9`), in no published release yet.
 *
 * The engine has no expression that builds a set, but its `#entries` `id` is
 * the entry's index in `ledger.getDirectives()`, and the service can read
 * stock's accounts from there ({@link entryAccountsOf}). So, in a SELECT
 * whose rows are `#entries` (or `entries`):
 *
 * - `'X' IN accounts` runs as `('X' IN accounts OR id IN (…))`, the ids of
 *   the other entries that name `X`, and `'X' NOT IN accounts` as its `NOT`.
 *   The left side is a single string literal.
 * - A plain `accounts` column of the outermost SELECT, with no `DISTINCT`,
 *   `GROUP BY`, `HAVING`, `PIVOT BY` or aggregate, reads stock's set: `id`
 *   is added to the query as a hidden last column, and each cell is filled
 *   from it. A `*` that carries `accounts` and `id` is filled the same way.
 * - Every other read (`length(accounts)`, `GROUP BY accounts`,
 *   `ORDER BY accounts`, an alias or an ordinal of the plain column, an
 *   ordinal past the last column (the hidden `id` would otherwise make it
 *   sort by entry id where stock refuses it), a subquery's `accounts`, …)
 *   would be evaluated over the engine's empty sets, so it is refused
 *   before the query runs ({@link entryAccountsError}) with the spellings
 *   that work.
 * - A SELECT whose WHERE keeps only kinds the engine reads as stock does
 *   (`type = 'transaction'`, `type IN ('price', 'custom')`, …, as a top-level
 *   `AND` term) is left as written.
 *
 * The rewrite runs after the guards, so they read the query as written, and
 * the refusal names the column, not the rewrite. The `id IN` list costs time
 * in proportion to the ids times the entries: over 41,000 entries, 1,000 ids
 * took a membership query from 0.1 s to 0.8 s. Pinned against stock by the
 * BQL oracle (`scripts/bql-oracle/`, `source: w31-routine/249`). Remove once the
 * engine fills the column; `verify:rustledger` checks the raw engine and
 * fails when it does.
 */

/** Stock's accounts of the entries the engine reads none for. */
export type EntryAccounts = {
  /** By the entry's `#entries` id. */
  byId: ReadonlyMap<number, readonly string[]>;
  /** The `#entries` ids of those entries, by each account they name. */
  byAccount: ReadonlyMap<string, readonly number[]>;
};

/**
 * Stock's `get_entry_accounts` for each entry other than a transaction, keyed
 * by its index in `directives` (the engine's `#entries` id).
 */
export function entryAccountsOf(
  directives: readonly DirectiveJson[],
): EntryAccounts {
  const byId = new Map<number, string[]>();
  const byAccount = new Map<string, number[]>();
  directives.forEach((directive, id) => {
    const accounts = stockAccounts(directive);
    if (accounts.length === 0) return;
    byId.set(id, accounts);
    for (const account of accounts) {
      const ids = byAccount.get(account);
      if (ids === undefined) byAccount.set(account, [id]);
      else ids.push(id);
    }
  });
  return { byId, byAccount };
}

function stockAccounts(directive: DirectiveJson): string[] {
  switch (directive.type) {
    case "open":
    case "close":
    case "balance":
    case "note":
    case "document":
      return [directive.account];
    case "pad":
      return [...new Set([directive.account, directive.source_account])].sort();
    default:
      return [];
  }
}

const REFUSAL =
  "accounts on #entries is not supported here: this engine fills it only for a transaction, and an open, close, balance, note or document reads an empty set where stock beanquery lists its account. The query path answers 'Assets:Cash' IN accounts (or NOT IN) with a string literal, and a plain accounts column of a query with no DISTINCT, GROUP BY or aggregate. For anything else, keep the rows to transactions with WHERE type = 'transaction', or read the account of the other entries from #accounts (open and close dates), #balances, #notes or #documents, for example SELECT date, account FROM #balances WHERE account = 'Assets:Cash'.";

/** The query error for a read of `accounts` on `#entries` the rewrite cannot answer. */
export function entryAccountsError(query: string): QueryResult | undefined {
  if (planEntryAccounts(query).kind !== "refuse") return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: REFUSAL,
        code: null,
        phase: "query",
        hint: "Use 'X' IN accounts or a plain accounts column, restrict to WHERE type = 'transaction', or read #accounts, #balances, #notes or #documents.",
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
 * `query` with each `#entries` membership test widened to the other entries'
 * ids and the hidden `id` column added, and `finish`, which fills the
 * `accounts` cells of the engine's answer and drops that column. Both read
 * `accounts` only when the query needs it.
 */
export function withStockEntryAccounts(
  query: string,
  accounts: () => EntryAccounts,
): { query: string; finish: (result: QueryResult) => QueryResult } {
  const plan = planEntryAccounts(query);
  if (plan.kind !== "answer") return { query, finish: (result) => result };
  const edits: Edit[] = [];
  for (const member of plan.members) {
    const ids = accounts().byAccount.get(member.literal);
    if (ids === undefined) continue;
    const widened = `(${member.source} IN accounts OR id IN (${ids.join(", ")}))`;
    edits.push({
      start: member.start,
      end: member.end,
      text: member.negated ? `NOT ${widened}` : widened,
    });
  }
  const { fill } = plan;
  if (fill?.kind === "items") {
    edits.push({ start: fill.insertAt, end: fill.insertAt, text: ", id" });
  }
  return {
    query: applyEdits(query, edits),
    finish: (result) =>
      fill === undefined ? result : filled(result, fill, accounts),
  };
}

/** The engine's answer with stock's `accounts` cells, without the hidden `id`. */
function filled(
  result: QueryResult,
  fill: Fill,
  accounts: () => EntryAccounts,
): QueryResult {
  const { columns } = result;
  let idAt: number;
  let targets: readonly number[];
  if (fill.kind === "items") {
    idAt = columns.length - 1;
    if (columns[idAt] !== "id") return result;
    targets = fill.items;
  } else {
    const onlyId = onlyIndex(columns, "id");
    const onlyAccounts = onlyIndex(columns, "accounts");
    if (onlyId !== -1 && onlyAccounts !== -1) {
      idAt = onlyId;
      targets = [onlyAccounts];
    } else if (
      fill.layout !== "unknown" &&
      columns.length === fill.layout.width &&
      columns[fill.layout.idAt] === "id" &&
      fill.layout.targets.every((target) => columns[target] === "accounts")
    ) {
      idAt = fill.layout.idAt;
      targets = fill.layout.targets;
    } else {
      return result;
    }
  }
  const { byId } = accounts();
  const hidden = fill.kind === "items";
  const rows = result.rows.map((row) => {
    const id = row[idAt];
    const stock = typeof id === "number" ? byId.get(id) : undefined;
    if (stock === undefined) return hidden ? row.slice(0, idAt) : row;
    const out = hidden ? row.slice(0, idAt) : [...row];
    for (const target of targets) out[target] = [...stock];
    return out;
  });
  return {
    ...result,
    columns: hidden ? columns.slice(0, idAt) : columns,
    rows,
  };
}

/**
 * Shape of `*` over `#entries` (`id`, `type`, `filename`, `lineno`, `date`,
 * `year`, `month`, `day`, `flag`, `payee`, `narration`, `description`, `tags`,
 * `links`, `meta`, `accounts`): locates `id` and `accounts` in wildcard lists
 * (`SELECT * FROM #entries`, `SELECT *, date FROM #entries`, `SELECT date, *
 * FROM #entries`) and positional `ORDER BY` checks (`ORDER BY 16`).
 */
const ENTRIES_STAR_COLUMNS = 16;
const ENTRIES_ID_OFFSET = 0;
const ENTRIES_ACCOUNTS_OFFSET = 15;

type StarLayout =
  { width: number; idAt: number; targets: number[] } | "unknown";

const ENTRIES_STAR_LAYOUT: Exclude<StarLayout, "unknown"> = {
  width: ENTRIES_STAR_COLUMNS,
  idAt: ENTRIES_ID_OFFSET,
  targets: [ENTRIES_ACCOUNTS_OFFSET],
};

/**
 * Expands `own`'s SELECT list given what each bare `*` expands to, returning
 * `"unknown"` when nested wildcards would multiply targets past `own.length`.
 */
function expandStarLayout(own: Own[], star: StarLayout): StarLayout {
  if (star === "unknown") return "unknown";
  const list = selectItems(own);
  let starCount = 0;
  for (const item of list) {
    if (isWildcardItem(item)) starCount += 1;
  }
  if (starCount * star.targets.length > own.length) return "unknown";
  let width = 0;
  let idAt = -1;
  const targets: number[] = [];
  for (const item of list) {
    if (isWildcardItem(item)) {
      if (idAt === -1) idAt = width + star.idAt;
      for (const offset of star.targets) targets.push(width + offset);
      width += star.width;
    } else {
      width += 1;
    }
  }
  return { width, idAt, targets };
}

/**
 * The hidden `id` goes at `insertAt`, the end of the outermost SELECT list,
 * and fills the plain `accounts` items at `items`; or a `*` is filled from
 * its own `id` and `accounts` columns.
 */
type Fill =
  | { kind: "items"; insertAt: number; items: number[] }
  | { kind: "star"; layout: StarLayout };

type Plan =
  | { kind: "none" }
  | { kind: "refuse" }
  | { kind: "answer"; members: Member[]; fill: Fill | undefined };

const NONE: Plan = { kind: "none" };

/** The entry kinds whose `accounts` the engine reads as stock does. */
const ENGINE_AGREES: ReadonlySet<string> = new Set([
  "transaction",
  "commodity",
  "event",
  "query",
  "price",
  "custom",
]);

type Scope = {
  top: boolean;
  own: Own[];
  rows: "entries" | "subquery" | "other";
};

/** How the query reads `accounts` on `#entries`; see the module comment. */
function planEntryAccounts(query: string): Plan {
  if (!/entries/i.test(query)) return NONE;
  const tokens = tokenize(query);
  if (tokens === undefined) return NONE;
  const significant = tokens.filter((token) => token.kind !== "space");
  const rawScopes = selectScopes(significant);
  const parsed: Query = { scopes: rawScopes, significant };
  const scopes: Scope[] = rawScopes
    .map((scope) => ({
      ...scope,
      rows: rowsOf(scope.own, significant),
    }))
    .sort(
      (a, b) => (b.own[0]?.token.start ?? 0) - (a.own[0]?.token.start ?? 0),
    );
  if (!scopes.some((scope) => scope.rows === "entries")) return NONE;
  const members: Member[] = [];
  const starLayouts = new Map<Own[], StarLayout>();
  let fill: Fill | undefined;
  for (const scope of scopes) {
    if (scope.rows === "other") continue;
    const mentions = scope.own.flatMap((_, at) =>
      isMention(scope.own, at, "accounts") ? [at] : [],
    );
    if (scope.rows === "subquery") {
      if (mentions.length > 0) return { kind: "refuse" };
      const inner = subqueryOf(parsed, scope.own);
      const innerLayout =
        inner !== undefined ? starLayouts.get(inner) : undefined;
      if (innerLayout !== undefined && starItem(scope.own)) {
        const layout = expandStarLayout(scope.own, innerLayout);
        if (
          ordersByOrdinal(
            scope.own,
            layout === "unknown" ? [] : layout.targets,
            {
              appendsHidden: false,
              unknownStarLayout: layout === "unknown",
            },
          )
        ) {
          return { kind: "refuse" };
        }
        if (scope.top) fill = { kind: "star", layout };
        else starLayouts.set(scope.own, layout);
      }
      continue;
    }
    if (keepsAgreeingKinds(scope.own)) continue;
    const items: { item: number; alias: string | undefined }[] = [];
    for (const at of mentions) {
      const member = memberAt(scope.own, at);
      if (member !== undefined) {
        members.push(member);
        continue;
      }
      const item = scope.top ? plainItemAt(scope.own, at) : undefined;
      if (item === undefined) return { kind: "refuse" };
      items.push(item);
    }
    if (items.length === 0) {
      if (starItem(scope.own)) {
        const layout = expandStarLayout(scope.own, ENTRIES_STAR_LAYOUT);
        if (
          ordersByOrdinal(
            scope.own,
            layout === "unknown" ? [] : layout.targets,
            {
              appendsHidden: false,
              unknownStarLayout: layout === "unknown",
            },
          )
        ) {
          return { kind: "refuse" };
        }
        if (scope.top) fill = { kind: "star", layout };
        else starLayouts.set(scope.own, layout);
      }
      continue;
    }
    if (
      !answersItems(scope.own) ||
      items.some(
        ({ alias }) =>
          alias !== undefined && readsAlias(scope.own, significant, alias),
      ) ||
      ordersByOrdinal(
        scope.own,
        items.map(({ item }) => item),
      )
    ) {
      return { kind: "refuse" };
    }
    const from = scope.own[fromAt(scope.own)] as Own;
    fill = {
      kind: "items",
      insertAt: query.slice(0, from.token.start).trimEnd().length,
      items: items.map(({ item }) => item),
    };
  }
  return { kind: "answer", members, fill };
}

/** Whether a SELECT reads `#entries` rows, a subquery's, or another table's. */
export function rowsOf(own: Own[], significant: Token[]): Scope["rows"] {
  const from = fromAt(own);
  if (from === -1) return "other";
  const first = own[from + 1]?.token;
  if (first?.text === "(") {
    return isFromSubquery(own, from, significant) ? "subquery" : "other";
  }
  const table = first?.text === "#" ? own[from + 2]?.token : first;
  return table?.kind === "word" && lower(table) === "entries"
    ? "entries"
    : "other";
}

/**
 * Whether a top-level `AND` term of the WHERE keeps only entry kinds whose
 * `accounts` the engine reads as stock does.
 */
export function keepsAgreeingKinds(own: Own[]): boolean {
  const start = own.findIndex(({ clause }) => clause === "where");
  if (start === -1) return false;
  const where: Own[] = [];
  for (
    let at = start + 1;
    at < own.length && own[at]?.clause === "where";
    at += 1
  ) {
    where.push(own[at] as Own);
  }
  if (where.some(({ token, rel }) => rel === 0 && lower(token) === "or")) {
    return false;
  }
  const terms: Token[][] = [[]];
  for (const { token, rel } of where) {
    if (rel === 0 && lower(token) === "and") terms.push([]);
    else terms[terms.length - 1]?.push(token);
  }
  return terms.some(keepsAgreeing);
}

function keepsAgreeing(term: Token[]): boolean {
  const kind = (token: Token | undefined): boolean =>
    token?.kind === "string" && ENGINE_AGREES.has(token.text.slice(1, -1));
  const [a, b, c] = term;
  if (term.length === 3 && b?.text === "=") {
    return (lower(a) === "type" && kind(c)) || (kind(a) && lower(c) === "type");
  }
  if (lower(a) !== "type" || lower(b) !== "in" || c?.text !== "(") return false;
  if (term[term.length - 1]?.text !== ")") return false;
  const list = term.slice(3, -1);
  return (
    list.length % 2 === 1 &&
    list.every((token, at) => (at % 2 === 0 ? kind(token) : token.text === ","))
  );
}
