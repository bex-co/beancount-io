import { rowsAfterFrom, type Token, tokenize } from "./bql-tokens";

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
 * - not in a GROUP BY, ORDER BY or HAVING of a SELECT that declares an alias
 *   named `cost_label` (the rewrite's own included): there the name reads the
 *   alias, which the SELECT list already corrected or the user defined, as in
 *   stock;
 * - not in PIVOT BY, which names a SELECT column (the engine refuses an
 *   expression there), nor in the FROM clause itself (`FROM cost_label`
 *   folds the same either way: `''` and NULL are both false);
 * - not over a subquery: its outer SELECT reads the inner one's columns, and
 *   the inner SELECT is rewritten on its own (the shell's FROM-column fold
 *   lists `cost_label` in its generated inner SELECT);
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

type Reference = { token: Token; clause: Clause; bareItem: boolean };

type Scope = {
  depth: number;
  clause: Clause;
  rows: "postings" | "other";
  alias: boolean;
  references: Reference[];
};

type Edit = { start: number; end: number; text: string };

/** `query` with each postings `cost_label` read as stock reads it. */
export function withStockCostLabel(query: string): string {
  if (!query.includes(COLUMN)) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  const edits: Edit[] = [];
  const scopes: Scope[] = [];
  let depth = 0;
  const close = (): void => {
    const scope = scopes.pop();
    if (scope !== undefined) edits.push(...editsFor(scope));
  };
  for (let i = 0; i < significant.length; i += 1) {
    const token = significant[i] as Token;
    const word = token.kind === "word" ? token.text.toLowerCase() : "";
    const scope = scopes[scopes.length - 1];
    if (token.text === "(") {
      depth += 1;
      continue;
    }
    if (token.text === ")") {
      depth -= 1;
      while ((scopes[scopes.length - 1]?.depth ?? -1) > depth) close();
      continue;
    }
    if (word === "select") {
      scopes.push({
        depth,
        clause: "select",
        rows: "postings",
        alias: false,
        references: [],
      });
      continue;
    }
    if (scope === undefined) continue;
    if (depth === scope.depth && CLAUSES.has(word)) {
      scope.clause = word as Clause;
      if (word === "from") scope.rows = rowsAfterFrom(significant, i + 1);
      continue;
    }
    if (token.kind !== "word" || token.text !== COLUMN) continue;
    const previous = significant[i - 1];
    const next = significant[i + 1];
    if (previous?.kind === "word" && previous.text.toLowerCase() === "as") {
      scope.alias = true;
      continue;
    }
    if (previous?.text === "." || next?.text === "(" || next?.text === ".") {
      continue;
    }
    scope.references.push({
      token,
      clause: scope.clause,
      bareItem:
        scope.clause === "select" &&
        depth === scope.depth &&
        startsItem(previous) &&
        endsItem(next),
    });
  }
  while (scopes.length > 0) close();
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

/** The edits one closed SELECT needs; none unless its rows are postings. */
function editsFor(scope: Scope): Edit[] {
  if (scope.rows !== "postings") return [];
  const aliased =
    scope.alias || scope.references.some((reference) => reference.bareItem);
  const edits: Edit[] = [];
  for (const { token, clause, bareItem } of scope.references) {
    if (clause === "from" || clause === "pivot" || clause === "limit") continue;
    if (
      aliased &&
      (clause === "group" || clause === "order" || clause === "having")
    ) {
      continue;
    }
    edits.push({
      start: token.start,
      end: token.end,
      text: bareItem ? `${STOCK_COST_LABEL} AS ${COLUMN}` : STOCK_COST_LABEL,
    });
  }
  return edits;
}

/** Whether a SELECT list item starts after `token`. */
function startsItem(token: Token | undefined): boolean {
  if (token === undefined) return false;
  if (token.text === ",") return true;
  if (token.kind !== "word") return false;
  const word = token.text.toLowerCase();
  return word === "select" || word === "distinct" || word === "all";
}

/** Whether a SELECT list item ends before `token`. */
function endsItem(token: Token | undefined): boolean {
  if (token === undefined) return true;
  if (token.text === "," || token.text === ")" || token.text === ";") {
    return true;
  }
  return token.kind === "word" && CLAUSES.has(token.text.toLowerCase());
}
