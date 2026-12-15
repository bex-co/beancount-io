import { stripBlockComments } from "./bql-guard-scans";
import {
  isParenthesizedSelect,
  rowsAfterFrom,
  type Token,
  tokenize,
} from "./bql-tokens";
import { TABLE_COLUMNS } from "./quoted-column-guard";

/**
 * A query read one SELECT at a time, for the rewrites that answer a set
 * column the engine reads differently from stock (`entry-accounts.ts`,
 * `stock-other-accounts.ts`, `stock-posting-accounts.ts`): which SELECT a
 * token belongs to, which clause it sits in, and the item shapes those
 * rewrites can answer.
 */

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

/** BQL clause order: a genuine clause never transitions backward. */
const CLAUSE_RANK: Readonly<Record<Clause, number>> = {
  select: 0,
  from: 1,
  where: 2,
  group: 3,
  having: 4,
  order: 5,
  pivot: 6,
  limit: 7,
};

/** Clauses spelled `<keyword> BY`. */
const BY_CLAUSES: ReadonlySet<string> = new Set(["group", "order", "pivot"]);

/**
 * Syntactic role of the previous `rel === 0` token in a SELECT scope, so a
 * keyword alias (`AS from`, `AS select`, `AS as`), qualified field (`.from`),
 * sigilled table (`#from`), or column reference (`SELECT from FROM …`,
 * `GROUP BY from, balance`, `GROUP BY limit, balance`) is never mistaken for
 * a clause or scope opener (w31-routine/544).
 */
type TokenRole = "as" | "qual" | "clause-by" | "prefix" | "value";

/**
 * Punctuation at `rel === 0` that introduces an operand rather than ending a
 * term. `*` is handled separately (wildcard after `SELECT`/`DISTINCT`/`ALL`/`,`,
 * multiplication after a value).
 */
const OPERAND_PREFIX_PUNCT: ReadonlySet<string> = new Set([
  ",",
  "(",
  "[",
  ";",
  "=",
  "!",
  "<",
  ">",
  "~",
  "+",
  "-",
  "/",
  "%",
]);

/** Words that introduce an operand when not themselves aliased or qualified. */
const OPERAND_PREFIX_WORDS: ReadonlySet<string> = new Set([
  "and",
  "or",
  "not",
  "in",
  "is",
  "like",
  "between",
  "on",
  "at",
  "case",
  "when",
  "then",
  "else",
]);

/** Punctuation that can never immediately follow a `SELECT`/`FROM`/`WHERE`/`HAVING` keyword. */
const NON_CLAUSE_NEXT_PUNCT: ReadonlySet<string> = new Set([
  ".",
  "[",
  "]",
  ",",
  "=",
  "!",
  "<",
  ">",
  "~",
  "/",
  "%",
]);

/** Binary/postfix words that can never immediately follow `SELECT`/`FROM`/`WHERE`/`HAVING`. */
const NON_CLAUSE_NEXT_WORDS: ReadonlySet<string> = new Set([
  "as",
  "and",
  "or",
  "in",
  "is",
  "like",
  "between",
  "asc",
  "desc",
  "by",
  "on",
]);

/** Words that may precede a parenthesized `(SELECT …)` without being a function call. */
const SUBQUERY_PAREN_PREV_WORDS: ReadonlySet<string> = new Set([
  "from",
  "where",
  "having",
  "select",
  "distinct",
  "all",
  "any",
  "in",
  "exists",
  "and",
  "or",
  "not",
  "by",
  "case",
  "when",
  "then",
  "else",
  "union",
  "intersect",
  "except",
]);

/** Words before `(` that allow `(SELECT * …)` / `(SELECT -1 …)` subquery starts. */
const SUBQUERY_OPENER_WORDS: ReadonlySet<string> = new Set([
  "from",
  "in",
  "exists",
  "any",
  "all",
  "union",
  "intersect",
  "except",
]);

const QUOTED_IDENT = /^"[A-Za-z_][\w$]*"$/;

/** Lowercased alias name after `AS`, accepting bare words and `"ident"` quotes. */
export function aliasName(token: Token | undefined): string | undefined {
  if (token === undefined) return undefined;
  if (token.kind === "word") return token.text.toLowerCase();
  if (token.kind === "string" && QUOTED_IDENT.test(token.text)) {
    return token.text.slice(1, -1).toLowerCase();
  }
  return undefined;
}

/** Clause/keyword tokens (`SELECT`, `FROM`, `WHERE`, `GROUP`/`ORDER`/`PIVOT` `BY`, `HAVING`, `LIMIT`, `AS`) recorded during `selectScopes`. */
const keywordTokensOf = new WeakMap<Token[], Set<Token>>();

/** Whether `token` was parsed as a SQL clause/alias keyword in `significant`. */
export function isKeywordToken(significant: Token[], token: Token): boolean {
  return keywordTokensOf.get(significant)?.has(token) === true;
}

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
export type Own = { token: Token; rel: number; clause: Clause };

/** One SELECT: whether it is the outermost, and its own tokens. */
export type SelectScope = { top: boolean; own: Own[] };

type OpenScope = {
  depth: number;
  top: boolean;
  own: Own[];
  role: TokenRole;
};

/**
 * Each SELECT's own tokens: a subquery's tokens belong to its SELECT, the
 * parentheses around it to the enclosing one.
 */
export function selectScopes(significant: Token[]): SelectScope[] {
  const open: OpenScope[] = [];
  const closed: OpenScope[] = [];
  const beforeOpen: (Token | undefined)[] = [];
  const keywords = new Set<Token>();
  let depth = 0;
  for (let at = 0; at < significant.length; at += 1) {
    const token = significant[at] as Token;
    const next = significant[at + 1];
    if (token.text === ")") {
      depth -= 1;
      if (beforeOpen.length > 0) beforeOpen.pop();
      // A `)` past every open SELECT closes none: comparing an empty stack's
      // -1 with a depth below it pushed `undefined` until the array outgrew
      // memory, gigabytes and seconds later (w31-routine/379).
      while (open.length > 0 && (open[open.length - 1]?.depth ?? 0) > depth) {
        closed.push(open.pop() as OpenScope);
      }
    }
    const word = lower(token);
    const opensSelect =
      word === "select" &&
      isSelectOpener(significant, at, open, beforeOpen, keywords);
    if (opensSelect) {
      if (significant[at - 1]?.text === ";") {
        while (
          open.length > 0 &&
          (open[open.length - 1]?.depth ?? 0) >= depth
        ) {
          closed.push(open.pop() as OpenScope);
        }
      }
      open.push({
        depth,
        top: open.length === 0 && closed.length === 0,
        own: [],
        role: "prefix",
      });
      keywords.add(token);
    }
    const scope = open[open.length - 1];
    if (scope !== undefined) {
      const rel = depth - scope.depth;
      const previous = scope.own[scope.own.length - 1];
      const current = previous?.clause ?? "select";
      const openedClause =
        !opensSelect &&
        rel === 0 &&
        CLAUSES.has(word) &&
        isClauseOpener(word as Clause, current, scope.role, next);
      const clause = openedClause ? (word as Clause) : current;
      const isFirstAfterSelect = scope.own.length === 1;
      scope.own.push({ token, rel, clause });
      if (rel === 0) {
        if (opensSelect) {
          scope.role = "prefix";
        } else {
          const prevRole = scope.role;
          if (openedClause) keywords.add(token);
          if (prevRole === "clause-by" && word === "by") keywords.add(token);
          scope.role = nextRole(
            token,
            word,
            clause,
            prevRole,
            openedClause,
            isFirstAfterSelect,
            previous?.token,
            next,
          );
          if (scope.role === "as") keywords.add(token);
        }
      }
    }
    if (token.text === "(") {
      const prev = significant[at - 1];
      beforeOpen.push(
        prev?.text === "(" ? beforeOpen[beforeOpen.length - 1] : prev,
      );
      depth += 1;
    }
  }
  keywordTokensOf.set(significant, keywords);
  return [...closed, ...open].map(({ top, own }) => ({ top, own }));
}

function isSelectOpener(
  significant: readonly Token[],
  at: number,
  open: readonly OpenScope[],
  beforeOpen: readonly (Token | undefined)[],
  keywords: ReadonlySet<Token>,
): boolean {
  const prev = significant[at - 1];
  const next = significant[at + 1];
  if (
    prev !== undefined &&
    (prev.text === "." || prev.text === "#" || lower(prev) === "as")
  ) {
    return false;
  }
  if (
    open.length === 0 &&
    (prev === undefined ||
      prev.text === ";" ||
      prev.text === "/" ||
      lower(prev) === "explain")
  ) {
    return true;
  }
  if (next !== undefined) {
    if (
      NON_CLAUSE_NEXT_PUNCT.has(next.text) ||
      next.text === ")" ||
      next.text === ";"
    ) {
      return false;
    }
    if (next.kind === "word") {
      const nextWord = lower(next);
      if (NON_CLAUSE_NEXT_WORDS.has(nextWord)) return false;
      if (nextWord === "not") {
        const afterNot = lower(significant[at + 2]);
        if (
          afterNot === "in" ||
          afterNot === "like" ||
          afterNot === "between"
        ) {
          return false;
        }
      }
    }
  }
  if (open.length === 0) {
    return (
      prev === undefined ||
      prev.text === ";" ||
      prev.text === "(" ||
      prev.text === "/" ||
      lower(prev) === "explain"
    );
  }
  if (prev?.text === ";") return true;
  if (prev?.text !== "(") return false;
  const outer = beforeOpen[beforeOpen.length - 1];
  if (outer?.kind === "word") {
    const outerWord = lower(outer);
    if (!SUBQUERY_PAREN_PREV_WORDS.has(outerWord)) return false;
    if (outerWord === "from" && !keywords.has(outer)) return false;
  }
  if (next?.text === "+" || next?.text === "-" || next?.text === "*") {
    if (outer === undefined || outer.text === ";") return true;
    if (outer.kind !== "word") return false;
    const outerWord = lower(outer);
    if (!SUBQUERY_OPENER_WORDS.has(outerWord)) return false;
    if (outerWord === "from" && !keywords.has(outer)) return false;
  }
  return true;
}

function isClauseOpener(
  word: Clause,
  current: Clause,
  role: TokenRole,
  next: Token | undefined,
): boolean {
  if (role !== "value") return false;
  if (CLAUSE_RANK[word] <= CLAUSE_RANK[current]) return false;
  if (BY_CLAUSES.has(word)) return lower(next) === "by";
  if (word === "limit") {
    return next !== undefined && /^\d+$/.test(next.text);
  }
  if (next === undefined) return word === "from";
  if (NON_CLAUSE_NEXT_PUNCT.has(next.text) || next.text === "*") {
    return false;
  }
  return !(next.kind === "word" && NON_CLAUSE_NEXT_WORDS.has(lower(next)));
}

function nextRole(
  token: Token,
  word: string,
  clause: Clause,
  prevRole: TokenRole,
  openedClause: boolean,
  isFirstAfterSelect: boolean,
  prevToken: Token | undefined,
  next: Token | undefined,
): TokenRole {
  if (openedClause) {
    return BY_CLAUSES.has(word) ? "clause-by" : "prefix";
  }
  if (prevRole === "as" || prevRole === "qual") {
    return "value";
  }
  if (prevRole === "clause-by" && word === "by") {
    return "prefix";
  }
  if (token.text === "." || token.text === "#") {
    return "qual";
  }
  if (token.kind === "word") {
    if (word === "as" && prevRole === "value") return "as";
    if (
      isFirstAfterSelect &&
      (word === "distinct" ||
        (word === "all" &&
          next !== undefined &&
          !NON_CLAUSE_NEXT_PUNCT.has(next.text) &&
          next.text !== ")" &&
          next.text !== ";" &&
          !(
            next.kind === "word" &&
            (NON_CLAUSE_NEXT_WORDS.has(lower(next)) || CLAUSES.has(lower(next)))
          )))
    ) {
      return "prefix";
    }
    if (OPERAND_PREFIX_WORDS.has(word)) {
      const prevWord = lower(prevToken);
      if (
        prevRole === "prefix" &&
        word !== "not" &&
        word !== "case" &&
        prevWord !== "not" &&
        prevWord !== "case"
      ) {
        return "value";
      }
      return "prefix";
    }
    return "value";
  }
  if (token.text === "*") {
    return clause === "select" && prevRole === "prefix" ? "value" : "prefix";
  }
  return OPERAND_PREFIX_PUNCT.has(token.text) ? "prefix" : "value";
}

/** The query's SELECTs, and its tokens to find a subquery's SELECT by. */
export type Query = { scopes: SelectScope[]; significant: Token[] };

/**
 * Each SELECT's own tokens, the last to start first. A `FROM (SELECT …)`
 * starts after the SELECT that reads it, so in this order each subquery comes
 * before the SELECT whose `*` stands for its columns.
 */
export function latestFirst(scopes: SelectScope[]): Own[][] {
  const startOf = (own: Own[]): number => own[0]?.token.start ?? 0;
  return scopes.map(({ own }) => own).sort((a, b) => startOf(b) - startOf(a));
}

/** One SELECT item: its expression, and the name `AS` gives it. */
type Item = { expr: Own[]; alias: string | undefined };

/**
 * Each SELECT's items and FROM subquery, read once: a guard reads them for
 * each of its keys, and reading them again for each costs time that grows
 * with the square of the query's length (w31-routine/379).
 */
const itemsOf = new WeakMap<Own[], Item[]>();
const subqueries = new WeakMap<Own[], Own[] | undefined>();

/** The SELECT's items, after any `DISTINCT` or `ALL`. */
export function selectItems(own: Own[]): Item[] {
  const known = itemsOf.get(own);
  if (known !== undefined) return known;
  const list: Own[] = [];
  for (let i = 1; i < own.length; i += 1) {
    const entry = own[i] as Own;
    if (entry.clause !== "select") continue;
    if (entry.rel === 0 && entry.token.text === ";") break;
    list.push(entry);
  }
  const modifier = lower(list[0]?.token);
  if (
    (modifier === "distinct" || modifier === "all") &&
    list.length > 1 &&
    list[1]?.token.text !== "," &&
    lower(list[1]?.token) !== "as"
  ) {
    list.shift();
  }
  const items = splitAtCommas(list).map((expr) => {
    const n = expr.length;
    const alias =
      n >= 3 && lower(expr[n - 2]?.token) === "as"
        ? aliasName(expr[n - 1]?.token)
        : undefined;
    return alias !== undefined
      ? { expr: expr.slice(0, n - 2), alias }
      : { expr, alias: undefined };
  });
  itemsOf.set(own, items);
  return items;
}

/** `entries` split at the commas `depth` parentheses deep in their SELECT. */
function splitAtCommas(entries: Own[], depth = 0): Own[][] {
  const parts: Own[][] = [[]];
  for (const entry of entries) {
    if (entry.rel === depth && entry.token.text === ",") parts.push([]);
    else parts[parts.length - 1]?.push(entry);
  }
  return parts;
}

/** The own tokens of the SELECT in this SELECT's `FROM (…)`, if it has one. */
export function subqueryOf(query: Query, own: Own[]): Own[] | undefined {
  if (subqueries.has(own)) return subqueries.get(own);
  const from = fromAt(own);
  const open = own[from + 1]?.token;
  let inner: Own[] | undefined;
  if (from !== -1 && open?.text === "(") {
    const { significant, scopes } = query;
    let at = offsetsOf(significant).get(open);
    if (at !== undefined) {
      at += 1;
      while (significant[at]?.text === "(") at += 1;
      const first = significant[at];
      inner = first === undefined ? undefined : firstOwnOf(scopes).get(first);
    }
  }
  subqueries.set(own, inner);
  return inner;
}

/**
 * Each token's offset in a query's tokens, and each SELECT's tokens by its
 * first token (the first SELECT to start there), read once per query: a
 * subquery found by reading them again for each SELECT costs time that
 * grows with the square of the query's length (w31-routine/381).
 */
const offsets = new WeakMap<Token[], Map<Token, number>>();
const firstOwns = new WeakMap<SelectScope[], Map<Token, Own[]>>();

function offsetsOf(significant: Token[]): Map<Token, number> {
  let known = offsets.get(significant);
  if (known === undefined) {
    known = new Map();
    for (const [at, token] of significant.entries()) {
      if (!known.has(token)) known.set(token, at);
    }
    offsets.set(significant, known);
  }
  return known;
}

function firstOwnOf(scopes: SelectScope[]): Map<Token, Own[]> {
  let known = firstOwns.get(scopes);
  if (known === undefined) {
    known = new Map();
    for (const { own } of scopes) {
      const first = own[0]?.token;
      if (first !== undefined && !known.has(first)) known.set(first, own);
    }
    firstOwns.set(scopes, known);
  }
  return known;
}

/**
 * The names a SELECT's items answer to: the last item each `AS` name is
 * given, the last output column per name (either an explicit `AS` item or a
 * bare column, with its 0-based SELECT-item index), and the 0-based index of
 * the last `*` item (or -1). Both stock beanquery 0.2.0 and rustledger 0.24.0
 * resolve duplicate `AS` aliases and duplicate subquery output column names
 * last-wins (w31-routine/610). Read once per SELECT: finding an item among
 * them for each key that names one costs time that grows with the square of
 * the query's length (w31-routine/381).
 */
type ItemNames = {
  aliased: Map<string, Own[]>;
  /** Whether the last `AS <name>` alias expression is an identity alias (`<name>` / `(<name>)`). */
  aliasedSelf: Map<string, boolean>;
  columns: Map<string, { value: Own[] | "passed"; at: number }>;
  lastStar: number;
};

/** Columns `SELECT *` expands on the default postings table (no explicit table). */
const DEFAULT_POSTINGS_STAR: ReadonlySet<string> = new Set([
  "date",
  "flag",
  "payee",
  "narration",
  "account",
  "position",
]);

const itemNamesOf = new WeakMap<Own[], ItemNames>();
const starColumnsOf = new WeakMap<
  SelectScope[],
  Map<Own[], Map<string, boolean>>
>();
const subqueryShadowedOf = new WeakMap<
  SelectScope[],
  Map<Own[], Map<string, boolean>>
>();

function itemNames(own: Own[]): ItemNames {
  const known = itemNamesOf.get(own);
  if (known !== undefined) return known;
  const names: ItemNames = {
    aliased: new Map(),
    aliasedSelf: new Map(),
    columns: new Map(),
    lastStar: -1,
  };
  selectItems(own).forEach(({ expr, alias }, at) => {
    if (alias !== undefined) {
      names.aliased.set(alias, expr);
      names.aliasedSelf.set(alias, columnName(expr) === alias);
      names.columns.set(alias, { value: expr, at });
      return;
    }
    const name = columnName(expr);
    if (name !== undefined) names.columns.set(name, { value: "passed", at });
    if (expr.length === 1 && expr[0]?.token.text === "*") names.lastStar = at;
  });
  itemNamesOf.set(own, names);
  return names;
}

/** Whether a `*` item in `own` (whose FROM is not a subquery) exports `name`. */
export function tableStarHas(
  own: Own[],
  significant: Token[],
  name: string,
): boolean {
  const rows = postingRowsOf(own, significant);
  if (rows === "default") return DEFAULT_POSTINGS_STAR.has(name);
  if (rows === "postings") {
    return (
      name === "account_balance" ||
      TABLE_COLUMNS.get("postings")?.has(name) === true
    );
  }
  const from = fromAt(own);
  if (from === -1) return false;
  const first = own[from + 1]?.token;
  const table = first?.text === "#" ? own[from + 2]?.token : first;
  return TABLE_COLUMNS.get(lower(table))?.has(name) === true;
}

/**
 * Whether a `*` item in `scope` expands a column named `name` from its
 * underlying table or nested subquery, iterative and memoized per query so
 * deeply nested subqueries stay O(n).
 */
function starProvides(query: Query, scope: Own[], name: string): boolean {
  let byScope = starColumnsOf.get(query.scopes);
  if (byScope === undefined) {
    byScope = new Map();
    starColumnsOf.set(query.scopes, byScope);
  }
  const trail: Own[][] = [];
  let current = scope;
  let result: boolean;
  for (;;) {
    const cached = byScope.get(current)?.get(name);
    if (cached !== undefined) {
      result = cached;
      break;
    }
    trail.push(current);
    const deeper = subqueryOf(query, current);
    if (deeper === undefined) {
      result = tableStarHas(current, query.significant, name);
      break;
    }
    const { columns, lastStar } = itemNames(deeper);
    if (columns.has(name)) {
      result = true;
      break;
    }
    if (lastStar === -1) {
      result = false;
      break;
    }
    current = deeper;
  }
  for (const visited of trail) {
    let byName = byScope.get(visited);
    if (byName === undefined) {
      byName = new Map();
      byScope.set(visited, byName);
    }
    byName.set(name, result);
  }
  return result;
}

/** The expression of the SELECT's last item `AS` names `name`, if any. */
export function aliasedItem(own: Own[], name: string): Own[] | undefined {
  return itemNames(own).aliased.get(name);
}

/**
 * What the name `name` reads from the subquery `inner`: the expression of the
 * last item that aliases it, `passed` when the last item outputting `name` is
 * a bare column or a `*` whose source exports `name`, or `undefined` when its
 * rows have no such column.
 */
export function subqueryColumn(
  inner: Own[],
  name: string,
  query?: Query,
): Own[] | "passed" | undefined {
  const { columns, lastStar } = itemNames(inner);
  const entry = columns.get(name);
  if (entry === undefined) return lastStar !== -1 ? "passed" : undefined;
  if (
    query !== undefined &&
    lastStar > entry.at &&
    starProvides(query, inner, name)
  ) {
    return "passed";
  }
  return entry.value;
}

/**
 * Whether `own` reads a `FROM (SELECT …)` subquery whose resolved `name`
 * column is retyped by a non-identity `AS <name>` alias (rather than passing
 * through the underlying base-table column `name`). Iterative and memoized per
 * query so deeply nested subqueries stay O(n) (w31-routine/612).
 */
export function isSubqueryShadowed(
  query: Query,
  own: Own[],
  name: string,
): boolean {
  const inner = subqueryOf(query, own);
  if (inner === undefined) return false;
  let byScope = subqueryShadowedOf.get(query.scopes);
  if (byScope === undefined) {
    byScope = new Map();
    subqueryShadowedOf.set(query.scopes, byScope);
  }
  const trail: Own[][] = [];
  let current: Own[] | undefined = inner;
  let result = false;
  while (current !== undefined) {
    const cached = byScope.get(current)?.get(name);
    if (cached !== undefined) {
      result = cached;
      break;
    }
    trail.push(current);
    const col = subqueryColumn(current, name, query);
    if (col === undefined) {
      result = false;
      break;
    }
    if (col !== "passed" && itemNames(current).aliasedSelf.get(name) !== true) {
      result = true;
      break;
    }
    current = subqueryOf(query, current);
  }
  for (const visited of trail) {
    let byName = byScope.get(visited);
    if (byName === undefined) {
      byName = new Map();
      byScope.set(visited, byName);
    }
    byName.set(name, result);
  }
  return result;
}

/**
 * Whether `own` declares a non-identity `AS <name>` alias in its SELECT list
 * (last-wins for duplicate aliases). An identity alias such as `SELECT date AS
 * date` keeps the underlying column's type/value unless `own` itself reads a
 * subquery that already shadows `name` (w31-routine/612).
 */
export function hasRetypingSelectAlias(
  query: Query,
  own: Own[],
  name: string,
): boolean {
  const isSelf = itemNames(own).aliasedSelf.get(name);
  if (isSelf === undefined) return false;
  return !isSelf || isSubqueryShadowed(query, own, name);
}

/** Whether a `selectItems` entry is a bare `*` wildcard (no alias). */
export function isWildcardItem(item: {
  expr: Own[];
  alias: string | undefined;
}): boolean {
  return (
    item.alias === undefined &&
    item.expr.length === 1 &&
    item.expr[0]?.token.text === "*"
  );
}

/** The column a bare or `table.`-prefixed name reads, lowercased. */
export function columnName(expr: Own[]): string | undefined {
  const inner = unwrapped(expr);
  const last = inner[inner.length - 1]?.token;
  if (last?.kind !== "word") return undefined;
  if (inner.length === 1) return lower(last);
  return inner.length === 3 &&
    inner[0]?.token.kind === "word" &&
    inner[1]?.token.text === "."
    ? lower(last)
    : undefined;
}

/** A half-open token span `[lo, hi)` inside one SELECT's `own` tokens. */
export type Span = [number, number];

/** Precomputed paren-matching, direct-comma, and token-offset indices for `own`. */
export type ScopeIndex = {
  /** First later offset with `rel <= own[at].rel`, or `own.length`. */
  after: Int32Array;
  /** For each `(` offset with direct commas, those comma offsets in order. */
  argCommas: Map<number, number[]>;
  /** Offset of each `Own` entry in `own`, for resolving `selectItems` slices. */
  offsets: Map<Own, number>;
};

const scopeIndices = new WeakMap<Own[], ScopeIndex>();

/**
 * Precomputes paren-matching offsets, direct comma offsets per `(`, and token
 * positions in one linear pass over `own`, cached per SELECT scope.
 */
export function scopeIndex(own: Own[]): ScopeIndex {
  const known = scopeIndices.get(own);
  if (known !== undefined) return known;
  const n = own.length;
  const after = new Int32Array(n).fill(n);
  const shallower: number[] = [];
  const opens: number[] = [];
  const argCommas = new Map<number, number[]>();
  const offsets = new Map<Own, number>();

  for (let at = 0; at < n; at += 1) {
    const entry = own[at] as Own;
    offsets.set(entry, at);
    while (
      shallower.length > 0 &&
      (own[shallower[shallower.length - 1] as number] as Own).rel >= entry.rel
    ) {
      after[shallower.pop() as number] = at;
    }
    shallower.push(at);

    if (entry.token.text === "(") {
      opens.push(at);
    } else if (entry.token.text === ")") {
      while (
        opens.length > 0 &&
        (own[opens[opens.length - 1] as number] as Own).rel >= entry.rel
      ) {
        opens.pop();
      }
    } else if (entry.token.text === "," && opens.length > 0) {
      const open = opens[opens.length - 1] as number;
      if (entry.rel === (own[open] as Own).rel + 1) {
        const list = argCommas.get(open);
        if (list === undefined) argCommas.set(open, [at]);
        else list.push(at);
      }
    }
  }
  const index: ScopeIndex = { after, argCommas, offsets };
  scopeIndices.set(own, index);
  return index;
}

/** The contiguous `[lo, hi)` span of a `selectItems` slice in `own`, if any. */
export function spanOf(own: Own[], slice: Own[]): Span | undefined {
  const first = slice[0];
  if (first === undefined) return undefined;
  const lo = scopeIndex(own).offsets.get(first);
  return lo === undefined ? undefined : [lo, lo + slice.length];
}

/** Argument spans `[lo, hi)` inside `own[open] … own[close]`. */
export function callArgSpans(
  index: ScopeIndex,
  open: number,
  close: number,
): Span[] {
  const commas = index.argCommas.get(open);
  if (commas === undefined) return [[open + 1, close]];
  const spans: Span[] = [];
  let start = open + 1;
  for (const comma of commas) {
    spans.push([start, comma]);
    start = comma + 1;
  }
  spans.push([start, close]);
  return spans;
}

/** `unwrapped` of `own`'s span from `lo` to `hi`, as a span. */
export function unwrappedSpan(
  own: Own[],
  after: Int32Array,
  lo: number,
  hi: number,
): Span {
  let pairs = 0;
  while (
    2 * pairs + 2 <= hi - lo &&
    own[lo + pairs]?.token.text === "(" &&
    own[hi - 1 - pairs]?.token.text === ")"
  ) {
    pairs += 1;
  }
  let peeled = 0;
  while (peeled < pairs && (after[lo + peeled] as number) === hi - 1 - peeled) {
    peeled += 1;
  }
  return [lo + peeled, hi - peeled];
}

/** The column a bare or `table.`-prefixed span reads, lowercased. */
export function spanColumnName(
  own: Own[],
  lo: number,
  hi: number,
): string | undefined {
  const last = hi > lo ? own[hi - 1]?.token : undefined;
  if (last?.kind !== "word") return undefined;
  if (hi - lo === 1) return lower(last);
  return hi - lo === 3 &&
    own[lo]?.token.kind === "word" &&
    own[lo + 1]?.token.text === "."
    ? lower(last)
    : undefined;
}

/** The function name and arguments when the expression is one call. */
export function callOf(
  expr: Own[],
): { name: string; args: Own[][] } | undefined {
  const [head, open] = expr;
  const close = expr[expr.length - 1];
  if (
    expr.length < 3 ||
    head?.token.kind !== "word" ||
    open?.token.text !== "(" ||
    close?.token.text !== ")"
  ) {
    return undefined;
  }
  const body = expr.slice(2, -1);
  if (!body.every((entry) => entry.rel > open.rel)) return undefined;
  return { name: lower(head.token), args: splitAtCommas(body, open.rel + 1) };
}

/** The text of `query` an expression spans, as written. */
export function textOf(query: string, expr: Own[]): string {
  const first = expr[0];
  const last = expr[expr.length - 1];
  return first === undefined || last === undefined
    ? ""
    : query.slice(first.token.start, last.token.end);
}

/** The tokens inside any parentheses around the whole expression. */
export function unwrapped(expr: Own[]): Own[] {
  // A pair of parentheses wraps what is left when its `(` leads, its `)`
  // ends, and everything between sits deeper than its `(`. Pairs come off
  // from the outside while that holds. What sits between the pairs that may
  // wrap is read once, from the inside out: reading it again for each pair
  // costs time that grows with the square of the nesting (w31-routine/379).
  const n = expr.length;
  let pairs = 0;
  while (
    2 * pairs + 2 <= n &&
    expr[pairs]?.token.text === "(" &&
    expr[n - 1 - pairs]?.token.text === ")"
  ) {
    pairs += 1;
  }
  const deepest = new Array<number>(pairs);
  let shallowest = Infinity;
  for (let at = pairs; at < n - pairs; at += 1) {
    shallowest = Math.min(shallowest, (expr[at] as Own).rel);
  }
  for (let pair = pairs - 1; pair >= 0; pair -= 1) {
    deepest[pair] = shallowest;
    shallowest = Math.min(
      shallowest,
      (expr[pair] as Own).rel,
      (expr[n - 1 - pair] as Own).rel,
    );
  }
  let peeled = 0;
  while (
    peeled < pairs &&
    (deepest[peeled] as number) > (expr[peeled] as Own).rel
  ) {
    peeled += 1;
  }
  return peeled === 0 ? expr : expr.slice(peeled, n - peeled);
}

/** The index of the SELECT's own `FROM`, or -1. */
export function fromAt(own: Own[]): number {
  return own.findIndex(
    ({ token, rel, clause }) =>
      rel === 0 && clause === "from" && lower(token) === "from",
  );
}

/**
 * The bare lowercase table name after `own`'s `FROM` (stripping a tight `#`
 * sigil), or `undefined` when `own` has no `FROM` or targets a subquery,
 * function call, or malformed sigil.
 */
export function fromTable(own: Own[]): string | undefined {
  const from = fromAt(own);
  if (from === -1) return undefined;
  const first = own[from + 1]?.token;
  if (first === undefined || first.text === "(") return undefined;
  const table = first.text === "#" ? own[from + 2]?.token : first;
  if (table?.kind !== "word") return undefined;
  if (first.text === "#" && first.end !== table.start) return undefined;
  const after = own[from + (first.text === "#" ? 3 : 2)]?.token;
  if (after?.text === "(") return undefined;
  return lower(table);
}

/**
 * The postings tables: `FROM #postings` dedupes the engine's set members, the
 * default table (no `FROM`, or a `FROM` filter) keeps one per posting.
 */
export type PostingRows = "default" | "postings";

/** Whether `own`'s `FROM` at `from` opens a parenthesized `(SELECT …)` subquery. */
export function isFromSubquery(
  own: Own[],
  from: number,
  significant: Token[],
): boolean {
  const first = own[from + 1]?.token;
  if (first?.text !== "(") return false;
  const at = offsetsOf(significant).get(first);
  return at !== undefined && isParenthesizedSelect(significant, at);
}

/** Whether a SELECT reads postings, a subquery's rows, or another table's. */
export function postingRowsOf(
  own: Own[],
  significant: Token[],
): PostingRows | "subquery" | "other" {
  const from = fromAt(own);
  if (from === -1) return "default";
  const first = own[from + 1]?.token;
  if (first === undefined) return "other";
  const at = offsetsOf(significant).get(first);
  if (at === undefined) return "other";
  if (first.text === "(") {
    if (isParenthesizedSelect(significant, at)) return "subquery";
    return rowsAfterFrom(significant, at) === "postings" ? "default" : "other";
  }
  const table = first.text === "#" ? significant[at + 1] : first;
  if (lower(table) === "postings") return "postings";
  return rowsAfterFrom(significant, at) === "postings" ? "default" : "other";
}

/** Whether `own[at]` reads the column `name` (not a call, alias or field). */
export function isMention(own: Own[], at: number, name: string): boolean {
  const token = own[at]?.token;
  if (token?.kind !== "word" || lower(token) !== name) return false;
  const previous = own[at - 1]?.token;
  const next = own[at + 1]?.token;
  if (previous?.text === "." || next?.text === "(" || next?.text === ".") {
    return false;
  }
  return !(previous !== undefined && lower(previous) === "as");
}

/** A `<literal> [NOT] IN <column>` span. */
export type Member = {
  start: number;
  end: number;
  /** The literal's text, quotes included. */
  source: string;
  /** The value it names. */
  literal: string;
  negated: boolean;
};

/** The `<literal> [NOT] IN <column>` that ends at `own[at]`, if it is one. */
export function memberAt(own: Own[], at: number): Member | undefined {
  const column = own[at]?.token as Token;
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
    end: column.end,
    source: literal.text,
    literal: literal.text.slice(1, -1),
    negated,
  };
}

/** The position and alias of a plain SELECT item at `own[at]`. */
export function plainItemAt(
  own: Own[],
  at: number,
): { item: number; alias: string | undefined } | undefined {
  const { rel, clause } = own[at] as Own;
  if (rel !== 0 || clause !== "select") return undefined;
  if (!startsItem(own[at - 1]?.token)) return undefined;
  let alias: string | undefined;
  if (lower(own[at + 1]?.token) === "as") {
    const name = aliasName(own[at + 2]?.token);
    if (name === undefined || !endsItem(own[at + 3])) {
      return undefined;
    }
    alias = name;
  } else if (!endsItem(own[at + 1])) {
    return undefined;
  }
  return { item: listCommasBefore(own)[at] as number, alias };
}

/**
 * For each offset of a SELECT, how many commas of its list come before it,
 * read once per SELECT: counting them again for each item costs time that
 * grows with the square of the query's length (w31-routine/381).
 */
const listCommas = new WeakMap<Own[], Int32Array>();

function listCommasBefore(own: Own[]): Int32Array {
  let known = listCommas.get(own);
  if (known === undefined) {
    known = new Int32Array(own.length + 1);
    for (const [at, { rel, clause, token }] of own.entries()) {
      const comma = rel === 0 && clause === "select" && token.text === ",";
      known[at + 1] = (known[at] as number) + (comma ? 1 : 0);
    }
    listCommas.set(own, known);
  }
  return known;
}

/** Whether the SELECT answers row by row, so a cell can be filled by its id. */
export function answersItems(own: Own[]): boolean {
  return lower(own[1]?.token) !== "distinct" && keepsRows(own);
}

/**
 * Whether each answer row is one input row with the SELECT's items as its
 * columns, `DISTINCT` aside: no `*`, `GROUP BY`, `HAVING`, `PIVOT BY` or
 * aggregate.
 */
export function keepsRows(own: Own[]): boolean {
  if (starItem(own)) return false;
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
export function starItem(own: Own[]): boolean {
  return own.some(
    ({ token, rel, clause }, at) =>
      rel === 0 &&
      clause === "select" &&
      token.text === "*" &&
      startsItem(own[at - 1]?.token) &&
      endsItem(own[at + 1]),
  );
}

/** The `length(<column>)` call around the column at `own[at]`, if it is one. */
export function lengthAt(
  own: Own[],
  at: number,
): { start: number; end: number } | undefined {
  const name = own[at - 2]?.token;
  const close = own[at + 1]?.token;
  if (
    name === undefined ||
    lower(name) !== "length" ||
    own[at - 1]?.token.text !== "(" ||
    own[at - 3]?.token.text === "." ||
    close?.text !== ")"
  ) {
    return undefined;
  }
  return { start: name.start, end: close.end };
}

/** Whether the SELECT declares the alias `name`. */
export function declaresAlias(own: Own[], name: string): boolean {
  return own.some(
    ({ token }, at) =>
      lower(token) === "as" &&
      lower(own[at - 1]?.token) !== "as" &&
      aliasName(own[at + 1]?.token) === name,
  );
}

/**
 * Lowercased identifiers read in alias-binding positions of `own`'s
 * post-SELECT clauses (`GROUP BY`, `HAVING`, `ORDER BY`, `PIVOT BY`),
 * computed once per SELECT scope so checking every item's alias stays O(n).
 *
 * `SELECT`, `FROM`, `WHERE`, and `LIMIT` never resolve same-scope `AS`
 * aliases in BQL (w31-routine/614), nor do `AS <alias>` declarations,
 * function names, qualified fields (`x.name`), or tokens after `;`.
 */
const postSelectAliasReads = new WeakMap<Own[], ReadonlySet<string>>();

function clauseAliasReadsOf(
  own: Own[],
  significant: Token[],
): ReadonlySet<string> {
  const known = postSelectAliasReads.get(own);
  if (known !== undefined) return known;
  const read = new Set<string>();
  let afterSemi = false;
  const callParens: boolean[] = [];
  let callDepth = 0;

  for (let i = 0; i < own.length; i += 1) {
    const entry = own[i] as Own;
    const { token, rel, clause } = entry;
    if (rel === 0 && token.text === ";") {
      afterSemi = true;
      continue;
    }
    if (token.text === "(") {
      const isCall = isCallParen(own, i);
      callParens.push(isCall);
      if (isCall) callDepth += 1;
      continue;
    }
    if (token.text === ")") {
      if (callParens.pop() === true) callDepth -= 1;
      continue;
    }
    if (afterSemi || token.kind !== "word") continue;
    if (
      clause !== "group" &&
      clause !== "having" &&
      clause !== "order" &&
      clause !== "pivot"
    ) {
      continue;
    }
    if (isKeywordToken(significant, token)) continue;
    const prev = own[i - 1]?.token;
    const next = own[i + 1]?.token;
    if (prev?.text === "." || next?.text === "(") continue;
    if (
      prev !== undefined &&
      lower(prev) === "as" &&
      isKeywordToken(significant, prev)
    ) {
      continue;
    }
    if (readsClauseAlias(own, i, entry, callDepth, significant)) {
      read.add(lower(token));
    }
  }

  postSelectAliasReads.set(own, read);
  return read;
}

/**
 * Whether `alias` is read in a post-SELECT alias-binding position (`GROUP BY`,
 * `HAVING`, `ORDER BY`, `PIVOT BY`) of `own` (w31-routine/614).
 */
export function readsAlias(
  own: Own[],
  significant: Token[],
  alias: string,
): boolean {
  return clauseAliasReadsOf(own, significant).has(alias);
}

/** Whether `own[at]` ends a bare `ORDER BY` ordinal (with optional `ASC`/`DESC`). */
function endsOrderOrdinal(own: Own[], at: number): boolean {
  const next = own[at + 1];
  const after =
    next !== undefined &&
    next.rel === 0 &&
    next.clause === "order" &&
    (lower(next.token) === "asc" || lower(next.token) === "desc")
      ? own[at + 2]
      : next;
  if (after === undefined || after.clause !== "order") return true;
  const { text } = after.token;
  return after.rel === 0 && (text === "," || text === ";" || text === ")");
}

/**
 * Whether an `ORDER BY` ordinal reads one of `items` by position, or — when
 * `appendsHidden` is set (default) — would read a hidden column a fill
 * appends. Stock resolves an ordinal against the visible items and refuses
 * one past the end (`invalid ORDER-BY column index`); an appended column
 * would rescue exactly that ordinal and sort by it instead, answering where
 * stock refuses. Pass `appendsHidden: false` for wildcard fills that append
 * no hidden columns, and `unknownStarLayout: true` to refuse any ordinal when
 * an expanded wildcard layout cannot be enumerated safely.
 */
export function ordersByOrdinal(
  own: Own[],
  items: number[],
  options?: { appendsHidden?: boolean; unknownStarLayout?: boolean },
): boolean {
  const appendsHidden = options?.appendsHidden ?? true;
  const unknownStarLayout = options?.unknownStarLayout ?? false;
  if (!appendsHidden && !unknownStarLayout && items.length === 0) return false;
  const read = new Set(items);
  // The visible SELECT width: its own commas plus one. Only explicit lists
  // reach here with `appendsHidden` (a star refuses in answersItems before this runs).
  const width = appendsHidden
    ? own.filter(
        ({ token, rel, clause }) =>
          rel === 0 && clause === "select" && token.text === ",",
      ).length + 1
    : Infinity;
  return own.some(({ token, rel, clause }, at) => {
    if (rel !== 0 || clause !== "order" || !/^\d+$/.test(token.text)) {
      return false;
    }
    const previous = own[at - 1];
    if (
      previous === undefined ||
      previous.rel !== 0 ||
      previous.clause !== "order"
    ) {
      return false;
    }
    const afterComma = previous.token.text === ",";
    const afterOrderBy =
      lower(previous.token) === "by" &&
      own[at - 2]?.rel === 0 &&
      own[at - 2]?.clause === "order" &&
      lower(own[at - 2]?.token) === "order";
    if (!afterComma && !afterOrderBy) return false;
    if (!endsOrderOrdinal(own, at)) return false;
    const index = Number(token.text) - 1;
    if (index < 0) return false;
    return unknownStarLayout || index >= width || read.has(index);
  });
}

/** Whether a SELECT list item starts after `token`. */
function startsItem(token: Token | undefined): boolean {
  if (token === undefined) return false;
  if (token.text === ",") return true;
  const word = lower(token);
  return word === "select" || word === "distinct" || word === "all";
}

/** Whether a SELECT list item ends before `entry`. */
function endsItem(entry: Own | undefined): boolean {
  if (entry === undefined || entry.clause !== "select") return true;
  const { text } = entry.token;
  return entry.rel === 0 && (text === "," || text === ")" || text === ";");
}

/** The index of `name` in `columns` when it occurs exactly once, else -1. */
export function onlyIndex(columns: readonly string[], name: string): number {
  const at = columns.indexOf(name);
  return at !== -1 && columns.indexOf(name, at + 1) === -1 ? at : -1;
}

export type Edit = { start: number; end: number; text: string };

/** `query` with each edit's span replaced by its text. */
export function applyEdits(query: string, edits: Edit[]): string {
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

/** Words that precede a grouping or subquery `(`, never a function call. */
const NON_CALL_WORDS: ReadonlySet<string> = new Set([
  "select",
  "distinct",
  "all",
  "from",
  "where",
  "group",
  "having",
  "order",
  "pivot",
  "limit",
  "by",
  "and",
  "or",
  "not",
  "in",
  "is",
  "as",
  "on",
  "between",
  "over",
  "case",
  "when",
  "then",
  "else",
]);

/** Whether `own[openIndex]` opens a function call rather than grouping parens. */
export function isCallParen(own: readonly Own[], openIndex: number): boolean {
  const before = own[openIndex - 1]?.token;
  return before?.kind === "word" && !NON_CALL_WORDS.has(lower(before));
}

/** Whether an item in `clause` ends before `entry`. */
export function endsClauseItem(
  entry: Own | undefined,
  clause: Clause,
): boolean {
  if (entry === undefined || entry.clause !== clause) return true;
  const { text } = entry.token;
  return entry.rel === 0 && (text === "," || text === ")" || text === ";");
}

/**
 * Whether `own[index]` sits where rustledger resolves a `SELECT` alias instead
 * of a raw postings column (w31-routine/495, w31-routine/611):
 * - a standalone bare `GROUP BY` or `PIVOT BY` key (`GROUP BY cost`,
 *   `PIVOT BY account, cost`);
 * - a standalone `ORDER BY` key, bare or wrapped in grouping parentheses,
 *   optionally followed by `ASC` or `DESC` (`ORDER BY cost DESC`,
 *   `ORDER BY (cost)`);
 * - a `HAVING` reference outside any function call (`HAVING cost > 0`),
 *   not inside `sum(cost)`, `number(cost)`, `upper(cost)`, …
 */
export function readsClauseAlias(
  own: readonly Own[],
  index: number,
  entry: Own,
  callDepth: number,
  significant: Token[],
): boolean {
  if (entry.clause === "group" || entry.clause === "pivot") {
    return (
      entry.rel === 0 &&
      startsClauseKey(own, index, entry.clause, significant) &&
      endsClauseItem(own[index + 1], entry.clause)
    );
  }
  if (entry.clause === "order") {
    return isOrderKey(own, index, entry.rel, significant);
  }
  if (entry.clause === "having") {
    return callDepth === 0;
  }
  return false;
}

/** Whether `own[index]` starts a key in `GROUP BY`, `ORDER BY`, or `PIVOT BY`. */
function startsClauseKey(
  own: readonly Own[],
  index: number,
  clause: "group" | "order" | "pivot",
  significant: Token[],
): boolean {
  const previous = own[index - 1];
  if (
    previous === undefined ||
    previous.clause !== clause ||
    previous.rel !== 0
  ) {
    return false;
  }
  if (previous.token.text === ",") return true;
  if (
    lower(previous.token) !== "by" ||
    !isKeywordToken(significant, previous.token)
  ) {
    return false;
  }
  const lead = own[index - 2];
  return (
    lead !== undefined &&
    lead.clause === clause &&
    lead.rel === 0 &&
    lower(lead.token) === clause &&
    isKeywordToken(significant, lead.token)
  );
}

/**
 * Whether `own[index]` is a standalone `ORDER BY` sort key, bare or wrapped
 * only in grouping parentheses, optionally followed by `ASC`/`DESC`.
 */
function isOrderKey(
  own: readonly Own[],
  index: number,
  rel: number,
  significant: Token[],
): boolean {
  let open = 0;
  while (
    open < rel &&
    own[index - 1 - open]?.token.text === "(" &&
    own[index + 1 + open]?.token.text === ")"
  ) {
    open += 1;
  }
  if (rel - open !== 0) return false;
  if (!startsClauseKey(own, index - open, "order", significant)) return false;
  const next = own[index + 1 + open];
  const after =
    next !== undefined &&
    next.clause === "order" &&
    next.token.kind === "word" &&
    /^(?:asc|desc)$/i.test(next.token.text)
      ? own[index + 2 + open]
      : next;
  return endsClauseItem(after, "order");
}

export function lower(token: Token | undefined): string {
  return token?.kind === "word" ? token.text.toLowerCase() : "";
}

/**
 * Replaces every token in `query` that reads a column name from `candidates`
 * shadowed by a non-identity `AS <name>` alias with `replacement`, scoped per
 * `SELECT` and per clause (w31-routine/612):
 *
 * - Inside `SELECT`, `FROM`, `WHERE`, and `LIMIT`, aliases declared in that
 *   same `SELECT` list never shadow base columns.
 * - Inside `GROUP BY`, `PIVOT BY`, `ORDER BY`, and `HAVING`, a same-scope
 *   non-identity `AS <name>` alias shadows `name` only where `@rustledger/wasm`
 *   binds SELECT aliases (`readsClauseAlias`).
 * - Inside an outer `SELECT` reading `FROM (SELECT …)`, `name` is shadowed in
 *   every clause when the subquery's resolved `name` output column is a
 *   non-identity `AS <name>` alias (`isSubqueryShadowed`).
 *
 * Function calls (`name(…)`), alias declarations (`AS name`), qualified
 * field/column accesses (`name.x`, or `p.name` for same-scope aliases), and
 * string/comment contents are never masked.
 */
export function maskShadowedAliases(
  query: string,
  candidates: ReadonlySet<string>,
  replacement: string,
): string {
  const cleaned = stripBlockComments(query);
  if (!/\bas\b/i.test(cleaned)) return cleaned;
  const tokens = tokenize(cleaned);
  if (tokens === undefined) return cleaned;
  const significant = tokens.filter((token) => token.kind !== "space");
  const scopes = selectScopes(significant);
  const parsed: Query = { scopes, significant };
  const edits: Edit[] = [];

  for (const { own } of scopes) {
    let afterSemi = false;
    const callParens: boolean[] = [];
    let callDepth = 0;

    for (let i = 0; i < own.length; i += 1) {
      const entry = own[i] as Own;
      const { token, rel } = entry;
      if (rel === 0 && token.text === ";") {
        afterSemi = true;
        continue;
      }
      if (token.text === "(") {
        const isCall = isCallParen(own, i);
        callParens.push(isCall);
        if (isCall) callDepth += 1;
        continue;
      }
      if (token.text === ")") {
        if (callParens.pop() === true) callDepth -= 1;
        continue;
      }
      if (afterSemi || token.kind !== "word") continue;
      const name = lower(token);
      if (!candidates.has(name)) continue;
      const prev = own[i - 1]?.token;
      const next = own[i + 1]?.token;
      if (prev?.text === "." || next?.text === "(" || next?.text === ".") {
        continue;
      }
      if (
        prev !== undefined &&
        lower(prev) === "as" &&
        isKeywordToken(significant, prev)
      ) {
        continue;
      }
      if (
        isSubqueryShadowed(parsed, own, name) ||
        (hasRetypingSelectAlias(parsed, own, name) &&
          readsClauseAlias(own, i, entry, callDepth, significant))
      ) {
        edits.push({ start: token.start, end: token.end, text: replacement });
      }
    }
  }

  return applyEdits(cleaned, edits);
}
