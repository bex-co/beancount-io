import {
  aliasedItem,
  applyEdits,
  type Edit,
  fromAt,
  isCallParen,
  isKeywordToken,
  isWildcardItem,
  lower,
  type Own,
  postingRowsOf,
  readsClauseAlias,
  type Query,
  selectItems,
  selectScopes,
  subqueryOf,
  subqueryOutputs,
  unwrapped,
} from "@/foundation/rustledger/bql-select-scopes";
import { type Token, tokenize } from "@/foundation/rustledger/bql-tokens";
import { TABLE_COLUMNS } from "@/foundation/rustledger/stock-table-columns";
import { KEYWORDS } from "./bql-identifier-case";

/**
 * Writes a double-quoted column bare (w6/025).
 *
 * Stock reads `"number"` as the column when the rows have one of that name, as
 * written, and as a string otherwise. Since 0.25 the engine does too, but
 * every later stage, guard and rewrite of this service looks for bare names.
 * Until 0.25 a guard refused quoted columns before those ran; without it,
 * `SELECT "id"` answered the ordinal the `id` guard refuses, `SELECT
 * "account", count(*) GROUP BY "year"` an arbitrary first row, and `SELECT
 * account … GROUP BY "account"` was refused. Written bare, the quoted column
 * meets all of them.
 *
 * The name must be a column of the rows its own SELECT reads: `"number"` on
 * `#entries`, `"Account"` and any single-quoted text stay strings. The engine
 * still resolves whatever is left quoted. Left as written:
 *
 * - The name after a SELECT's `FROM`, a table (`bql-from-quotes.ts`), and the
 *   account pattern of `JOURNAL "account"`. `PRINT` has no guards to meet.
 * - A key that is also another item's alias (`readsClauseAlias`): bare, it
 *   would be the alias.
 * - A whole unaliased item of a `FROM (SELECT …)`: stock and the engine name
 *   that output `"account"`, quotes included, so an outer `account` does not
 *   read it. Under an outer `*`, which passes the values on, it is unquoted.
 *
 * Column headers keep the quotes, as stock's do (`sourceSelectHeaders`). Each
 * quote becomes a space, so offsets in engine errors stay aligned.
 */
const QUOTED_NAME = /^"([a-z_]+)"$/;

/**
 * What a default postings row answers to. `cost` is the engine's own column,
 * which `cost-column-guard.ts` refuses; quoted, it must be refused too.
 */
const POSTINGS: ReadonlySet<string> = new Set([
  ...(TABLE_COLUMNS.get("postings") ?? []),
  "cost",
]);

export function unquoteBqlColumns(query: string): string {
  if (!query.includes('"')) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  const statement = lower(significant[0]);
  const edits: Edit[] = [];
  const unquote = (token: Token, name: string) => {
    // A member read keeps its `.` or `[` beside the name.
    const joined = /[.[]/.test(query[token.end] ?? "");
    const text = joined ? `  ${name}` : ` ${name} `;
    edits.push({ start: token.start, end: token.end, text });
  };

  if (statement === "balances" || statement === "journal") {
    significant.forEach((token, at) => {
      const name = quotedName(token);
      if (name === undefined || !POSTINGS.has(name)) return;
      if (statement === "journal" && at === 1) return;
      if (significant[at - 1]?.text !== ".") unquote(token, name);
    });
    return applyEdits(query, edits);
  }
  if (statement !== "select") return query;

  const parsed: Query = { scopes: selectScopes(significant), significant };
  const outputs = quotedOutputs(parsed);
  for (const { own } of parsed.scopes) {
    const has = columnsOf(parsed, own);
    // Read once per name: an alias's expression can be as long as the query.
    const shadowed = new Map<string, boolean>();
    const isShadowed = (name: string): boolean => {
      const known = shadowed.get(name) ?? isAliasOfAnother(own, name);
      shadowed.set(name, known);
      return known;
    };
    // Whether each open parenthesis is a call's.
    const calls: boolean[] = [];
    let callDepth = 0;
    own.forEach((entry, at) => {
      const { token } = entry;
      if (token.text === "(") {
        calls.push(isCallParen(own, at));
        if (calls[calls.length - 1]) callDepth += 1;
      } else if (token.text === ")" && calls.pop() === true) {
        callDepth -= 1;
      }
      const name = quotedName(token);
      if (name === undefined || outputs.has(token)) return;
      const before = own[at - 1]?.token;
      if (before === undefined || before.text === "." || before.text === "#") {
        return;
      }
      if (
        ["from", "as"].includes(lower(before)) &&
        isKeywordToken(significant, before)
      ) {
        return;
      }
      if (
        isShadowed(name) &&
        readsClauseAlias(own, at, entry, callDepth, significant)
      ) {
        return;
      }
      if (has(name)) unquote(token, name);
    });
  }
  return applyEdits(query, edits);
}

/** The name `token` double-quotes, if a column could have it bare. */
function quotedName(token: Token): string | undefined {
  if (token.kind !== "string") return undefined;
  const name = QUOTED_NAME.exec(token.text)?.[1];
  return name === undefined || KEYWORDS.has(name) ? undefined : name;
}

/** Whether `own` names an item other than the column `name` itself `AS name`. */
function isAliasOfAnother(own: Own[], name: string): boolean {
  const aliased = aliasedItem(own, name);
  if (aliased === undefined) return false;
  const [first, ...rest] = unwrapped(aliased);
  const text = first?.token.text;
  return rest.length > 0 || (text !== name && text !== `"${name}"`);
}

/** Whether the rows `own` reads have a column of a given name. */
function columnsOf(query: Query, own: Own[]): (name: string) => boolean {
  const rows = postingRowsOf(own, query.significant);
  if (rows === "default") return (name) => POSTINGS.has(name);
  if (rows === "subquery") {
    const inner = subqueryOf(query, own);
    return (name) => inner !== undefined && subqueryOutputs(query, inner, name);
  }
  const from = fromAt(own);
  const first = own[from + 1]?.token;
  const table = lower(first?.text === "#" ? own[from + 2]?.token : first);
  // Stock reads `FROM accounts` as a filter on postings, the engine as the
  // table: a postings column is refused there bare, and must be quoted too.
  const postings = lower(first) === "accounts";
  return (name) =>
    TABLE_COLUMNS.get(table)?.has(name) === true ||
    (postings && POSTINGS.has(name));
}

/** The quoted names that name a subquery's output, which no outer `*` reads. */
function quotedOutputs(query: Query): ReadonlySet<Token> {
  const outputs = new Set<Token>();
  for (const { own } of query.scopes) {
    const inner = subqueryOf(query, own);
    if (inner === undefined || selectItems(own).some(isWildcardItem)) continue;
    for (const { expr, alias } of selectItems(inner)) {
      const item = unwrapped(expr);
      const token = item[0]?.token;
      if (alias === undefined && item.length === 1 && token !== undefined) {
        outputs.add(token);
      }
    }
  }
  return outputs;
}
