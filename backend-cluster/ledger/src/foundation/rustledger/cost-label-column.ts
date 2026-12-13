import {
  aliasName,
  applyEdits,
  type Edit,
  isKeywordToken,
  lower,
  type Own,
  postingRowsOf,
  selectScopes,
} from "./bql-select-scopes";
import { type Token, tokenize } from "./bql-tokens";

/**
 * The postings column `cost_label` read as stock reads it (w31-routine/209).
 *
 * Stock beanquery 0.2.0 defines the column as `cost.label if cost else ''`:
 * a posting held without a cost reads `''`, a lot without a label reads
 * NULL, and a labelled lot reads its label. rustledger 0.24.0 reads NULL for
 * the first two alike, so `WHERE cost_label IS NULL` (meant to find the lots
 * that carry no label) also returns every cash, income and expense posting,
 * `WHERE cost_label = ''` matches nothing, and `GROUP BY cost_label` merges
 * the two.
 *
 * The engine has no `CASE`, `NULLIF` or `IF`, and `coalesce(cost_label, '')`
 * would turn an unlabelled lot's NULL into `''` too. But `cost_currency` is
 * set on every posting held at cost and NULL on every other one, and
 * `grep('^$', text)` returns `''` for an empty text and NULL for any other,
 * on both engines. So {@link STOCK_COST_LABEL} reads stock's value, and this
 * rewrite puts it wherever a query reads the column:
 *
 * - in the SELECT list, WHERE, GROUP BY, ORDER BY and HAVING of a SELECT
 *   whose rows are postings: no FROM, `FROM postings`/`#postings`, or a FROM
 *   that filters postings (a column fold, an expression, `OPEN ON`, `CLOSE`,
 *   `CLEAR`). An unaliased `SELECT cost_label` keeps its name
 *   (`… AS cost_label`);
 * - not where a SELECT that declares an alias named `cost_label` (the
 *   rewrite's own included) actually resolves that alias in rustledger
 *   (w31-routine/495): a standalone bare `GROUP BY cost_label` key, a
 *   standalone `ORDER BY` key (`cost_label` or parenthesized `(cost_label)`,
 *   with optional `ASC`/`DESC`), or a `HAVING` reference outside any function
 *   call. Compound `GROUP BY` / `ORDER BY` expressions (`upper(cost_label)`,
 *   `cost_label = ''`, `max(cost_label)`, …) and function arguments in
 *   `HAVING` (`max(cost_label)`, `first(cost_label)`, `upper(cost_label)`, …)
 *   read the raw postings column in rustledger, so they are rewritten too;
 * - not in PIVOT BY, which names a SELECT column (the engine refuses an
 *   expression there), nor in the FROM clause itself (`FROM cost_label`
 *   folds the same either way: `''` and NULL are both false);
 * - not over a subquery: its outer SELECT reads the inner one's columns, and
 *   the inner SELECT is rewritten on its own;
 * - not over another table (`#entries`, `prices`, …), where the name is no
 *   column and the engine's error stays as it was; nor qualified (`p.cost_label`),
 *   a function name, an alias declaration, or anything inside a string
 *   literal.
 *
 * It runs after the guards, on the text the engine executes, so every guard
 * still reads the user's own spelling. Pinned against stock by the BQL
 * oracle (`scripts/bql-oracle/`, `source: w31-routine/209`). Remove once the engine
 * reads `''` for a posting without a cost; `verify:rustledger` checks the raw
 * engine and fails when it does.
 */
export const STOCK_COST_LABEL =
  "coalesce(cost_label, grep('^$', coalesce(cost_currency, '')))";

const COLUMN = "cost_label";

type Clause = Own["clause"];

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
]);

type Reference = {
  token: Token;
  clause: Clause;
  bareItem: boolean;
  readsAlias: boolean;
};

/** `query` with each postings `cost_label` read as stock reads it. */
export function withStockCostLabel(query: string): string {
  if (!query.includes(COLUMN)) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  const edits: Edit[] = [];
  for (const { own } of selectScopes(significant)) {
    const rows = postingRowsOf(own, significant);
    if (rows !== "default" && rows !== "postings") continue;
    edits.push(...editsFor(own, significant));
  }
  return applyEdits(query, edits);
}

/** The edits one postings SELECT scope needs. */
function editsFor(own: Own[], significant: Token[]): Edit[] {
  const references: Reference[] = [];
  const callParens: boolean[] = [];
  let callDepth = 0;
  let alias = false;
  for (let i = 0; i < own.length; i += 1) {
    const entry = own[i] as Own;
    const { token, rel, clause } = entry;
    if (token.text === "(") {
      const before = own[i - 1]?.token;
      const isCall =
        before?.kind === "word" && !NON_CALL_WORDS.has(lower(before));
      callParens.push(isCall);
      if (isCall) callDepth += 1;
      continue;
    }
    if (token.text === ")") {
      if (callParens.pop() === true) callDepth -= 1;
      continue;
    }
    const previous = own[i - 1]?.token;
    if (
      rel === 0 &&
      clause === "select" &&
      previous !== undefined &&
      lower(previous) === "as" &&
      isKeywordToken(significant, previous)
    ) {
      if (aliasName(token) === COLUMN) alias = true;
      continue;
    }
    if (token.kind !== "word" || token.text !== COLUMN) continue;
    const next = own[i + 1]?.token;
    if (
      previous?.text === "." ||
      previous?.text === "#" ||
      next?.text === "(" ||
      next?.text === "."
    ) {
      continue;
    }
    references.push({
      token,
      clause,
      bareItem:
        clause === "select" &&
        rel === 0 &&
        startsSelectItem(own, i) &&
        endsClauseItem(own[i + 1], "select"),
      readsAlias: readsClauseAlias(own, i, entry, callDepth),
    });
  }
  const aliased = alias || references.some((reference) => reference.bareItem);
  const edits: Edit[] = [];
  for (const { token, clause, bareItem, readsAlias } of references) {
    if (clause === "from" || clause === "pivot" || clause === "limit") continue;
    if (aliased && readsAlias) continue;
    edits.push({
      start: token.start,
      end: token.end,
      text: bareItem ? `${STOCK_COST_LABEL} AS ${COLUMN}` : STOCK_COST_LABEL,
    });
  }
  return edits;
}

/**
 * Whether `own[index]` sits where rustledger resolves a `SELECT` alias named
 * `cost_label` instead of the raw postings column:
 * - a standalone bare `GROUP BY` key (`GROUP BY cost_label`);
 * - a standalone `ORDER BY` key, bare or wrapped in grouping parentheses,
 *   optionally followed by `ASC` or `DESC` (`ORDER BY cost_label DESC`,
 *   `ORDER BY (cost_label)`);
 * - a `HAVING` reference outside any function call (`HAVING cost_label = ''`),
 *   not inside `max(cost_label)`, `first(cost_label)`, `upper(cost_label)`, …
 */
function readsClauseAlias(
  own: readonly Own[],
  index: number,
  entry: Own,
  callDepth: number,
): boolean {
  if (entry.clause === "group") {
    return (
      entry.rel === 0 &&
      startsKey(own, index, "group") &&
      endsClauseItem(own[index + 1], "group")
    );
  }
  if (entry.clause === "order") {
    return isOrderKey(own, index, entry.rel);
  }
  if (entry.clause === "having") {
    return callDepth === 0;
  }
  return false;
}

/** Whether `own[index]` starts a key in `GROUP BY` or `ORDER BY`. */
function startsKey(
  own: readonly Own[],
  index: number,
  clause: "group" | "order",
): boolean {
  const previous = own[index - 1];
  if (previous === undefined || previous.clause !== clause) return false;
  if (previous.token.text === ",") return true;
  if (lower(previous.token) !== "by") return false;
  const lead = own[index - 2];
  return lead?.clause === clause && lower(lead.token) === clause;
}

/**
 * Whether `own[index]` is a standalone `ORDER BY` sort key, bare or wrapped
 * only in grouping parentheses, optionally followed by `ASC`/`DESC`.
 */
function isOrderKey(own: readonly Own[], index: number, rel: number): boolean {
  let open = 0;
  while (
    open < rel &&
    own[index - 1 - open]?.token.text === "(" &&
    own[index + 1 + open]?.token.text === ")"
  ) {
    open += 1;
  }
  if (rel - open !== 0) return false;
  if (!startsKey(own, index - open, "order")) return false;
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

/** Whether `own[index]` starts an item in its SELECT list. */
function startsSelectItem(own: readonly Own[], index: number): boolean {
  if (index === 1) return true;
  const previous = own[index - 1]?.token;
  if (previous === undefined) return false;
  if (previous.text === ",") return true;
  if (index !== 2) return false;
  const word = lower(previous);
  return word === "distinct" || word === "all";
}

/** Whether an item in `clause` ends before `entry`. */
function endsClauseItem(entry: Own | undefined, clause: Clause): boolean {
  if (entry === undefined || entry.clause !== clause) return true;
  const { text } = entry.token;
  return entry.rel === 0 && (text === "," || text === ")" || text === ";");
}
