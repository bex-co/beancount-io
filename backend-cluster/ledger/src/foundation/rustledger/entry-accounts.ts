import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import { type Token, tokenize } from "./bql-tokens";

/**
 * `accounts` on `#entries` read as stock reads it (w31/249).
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
 * BQL oracle (`scripts/bql-oracle/`, `source: w31/249`). Remove once the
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
    idAt = onlyIndex(columns, "id");
    const at = onlyIndex(columns, "accounts");
    if (idAt === -1 || at === -1) return result;
    targets = [at];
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

function onlyIndex(columns: readonly string[], name: string): number {
  const at = columns.indexOf(name);
  return at !== -1 && columns.indexOf(name, at + 1) === -1 ? at : -1;
}

type Edit = { start: number; end: number; text: string };

function applyEdits(query: string, edits: Edit[]): string {
  if (edits.length === 0) return query;
  edits.sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    out += query.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return out + query.slice(cursor);
}

/** A `<literal> [NOT] IN accounts` span. */
type Member = {
  start: number;
  end: number;
  /** The literal's text, quotes included. */
  source: string;
  /** The account it names. */
  literal: string;
  negated: boolean;
};

/**
 * The hidden `id` goes at `insertAt`, the end of the outermost SELECT list,
 * and fills the plain `accounts` items at `items`; or a `*` is filled from
 * its own `id` and `accounts` columns.
 */
type Fill =
  { kind: "items"; insertAt: number; items: number[] } | { kind: "star" };

type Plan =
  | { kind: "none" }
  | { kind: "refuse" }
  | { kind: "answer"; members: Member[]; fill: Fill | undefined };

const NONE: Plan = { kind: "none" };

type Clause =
  | "select"
  | "from"
  | "where"
  | "group"
  | "having"
  | "order"
  | "pivot"
  | "limit";

const CLAUSES: ReadonlySet<string> = new Set<Clause>([
  "from",
  "where",
  "group",
  "having",
  "order",
  "pivot",
  "limit",
]);

/** The entry kinds whose `accounts` the engine reads as stock does. */
const ENGINE_AGREES: ReadonlySet<string> = new Set([
  "transaction",
  "commodity",
  "event",
  "query",
  "price",
  "custom",
]);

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

/** Words a membership test's literal may follow. */
const BEFORE_MEMBER: ReadonlySet<string> = new Set([
  "select",
  "distinct",
  "all",
  "where",
  "and",
  "or",
  "not",
  "by",
  "having",
]);

/** Words that may follow a membership test. */
const AFTER_MEMBER: ReadonlySet<string> = new Set([
  ...CLAUSES,
  "and",
  "or",
  "as",
  "asc",
  "desc",
]);

/** A token of one SELECT, with its parenthesis depth inside that SELECT. */
type Own = { token: Token; rel: number; clause: Clause };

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
  const scopes = scopesOf(significant);
  if (!scopes.some((scope) => scope.rows === "entries")) return NONE;
  const members: Member[] = [];
  let fill: Fill | undefined;
  for (const scope of scopes) {
    if (scope.rows === "other") continue;
    const mentions = scope.own.flatMap((_, at) =>
      isMention(scope.own, at) ? [at] : [],
    );
    if (scope.rows === "subquery") {
      if (mentions.length > 0) return { kind: "refuse" };
      if (scope.top && starItem(scope.own)) fill = { kind: "star" };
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
      if (scope.top && starItem(scope.own)) fill = { kind: "star" };
      continue;
    }
    if (
      !answersItems(scope.own) ||
      items.some(
        ({ alias }) => alias !== undefined && readsAlias(significant, alias),
      ) ||
      ordersByOrdinal(
        scope.own,
        items.map(({ item }) => item),
      )
    ) {
      return { kind: "refuse" };
    }
    const from = scope.own.find(
      ({ token, rel }) => rel === 0 && lower(token) === "from",
    ) as Own;
    fill = {
      kind: "items",
      insertAt: query.slice(0, from.token.start).trimEnd().length,
      items: items.map(({ item }) => item),
    };
  }
  return { kind: "answer", members, fill };
}

/**
 * Each SELECT's own tokens: a subquery's tokens belong to its SELECT, the
 * parentheses around it to the enclosing one.
 */
function scopesOf(significant: Token[]): Scope[] {
  const open: { depth: number; top: boolean; own: Own[] }[] = [];
  const closed: { depth: number; top: boolean; own: Own[] }[] = [];
  let depth = 0;
  for (const token of significant) {
    if (token.text === ")") {
      depth -= 1;
      while ((open[open.length - 1]?.depth ?? -1) > depth) {
        closed.push(open.pop() as (typeof open)[number]);
      }
    }
    if (lower(token) === "select") {
      open.push({
        depth,
        top: open.length === 0 && closed.length === 0,
        own: [],
      });
    }
    const scope = open[open.length - 1];
    if (scope !== undefined) {
      const rel = depth - scope.depth;
      const word = lower(token);
      const previous = scope.own[scope.own.length - 1];
      const clause =
        rel === 0 && CLAUSES.has(word)
          ? (word as Clause)
          : (previous?.clause ?? "select");
      scope.own.push({ token, rel, clause });
    }
    if (token.text === "(") depth += 1;
  }
  return [...closed, ...open].map(({ top, own }) => ({
    top,
    own,
    rows: rowsOf(own),
  }));
}

function rowsOf(own: Own[]): Scope["rows"] {
  const from = own.findIndex(
    ({ token, rel }) => rel === 0 && lower(token) === "from",
  );
  if (from === -1) return "other";
  const first = own[from + 1]?.token;
  if (first?.text === "(") return "subquery";
  const table = first?.text === "#" ? own[from + 2]?.token : first;
  return table?.kind === "word" && lower(table) === "entries"
    ? "entries"
    : "other";
}

/** Whether `own[at]` reads the `accounts` column. */
function isMention(own: Own[], at: number): boolean {
  const token = own[at]?.token;
  if (token?.kind !== "word" || lower(token) !== "accounts") return false;
  const previous = own[at - 1]?.token;
  const next = own[at + 1]?.token;
  if (previous?.text === "." || next?.text === "(" || next?.text === ".") {
    return false;
  }
  return !(previous !== undefined && lower(previous) === "as");
}

/** The `<literal> [NOT] IN accounts` that ends at `own[at]`, if it is one. */
function memberAt(own: Own[], at: number): Member | undefined {
  const accounts = own[at]?.token as Token;
  if (lower(own[at - 1]?.token) !== "in") return undefined;
  let literalAt = at - 2;
  const negated = lower(own[literalAt]?.token) === "not";
  if (negated) literalAt -= 1;
  const literal = own[literalAt]?.token;
  if (literal?.kind !== "string") return undefined;
  const before = own[literalAt - 1]?.token;
  if (
    before !== undefined &&
    before.text !== "(" &&
    before.text !== "," &&
    !(before.kind === "word" && BEFORE_MEMBER.has(lower(before)))
  ) {
    return undefined;
  }
  const after = own[at + 1]?.token;
  if (
    after !== undefined &&
    after.text !== ")" &&
    after.text !== "," &&
    after.text !== ";" &&
    !(after.kind === "word" && AFTER_MEMBER.has(lower(after)))
  ) {
    return undefined;
  }
  return {
    start: literal.start,
    end: accounts.end,
    source: literal.text,
    literal: literal.text.slice(1, -1),
    negated,
  };
}

/** The position and alias of a plain `accounts` SELECT item at `own[at]`. */
function plainItemAt(
  own: Own[],
  at: number,
): { item: number; alias: string | undefined } | undefined {
  const { rel, clause } = own[at] as Own;
  if (rel !== 0 || clause !== "select") return undefined;
  if (!startsItem(own[at - 1]?.token)) return undefined;
  let alias: string | undefined;
  if (lower(own[at + 1]?.token) === "as") {
    const name = own[at + 2]?.token;
    if (name?.kind !== "word" || !endsItem(own[at + 3]?.token)) {
      return undefined;
    }
    alias = lower(name);
  } else if (!endsItem(own[at + 1]?.token)) {
    return undefined;
  }
  const item = own
    .slice(0, at)
    .filter(
      (o) => o.rel === 0 && o.clause === "select" && o.token.text === ",",
    ).length;
  return { item, alias };
}

/** Whether the SELECT answers row by row, so a cell can be filled by its id. */
function answersItems(own: Own[]): boolean {
  if (lower(own[1]?.token) === "distinct" || starItem(own)) return false;
  return !own.some(
    ({ token, rel, clause }, at) =>
      (rel === 0 &&
        (clause === "group" || clause === "having" || clause === "pivot")) ||
      (clause === "select" &&
        AGGREGATES.has(lower(token)) &&
        own[at + 1]?.token.text === "("),
  );
}

/** Whether the SELECT list holds a bare `*`. */
function starItem(own: Own[]): boolean {
  return own.some(
    ({ token, rel, clause }, at) =>
      rel === 0 &&
      clause === "select" &&
      token.text === "*" &&
      startsItem(own[at - 1]?.token) &&
      endsItem(own[at + 1]?.token),
  );
}

/** Whether the alias of a plain `accounts` item is read anywhere else. */
function readsAlias(significant: Token[], alias: string): boolean {
  return (
    significant.filter(
      (token, at) =>
        token.kind === "word" &&
        lower(token) === alias &&
        significant[at - 1]?.text !== ".",
    ).length > 1
  );
}

/**
 * Whether an `ORDER BY` ordinal reads a plain `accounts` item by position,
 * or would read the hidden `id` the fill appends. Stock resolves an ordinal
 * against the visible items and refuses one past the end (`invalid ORDER-BY
 * column index`); the appended column would rescue exactly that ordinal and
 * sort by entry id instead, answering where stock refuses.
 */
function ordersByOrdinal(own: Own[], items: number[]): boolean {
  // The visible SELECT width: its own commas plus one. Only explicit lists
  // reach here (a star refuses in answersItems before this runs).
  const width =
    own.filter(
      ({ token, rel, clause }) =>
        rel === 0 && clause === "select" && token.text === ",",
    ).length + 1;
  return own.some(({ token, rel, clause }, at) => {
    if (rel !== 0 || clause !== "order" || !/^\d+$/.test(token.text)) {
      return false;
    }
    const previous = lower(own[at - 1]?.token);
    if (previous !== "by" && previous !== ",") return false;
    const index = Number(token.text) - 1;
    return index >= width || items.includes(index);
  });
}

/**
 * Whether a top-level `AND` term of the WHERE keeps only entry kinds whose
 * `accounts` the engine reads as stock does.
 */
function keepsAgreeingKinds(own: Own[]): boolean {
  const where = own.filter(
    ({ token, clause }) => clause === "where" && lower(token) !== "where",
  );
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

/** Whether a SELECT list item starts after `token`. */
function startsItem(token: Token | undefined): boolean {
  if (token === undefined) return false;
  if (token.text === ",") return true;
  const word = lower(token);
  return word === "select" || word === "distinct" || word === "all";
}

/** Whether a SELECT list item ends before `token`. */
function endsItem(token: Token | undefined): boolean {
  if (token === undefined) return true;
  if (token.text === "," || token.text === ")" || token.text === ";") {
    return true;
  }
  return token.kind === "word" && CLAUSES.has(lower(token));
}

function lower(token: Token | undefined): string {
  return token?.kind === "word" ? token.text.toLowerCase() : "";
}
