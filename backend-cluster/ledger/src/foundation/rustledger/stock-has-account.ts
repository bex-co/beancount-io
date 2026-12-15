import type { QueryResult } from "@rustledger/wasm";
import {
  applyEdits,
  type Edit,
  fromTable,
  lower,
  scopeIndex,
  selectScopes,
  unwrappedSpan,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";
import { type EntryAccounts, keepsAgreeingKinds } from "./entry-accounts";

/**
 * BQL `has_account(pattern)` on `#entries` and `#transactions`, as stock reads
 * it (w31-routine/328, w31-routine/621).
 *
 * Stock beanquery 0.2.0 compiles `has_account(p)` to
 * `('(?i)' + p) ?~ any (accounts)`: true when the pattern matches somewhere in
 * one of the row's accounts, in any case. rustledger 0.24.0 has the function on
 * the default postings table, where it agrees, but none on `#entries` or
 * `#transactions`, so `SELECT … FROM #entries WHERE has_account('Cash')` and
 * `SELECT … FROM #transactions WHERE has_account('Checking')` were refused
 * (`no function matches "has_account"`) on MCP, REST and GraphQL.
 *
 * The raw engine's `findfirst(p, accounts)` matches anywhere and ignores case,
 * so in a SELECT whose rows are `#entries` or `#transactions` a call with a
 * string-literal pattern runs as `(findfirst(p, accounts) IS NOT NULL)`. This
 * runs after `stock-findfirst.ts`, which anchors only the calls the user wrote.
 * On `#entries` the engine fills `accounts` for a transaction only
 * (`entry-accounts.ts`, w31-routine/249), so the entries stock reads other
 * accounts for (an `open`, `close`, `balance`, `note`, `document` or `pad`)
 * join by id: `(findfirst(p, accounts) IS NOT NULL OR id IN (…))`. Their
 * accounts are matched by the engine's own `~`, which reads a pattern as
 * `has_account` does ({@link hasAccountIds}). On `#transactions`, and on
 * `#entries` whose WHERE keeps only kinds the engine reads as stock does
 * (`type = 'transaction'`), every row already agrees and needs no ids.
 *
 * Left as written, so the engine refuses them: a pattern that is not one
 * string literal (the engine has no string concatenation to build stock's
 * `'(?i)' + p`), a pattern the engine refuses (stock refuses it too), and
 * `has_account` on another table. The BQL oracle pins the answers against stock
 * (`scripts/bql-oracle/`, `source: w31-routine/328`, `w31-routine/621`). Remove
 * this once the engine has the function on `#entries` and `#transactions`:
 * `verify:rustledger` checks the raw engine and fails when it does.
 */
export function withStockHasAccount(
  query: string,
  matching: (pattern: string) => readonly number[] | undefined,
): string {
  if (!/has_account/i.test(query) || !/(?:entries|transactions)/i.test(query)) {
    return query;
  }
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  const ids = new Map<string, readonly number[] | undefined>();
  const edits: Edit[] = [];
  for (const { own } of selectScopes(significant)) {
    const table = fromTable(own);
    if (table !== "entries" && table !== "transactions") continue;
    const agrees = table === "transactions" || keepsAgreeingKinds(own);
    let index: ReturnType<typeof scopeIndex> | undefined;
    own.forEach(({ token }, at) => {
      if (
        lower(token) !== "has_account" ||
        own[at - 1]?.token.text === "." ||
        own[at + 1]?.token.text !== "("
      ) {
        return;
      }
      index ??= scopeIndex(own);
      const open = at + 1;
      const close = index.after[open] as number;
      const closeToken = own[close]?.token;
      if (closeToken?.text !== ")") return;
      const [lo, hi] = unwrappedSpan(own, index.after, open + 1, close);
      const pattern = hi - lo === 1 ? own[lo]?.token : undefined;
      if (pattern?.kind !== "string") return;
      if (!agrees && !ids.has(pattern.text)) {
        ids.set(pattern.text, matching(pattern.text));
      }
      const others = agrees ? [] : ids.get(pattern.text);
      if (others === undefined) return;
      const found = `findfirst(${pattern.text}, accounts) IS NOT NULL`;
      edits.push({
        start: token.start,
        end: closeToken.end,
        text:
          others.length === 0
            ? `(${found})`
            : `(${found} OR id IN (${others.join(", ")}))`,
      });
    });
  }
  return applyEdits(query, edits);
}

/**
 * The `#entries` ids of the entries other than transactions whose stock
 * accounts `pattern` (a string literal) matches, read by the engine's `~` in
 * one query over the accounts those entries name; undefined when the engine
 * refuses the pattern.
 */
export function hasAccountIds(
  accounts: EntryAccounts,
  pattern: string,
  query: (text: string) => QueryResult,
): number[] | undefined {
  const names = [...accounts.byAccount.keys()].filter(
    (name) => !/['"\\]/.test(name),
  );
  if (names.length === 0) return [];
  const result = query(
    `SELECT ${names.map((name) => `'${name}' ~ ${pattern}`).join(", ")} FROM #entries LIMIT 1`,
  );
  const row = result.rows[0];
  if (
    row === undefined ||
    result.errors.some((error) => error.severity === "error")
  ) {
    return undefined;
  }
  return names
    .flatMap((name, at) =>
      row[at] === true ? [...(accounts.byAccount.get(name) ?? [])] : [],
    )
    .sort((a, b) => a - b)
    .filter((id, at, sorted) => id !== sorted[at - 1]);
}
