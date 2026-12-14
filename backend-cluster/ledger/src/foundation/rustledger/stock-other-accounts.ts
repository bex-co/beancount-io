import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import { tokenize } from "./bql-tokens";
import {
  answersItems,
  applyEdits,
  columnName,
  declaresAlias,
  type Edit,
  isMention,
  isWildcardItem,
  lengthAt,
  lower,
  type Member,
  memberAt,
  onlyIndex,
  type Own,
  ordersByOrdinal,
  plainItemAt,
  type PostingRows,
  postingRowsOf,
  type Query,
  readsAlias,
  selectItems,
  selectScopes,
  starItem,
  subqueryOf,
} from "./bql-select-scopes";

/**
 * BQL `other_accounts` read as stock reads it (w31-routine/304).
 *
 * Stock beanquery 0.2.0 defines the column as the other accounts of the
 * transaction, excluding this posting's: `sorted({p.account for p in
 * entry.postings if p is not posting})`. rustledger 0.24.0 leaves out every
 * posting whose account is this posting's account, and on the default table
 * (no `FROM`, or a `FROM` filter) keeps one member per posting. So whenever a
 * transaction names one account on two or more postings (a buy and its cash
 * in one brokerage account, a sale booked against two lots, a charge and its
 * fee on one card), the column is wrong for every posting of it:
 * `'Assets:Broker' IN other_accounts` misses the broker legs, and the fee leg
 * reads `Assets:Broker` twice. A transaction that names each account once
 * reads as stock (the set renderer sorts the members).
 *
 * The engine's postings `id` is the transaction's index in
 * `ledger.getDirectives()`, whose postings are the booked ones (a sale
 * booked against two lots has two), so the service counts each transaction's
 * accounts there ({@link repeatedAccountsOf}). When some transaction names an
 * account twice, a SELECT over postings is answered as stock:
 *
 * - `'X' IN other_accounts` runs as `('X' IN other_accounts OR <the row is
 *   a posting to X of a transaction that names X twice or more>)`, and
 *   `NOT IN` as its `NOT`. The left side is a single string literal.
 *   {@link postingOf} spells the test so it costs little.
 * - `length(other_accounts)` runs as `int(length(other_accounts) + …)`, the
 *   difference to stock's length of each posting of those transactions, by
 *   its account and id. The difference depends on the table: `FROM
 *   #postings` dedupes the members, the default table does not.
 * - A plain `other_accounts` column of the outermost SELECT, with no
 *   `DISTINCT`, `GROUP BY`, `HAVING`, `PIVOT BY` or aggregate, reads stock's
 *   set: `id` and `account` are added to the query as hidden last columns,
 *   and each cell of those transactions is filled from them. A `*` that
 *   carries `id`, `account` and `other_accounts` (`FROM #postings`) is
 *   filled the same way. A subquery's plain column passes through when the
 *   enclosing query neither reads it nor selects `*`.
 * - Every other read (`joinstr(…)`, `findfirst(…, other_accounts)`,
 *   `GROUP BY`, `ORDER BY` or `DISTINCT` on it, an alias or ordinal of the
 *   plain column, the column read through a subquery, a membership test
 *   whose left side is not a literal, …) would be evaluated over the
 *   engine's set, so it is refused before the query runs
 *   ({@link otherAccountsError}), naming the forms that work. Stock itself
 *   refuses `GROUP BY other_accounts` and `DISTINCT` on it.
 *
 * On a ledger whose transactions name each account once, nothing is
 * rewritten or refused. The rewrite runs after the guards, so they read the
 * query as written, and the refusal names the column, not the rewrite.
 * Pinned against stock by the BQL oracle (`scripts/bql-oracle/`,
 * `source: w31-routine/304`). Remove once the engine fills the column as stock does;
 * `verify:rustledger` checks the raw engine and fails when it does.
 */

/** The transactions that name an account on two or more postings. */
export type RepeatedAccounts = {
  /** Each one's posting count per account, by its postings `id`. */
  byId: ReadonlyMap<number, ReadonlyMap<string, number>>;
  /** Their ids, by each account they name twice or more. */
  byAccount: ReadonlyMap<string, readonly number[]>;
};

/**
 * The transactions in `directives` (the engine's postings `id` is the
 * index) that name an account twice or more, with their accounts counted.
 */
export function repeatedAccountsOf(
  directives: readonly DirectiveJson[],
): RepeatedAccounts {
  const byId = new Map<number, Map<string, number>>();
  const byAccount = new Map<string, number[]>();
  directives.forEach((directive, id) => {
    if (directive.type !== "transaction") return;
    const counts = new Map<string, number>();
    for (const { account } of directive.postings) {
      counts.set(account, (counts.get(account) ?? 0) + 1);
    }
    if (counts.size === directive.postings.length) return;
    byId.set(id, counts);
    for (const [account, count] of counts) {
      if (count < 2) continue;
      const ids = byAccount.get(account);
      if (ids === undefined) byAccount.set(account, [id]);
      else ids.push(id);
    }
  });
  return { byId, byAccount };
}

/** Stock's `other_accounts` of a posting to `account`, given its transaction's `counts`. */
function stockOtherAccounts(
  counts: ReadonlyMap<string, number>,
  account: string,
): string[] {
  const accounts = [...counts.keys()].sort();
  return (counts.get(account) ?? 0) >= 2
    ? accounts
    : accounts.filter((other) => other !== account);
}

const REFUSAL =
  "other_accounts is not supported in this form on this ledger: a transaction here names one account on two or more postings (a buy and its cash in one brokerage account, a sale booked against two lots, a charge and its fee on one card), and this engine leaves that account out of other_accounts and lists the others once per posting, where stock beanquery lists every other account once and keeps the posting's own account when another posting names it. The query path answers 'Assets:Cash' IN other_accounts (or NOT IN) with a string literal, length(other_accounts), and a plain other_accounts column of a query with no DISTINCT, GROUP BY or aggregate. joinstr(), findfirst(), GROUP BY, ORDER BY or DISTINCT on the column, its alias or ordinal, and the column read through a subquery are refused.";

/** The query error for a read of `other_accounts` the rewrite cannot answer. */
export function otherAccountsError(
  query: string,
  repeats: () => RepeatedAccounts,
): QueryResult | undefined {
  if (planOtherAccounts(query).kind !== "refuse") return undefined;
  if (repeats().byId.size === 0) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: REFUSAL,
        code: null,
        phase: "query",
        hint: "Use 'X' IN other_accounts, length(other_accounts), or select other_accounts as a plain column.",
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
 * `query` with each membership test and `length()` of `other_accounts`
 * answered as stock, and the hidden `id` and `account` columns added, and
 * `finish`, which fills the `other_accounts` cells of the engine's answer and
 * drops those columns. Both read `repeats` only when the query needs it, and
 * leave the query as written on a ledger where no transaction names an
 * account twice.
 */
export function withStockOtherAccounts(
  query: string,
  repeats: () => RepeatedAccounts,
): { query: string; finish: (result: QueryResult) => QueryResult } {
  const unchanged = { query, finish: (result: QueryResult) => result };
  const plan = planOtherAccounts(query);
  if (plan.kind !== "answer") return unchanged;
  const { byId, byAccount } = repeats();
  if (byId.size === 0) return unchanged;
  const edits: Edit[] = [];
  for (const member of plan.members) {
    const ids = byAccount.get(member.literal);
    if (ids === undefined) continue;
    const widened = `(${member.source} IN other_accounts OR ${postingOf(member.literal, ids)})`;
    edits.push({
      start: member.start,
      end: member.end,
      text: member.negated ? `NOT ${widened}` : widened,
    });
  }
  for (const call of plan.lengths) {
    const terms = lengthTerms(byId, call.rows);
    if (terms === "") continue;
    edits.push({
      start: call.start,
      end: call.end,
      text: `int(length(other_accounts)${terms})`,
    });
  }
  const { fill } = plan;
  if (fill?.kind === "items") {
    edits.push({
      start: fill.insertAt,
      end: fill.insertAt,
      text: ", id, account",
    });
  }
  return {
    query: applyEdits(query, edits),
    finish: (result) =>
      fill === undefined ? result : filled(result, fill, byId),
  };
}

/**
 * The terms that turn the engine's `length(other_accounts)` into stock's on
 * `rows`: for each posting of a transaction that names an account twice,
 * stock's length minus the engine's, grouped by that difference and account.
 */
function lengthTerms(
  byId: RepeatedAccounts["byId"],
  rows: PostingRows,
): string {
  const groups = new Map<number, Map<string, number[]>>();
  for (const [id, counts] of byId) {
    let postings = 0;
    for (const count of counts.values()) postings += count;
    for (const [account, count] of counts) {
      const stock = count >= 2 ? counts.size : counts.size - 1;
      const engine = rows === "default" ? postings - count : counts.size - 1;
      const difference = stock - engine;
      if (difference === 0) continue;
      let byAccount = groups.get(difference);
      if (byAccount === undefined) {
        byAccount = new Map();
        groups.set(difference, byAccount);
      }
      const ids = byAccount.get(account);
      if (ids === undefined) byAccount.set(account, [id]);
      else ids.push(id);
    }
  }
  let terms = "";
  for (const [difference, byAccount] of [...groups].sort(([a], [b]) => a - b)) {
    const postings = [...byAccount]
      .map(([account, ids]) => postingOf(account, ids))
      .join(" OR ");
    const sign = difference < 0 ? "-" : "+";
    terms += ` ${sign} ${Math.abs(difference)} * int(${postings})`;
  }
  return terms;
}

/**
 * Whether the row is a posting to `account` of one of the transactions
 * `ids`, as an engine expression that costs little on any other row.
 *
 * The engine evaluates every member of an `id IN (…)` list on every row,
 * even under `FALSE AND`: over 100,000 postings, a membership test that
 * listed 4,000 ids took 7 s where the column alone took 0.05 s. Two things
 * keep the cost down. `coalesce()` evaluates its second argument only when
 * the first is NULL, and the engine reads a division by zero as NULL, so the
 * id test runs on the postings to `account` alone. And the ids are one
 * anchored regex over `str(id)`, a digit trie ({@link idPattern}), which the
 * engine compiles once. The same test then took 0.12 s, and a `length()` of
 * 8,000 such transactions 0.7 s (in process, Node 22). The BQL oracle fails
 * if the engine stops reading either the way this relies on.
 */
function postingOf(account: string, ids: readonly number[]): string {
  return `coalesce((1 / int(account != '${account}')) = 0, str(id) ~ '${idPattern(ids)}')`;
}

type Trie = Map<string, { end: boolean; next: Trie }>;

/** An anchored regex that matches the decimal text of exactly `ids`. */
export function idPattern(ids: readonly number[]): string {
  const root: Trie = new Map();
  for (const id of ids) {
    let level = root;
    const digits = String(id);
    digits.split("").forEach((digit, at) => {
      let node = level.get(digit);
      if (node === undefined) {
        node = { end: false, next: new Map() };
        level.set(digit, node);
      }
      if (at === digits.length - 1) node.end = true;
      level = node.next;
    });
  }
  return `^${alternatives(root)}$`;
}

/** The regex for the digit strings below `level`. */
function alternatives(level: Trie): string {
  const ends: string[] = [];
  const branches: string[] = [];
  for (const [digit, { end, next }] of [...level].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    if (next.size === 0) {
      ends.push(digit);
      continue;
    }
    const rest = alternatives(next);
    branches.push(end ? `${digit}(?:${rest})?` : `${digit}${rest}`);
  }
  if (ends.length === 1) branches.push(ends[0] as string);
  if (ends.length > 1) branches.push(`[${ends.join("")}]`);
  return branches.length === 1
    ? (branches[0] as string)
    : `(?:${branches.join("|")})`;
}

/** The engine's answer with stock's `other_accounts` cells, without the hidden columns. */
function filled(
  result: QueryResult,
  fill: Fill,
  byId: RepeatedAccounts["byId"],
): QueryResult {
  const { columns } = result;
  let idAt: number;
  let accountAt: number;
  let targets: readonly number[];
  if (fill.kind === "items") {
    idAt = columns.length - 2;
    accountAt = columns.length - 1;
    if (columns[idAt] !== "id" || columns[accountAt] !== "account") {
      return result;
    }
    targets = fill.items;
  } else {
    const onlyId = onlyIndex(columns, "id");
    const onlyAccount = onlyIndex(columns, "account");
    const onlyOther = onlyIndex(columns, "other_accounts");
    if (onlyId !== -1 && onlyAccount !== -1 && onlyOther !== -1) {
      idAt = onlyId;
      accountAt = onlyAccount;
      targets = [onlyOther];
    } else if (
      fill.layout !== "unknown" &&
      columns.length === fill.layout.width &&
      columns[fill.layout.idAt] === "id" &&
      columns[fill.layout.accountAt] === "account" &&
      fill.layout.targets.every(
        (target) => columns[target] === "other_accounts",
      )
    ) {
      idAt = fill.layout.idAt;
      accountAt = fill.layout.accountAt;
      targets = fill.layout.targets;
    } else {
      return result;
    }
  }
  const hidden = fill.kind === "items";
  const rows = result.rows.map((row) => {
    const id = row[idAt];
    const account = row[accountAt];
    const counts = typeof id === "number" ? byId.get(id) : undefined;
    const out = hidden ? row.slice(0, idAt) : [...row];
    if (counts === undefined || typeof account !== "string") return out;
    const stock = stockOtherAccounts(counts, account);
    for (const target of targets) out[target] = [...stock];
    return out;
  });
  return {
    ...result,
    columns: hidden ? columns.slice(0, idAt) : columns,
    rows,
  };
}

/** A `length(other_accounts)` call over `rows`. */
type LengthCall = { start: number; end: number; rows: PostingRows };

/**
 * Shape of `*` over `#postings` (31 columns, with `id` at 1, `account` at 16,
 * and `other_accounts` at 17): locates `other_accounts` in wildcard lists
 * (`SELECT * FROM #postings`, `SELECT *, date FROM #postings`, `SELECT date, *
 * FROM #postings`) and positional `ORDER BY` checks (`ORDER BY 18`).
 */
const POSTINGS_STAR_COLUMNS = 31;
const POSTINGS_ID_OFFSET = 1;
const POSTINGS_ACCOUNT_OFFSET = 16;
const POSTINGS_OTHER_ACCOUNTS_OFFSET = 17;

type StarLayout =
  | { width: number; idAt: number; accountAt: number; targets: number[] }
  | "unknown";

const POSTINGS_STAR_LAYOUT: Exclude<StarLayout, "unknown"> = {
  width: POSTINGS_STAR_COLUMNS,
  idAt: POSTINGS_ID_OFFSET,
  accountAt: POSTINGS_ACCOUNT_OFFSET,
  targets: [POSTINGS_OTHER_ACCOUNTS_OFFSET],
};

type SubqueryTaint =
  | { kind: "items"; names: ReadonlySet<string> }
  | { kind: "star"; names: ReadonlySet<string>; layout: StarLayout };

/** Expands `own`'s wildcard layout and last-wins tainted column names. */
function expandPostingsStar(
  own: Own[],
  star: StarLayout,
  starNames: ReadonlySet<string>,
): { layout: StarLayout; names: Set<string> } {
  const list = selectItems(own);
  const names = new Set<string>();
  let starCount = 0;
  for (const item of list) {
    if (isWildcardItem(item)) {
      starCount += 1;
      for (const name of starNames) names.add(name);
    } else {
      const outName = item.alias ?? columnName(item.expr);
      if (outName !== undefined) names.delete(outName);
    }
  }
  if (star === "unknown" || starCount * star.targets.length > own.length) {
    return { layout: "unknown", names };
  }
  let width = 0;
  let idAt = -1;
  let accountAt = -1;
  const targets: number[] = [];
  for (const item of list) {
    if (isWildcardItem(item)) {
      if (idAt === -1) {
        idAt = width + star.idAt;
        accountAt = width + star.accountAt;
      }
      for (const offset of star.targets) targets.push(width + offset);
      width += star.width;
    } else {
      width += 1;
    }
  }
  return { layout: { width, idAt, accountAt, targets }, names };
}

/**
 * The hidden `id` and `account` go at `insertAt`, the end of the outermost
 * SELECT list, and fill the plain `other_accounts` items at `items`; or a
 * `*` is filled from its own `id`, `account` and `other_accounts` columns.
 */
type Fill =
  | { kind: "items"; insertAt: number; items: number[] }
  | { kind: "star"; layout: StarLayout };

type Plan =
  | { kind: "none" }
  | { kind: "refuse" }
  | {
      kind: "answer";
      members: Member[];
      lengths: LengthCall[];
      fill: Fill | undefined;
    };

const NONE: Plan = { kind: "none" };
const REFUSE: Plan = { kind: "refuse" };

/** How the query reads `other_accounts`; see the module comment. */
function planOtherAccounts(query: string): Plan {
  if (!/other_accounts|\*/i.test(query)) return NONE;
  const tokens = tokenize(query);
  if (tokens === undefined) return NONE;
  const significant = tokens.filter((token) => token.kind !== "space");
  const members: Member[] = [];
  const lengths: LengthCall[] = [];
  const rawScopes = selectScopes(significant);
  const parsed: Query = { scopes: rawScopes, significant };
  const scopes = [...rawScopes].sort(
    (a, b) => (b.own[0]?.token.start ?? 0) - (a.own[0]?.token.start ?? 0),
  );
  const taintedOut = new Map<Own[], SubqueryTaint>();
  let fill: Fill | undefined;
  for (const { top, own } of scopes) {
    const rows = postingRowsOf(own, significant);
    if (rows === "other") continue;
    const mentions = own.flatMap((_, at) =>
      isMention(own, at, "other_accounts") ? [at] : [],
    );
    if (rows === "subquery") {
      if (mentions.length > 0) return REFUSE;
      const inner = subqueryOf(parsed, own);
      const innerTaint =
        inner !== undefined ? taintedOut.get(inner) : undefined;
      if (innerTaint === undefined) continue;
      for (let at = 0; at < own.length; at += 1) {
        const token = own[at]?.token;
        if (token?.kind !== "word") continue;
        const name = lower(token);
        if (innerTaint.names.has(name) && isMention(own, at, name)) {
          return REFUSE;
        }
      }
      if (starItem(own)) {
        if (innerTaint.kind === "items") return REFUSE;
        const { layout, names } = expandPostingsStar(
          own,
          innerTaint.layout,
          innerTaint.names,
        );
        if (
          ordersByOrdinal(own, layout === "unknown" ? [] : layout.targets, {
            appendsHidden: false,
            unknownStarLayout: layout === "unknown",
          })
        ) {
          return REFUSE;
        }
        if (top) fill = { kind: "star", layout };
        else taintedOut.set(own, { kind: "star", names, layout });
      }
      continue;
    }
    const items: { item: number; alias: string | undefined }[] = [];
    let edits = 0;
    for (const at of mentions) {
      const member = memberAt(own, at);
      if (member !== undefined) {
        members.push(member);
        edits += 1;
        continue;
      }
      const call = lengthAt(own, at);
      if (call !== undefined) {
        lengths.push({ ...call, rows });
        edits += 1;
        continue;
      }
      const item = plainItemAt(own, at);
      if (item === undefined) return REFUSE;
      items.push(item);
    }
    // The rewrite reads the posting's own `account` and `id`.
    if (
      edits > 0 &&
      (declaresAlias(own, "account") || declaresAlias(own, "id"))
    ) {
      return REFUSE;
    }
    if (
      items.some(
        ({ alias }) =>
          alias !== undefined && readsAlias(own, significant, alias),
      )
    ) {
      return REFUSE;
    }
    if (items.length === 0) {
      // The default table's `*` carries no `other_accounts`.
      if (rows === "postings" && starItem(own)) {
        const { layout, names } = expandPostingsStar(
          own,
          POSTINGS_STAR_LAYOUT,
          new Set(["other_accounts"]),
        );
        if (
          ordersByOrdinal(own, layout === "unknown" ? [] : layout.targets, {
            appendsHidden: false,
            unknownStarLayout: layout === "unknown",
          })
        ) {
          return REFUSE;
        }
        if (top) fill = { kind: "star", layout };
        else taintedOut.set(own, { kind: "star", names, layout });
      }
      continue;
    }
    if (!answersItems(own)) return REFUSE;
    if (!top) {
      const itemNames = new Map(
        items.map(({ item, alias }) => [item, alias ?? "other_accounts"]),
      );
      const outNames = new Set<string>();
      selectItems(own).forEach((item, index) => {
        const taintedName = itemNames.get(index);
        if (taintedName !== undefined) {
          outNames.add(taintedName);
          return;
        }
        const outName = item.alias ?? columnName(item.expr);
        if (outName !== undefined) outNames.delete(outName);
      });
      taintedOut.set(own, { kind: "items", names: outNames });
      continue;
    }
    if (
      ordersByOrdinal(
        own,
        items.map(({ item }) => item),
      )
    ) {
      return REFUSE;
    }
    fill = {
      kind: "items",
      insertAt: query.slice(0, selectListEnd(own, query)).trimEnd().length,
      items: items.map(({ item }) => item),
    };
  }
  if (members.length === 0 && lengths.length === 0 && fill === undefined) {
    return NONE;
  }
  return { kind: "answer", members, lengths, fill };
}

/** Where the outermost SELECT list ends: its first clause, a `;`, or the end. */
function selectListEnd(own: Own[], query: string): number {
  const end = own.find(
    ({ token, rel, clause }, at) =>
      at > 0 && (clause !== "select" || (rel === 0 && token.text === ";")),
  );
  return end?.token.start ?? query.length;
}
