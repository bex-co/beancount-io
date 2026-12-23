import { type Token, tokenize } from "./bql-tokens";

/**
 * The accounts table's `open` and `close` as dates (w23-routine/195, w6/m14).
 *
 * rustledger 0.24 read them as the account's open and close dates, and MCP,
 * REST and GraphQL serve them so. 0.25 reads the Open and Close directives:
 * a cell holds the directive, and `WHERE open >= 2024-01-01` or `year(open)`
 * fails (`cannot compare values`, `YEAR expects a date`). Stock beanquery
 * 0.2.0 has no accounts table to follow. So in a SELECT over `accounts` each
 * `open` and `close`, bare or double-quoted (which 0.25 reads as the column),
 * reads its `.date`, a bare target keeps its name, and `*` names the table's
 * five columns with the dates in place, alone or beside other targets.
 *
 * An alias named `open` or `close` is the alias where the engine reads one,
 * in ORDER BY, GROUP BY and HAVING, and the column elsewhere. A FROM takes at
 * most one subquery, so only the innermost SELECT can read the table: that one
 * is rewritten, and the SELECTs around it read the dates it gives them.
 */
export function withAccountDates(query: string): string {
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = innermostSelect(
    tokens.filter((token) => token.kind !== "space"),
  );
  const words = significant.map((token) => token.text.toLowerCase());
  const from = words.indexOf("from");
  if (from === -1 || !readsAccounts(words, from)) return query;
  const aliases = new Set(
    words.filter(
      (word, at) => words[at - 1] === "as" && DATE_COLUMNS.has(word),
    ),
  );
  const clauses = words.findIndex((word) => ALIAS_CLAUSES.has(word));
  const readsAlias = (word: string, at: number) =>
    aliases.has(word) && clauses !== -1 && at > clauses;
  const isTarget = (at: number) =>
    at < from &&
    (at === targetsStart(words) || words[at - 1] === ",") &&
    (at + 1 === from || words[at + 1] === ",");
  const edits: Array<{ token: Token; text: string }> = [];
  significant.forEach((token, at) => {
    const word = words[at] as string;
    if (word === "*" && isTarget(at)) {
      edits.push({ token, text: STAR });
      return;
    }
    const column =
      token.kind === "word"
        ? word
        : token.kind === "string"
          ? QUOTED_COLUMN.exec(token.text)?.[1]
          : undefined;
    if (column === undefined || !DATE_COLUMNS.has(column)) return;
    if (words[at - 1] === "as" || readsAlias(column, at)) return;
    if (words[at - 1] === "." || words[at + 1] === "." || words[at + 1] === "(")
      return;
    edits.push({
      token,
      text: `${column}.date${isTarget(at) ? ` AS ${column}` : ""}`,
    });
  });
  let out = query;
  for (const { token, text } of edits.reverse()) {
    out = out.slice(0, token.start) + text + out.slice(token.end);
  }
  return out;
}

const DATE_COLUMNS: ReadonlySet<string> = new Set(["open", "close"]);
/** A double-quoted name, as written: `"OPEN"` is a string, not the column. */
const QUOTED_COLUMN = /^"([a-z]+)"$/u;
/** The clauses where the engine reads a SELECT alias before a column. */
const ALIAS_CLAUSES: ReadonlySet<string> = new Set([
  "order",
  "group",
  "having",
]);

const STAR =
  "account, open.date AS open, close.date AS close, currencies, booking";

/**
 * What follows `accounts` where a FROM reads it as something else: a call, a
 * field, or the postings' `accounts` with an `OPEN ON`, `CLOSE` or `CLEAR`.
 */
const NOT_THE_TABLE: ReadonlySet<string> = new Set([
  "(",
  ".",
  "open",
  "close",
  "clear",
]);

/** Whether the FROM at `from` names the accounts table, bare or as `#accounts`. */
function readsAccounts(words: readonly string[], from: number): boolean {
  const target = words[from + 1] === "#" ? from + 2 : from + 1;
  const next = words[target + 1];
  return (
    words[target] === "accounts" &&
    (next === undefined || !NOT_THE_TABLE.has(next))
  );
}

/** Whether any FROM of `query`, a subquery's too, names the accounts table. */
export function readsAccountsTable(query: string): boolean {
  if (!/accounts/iu.test(query)) return false;
  const words = (tokenize(query) ?? [])
    .filter((token) => token.kind !== "space")
    .map((token) => token.text.toLowerCase());
  return words.some((word, at) => word === "from" && readsAccounts(words, at));
}

/** Where the SELECT's targets start, past a DISTINCT. */
function targetsStart(words: readonly string[]): number {
  return words[1] === "distinct" ? 2 : 1;
}

/** The tokens of the last SELECT, up to the parenthesis that closes it. */
function innermostSelect(tokens: readonly Token[]): readonly Token[] {
  const select = tokens.findLastIndex(
    (token) => token.kind === "word" && token.text.toLowerCase() === "select",
  );
  if (select === -1) return [];
  let depth = 0;
  for (let at = select; at < tokens.length; at += 1) {
    if (tokens[at]!.text === "(") depth += 1;
    else if (tokens[at]!.text === ")" && depth-- === 0) {
      return tokens.slice(select, at);
    }
  }
  return tokens.slice(select);
}
