/**
 * Top-level SELECT aliases for dtype attribution (w23-routine/134).
 *
 * `classifyColumnDtype` falls back to the output column *name* when every
 * value is NULL (or there are no rows) — correct when the name is the
 * source column (`SELECT number … WHERE FALSE` → Decimal), confidently
 * wrong when it is an alias shadowing another type (`SELECT payee AS
 * number …` → Decimal for string data). This maps each top-level alias
 * to its source root — the first identifier of its SELECT item — so the
 * fallback can tell the two apart: an alias whose root differs from the
 * name reports `unknown` instead of the lookalike's type, while a bare
 * column and a redundant alias (`number AS number`) keep the name rule.
 *
 * Aliases need `AS`: stock beanquery 0.2.0 and the engine both reject
 * bare aliases (`SELECT payee number` is a syntax error on each), so
 * explicit-`AS` extraction is complete. The scan is string-, comment-,
 * and paren-aware: commas and clause keywords inside strings, block
 * comments, or nested queries never split the list, and an `AS` inside
 * an item's own parens (a cast-shaped call) is not an alias. Duplicate
 * aliases keep the last root — positional attribution would break on
 * `SELECT *` expansion, and the common cases are all exact.
 */
/**
 * The root recorded for an item that opens with a string literal (w23-routine/177):
 * not an identifier, so it can never equal a column name, but distinct from
 * the empty root of numeric and NULL/TRUE/FALSE heads, so the mapper can
 * report such an alias `str` instead of sniffing its values.
 */
export const STRING_LITERAL_ROOT = "'";

import {
  isKeywordToken,
  lower,
  type Own,
  selectScopes,
} from "@/foundation/rustledger/bql-select-scopes";
import { type Token, tokenize } from "@/foundation/rustledger/bql-tokens";
import { stripBqlBlockComments } from "./bql-comments";
import { IDENT_RE, quotedColumn } from "./bql-expression-typer";

/** `TRUE`, `FALSE` and `NULL` read as identifiers but name no column. */
const KEYWORD_LITERAL = /^(?:true|false|null)$/iu;

const IDENT = /[A-Za-z_][\w$]*/y;

export type SelectAliasInfo = {
  /** Alias → source root (the map `extractSelectAliases` returns). */
  roots: Map<string, string>;
  /** Alias → SELECT-item head text, for typing a computed head (w23-routine/m14/t003). */
  heads: Map<string, string>;
};

/**
 * Both alias maps from one scan of the SELECT list, keyed by lowercased alias.
 * The root says what an alias is *rooted* in; a computed head such as
 * `sum(number)` or `year(date)` also has a static type the mapper can report
 * on an empty result instead of `unknown`. Duplicate aliases keep the last.
 */
export function extractSelectAliasInfo(query: string): SelectAliasInfo {
  const roots = new Map<string, string>();
  const heads = new Map<string, string>();
  const parsed = parseTopLevelSelect(query);
  if (parsed === undefined) return { roots, heads };
  for (const item of parsed.items) {
    const aliased = splitAliasItem(item, parsed.stripped, parsed.significant);
    if (aliased === undefined) continue;
    const alias = aliased.alias.toLowerCase();
    roots.set(alias, sourceRoot(aliased.head));
    heads.set(alias, aliased.head.trim());
  }
  return { roots, heads };
}

/**
 * The header stock beanquery gives each top-level SELECT item whose name the
 * engine rewrites (w23-routine/216). Stock names an unaliased expression with its
 * source text, verbatim: `1+1`, `UPPER( payee )`, `not TRUE`. The engine
 * re-renders the parsed expression instead (`1 + 1`, `UPPER(payee)`,
 * `NOT true`), so a client that reads a column by the text it wrote finds
 * nothing. One entry per item, `undefined` where the engine's own name is
 * already right: an alias (`AS x` names the column), a bare column (stock and
 * the engine both name it canonically, `Year` → `year`; `TRUE`, `FALSE` and
 * `NULL` are literals, not columns, and keep their spelling). A wildcard changes the
 * column count, so any `*` item makes the whole answer `undefined`, and so
 * does a query with no top-level SELECT list. So does a top-level PIVOT BY
 * (w31-routine/159): its columns are one row key plus one per pivot value, not the
 * SELECT items, and with one value fewer than items the counts would match.
 */
export function sourceSelectHeaders(
  query: string,
): (string | undefined)[] | undefined {
  const parsed = parseTopLevelSelect(query);
  if (parsed === undefined || parsed.pivots) return undefined;
  const headers = parsed.items.map(({ raw }, index) => {
    const item = stripLeadingComments(raw);
    return index === 0
      ? item.replace(/^(?:distinct|all)\s+/iu, "").trim()
      : item;
  });
  if (headers.some((header) => header === "*" || header === "")) {
    return undefined;
  }
  return headers.map((header, index) => {
    const isAliased =
      splitAliasItem(
        parsed.items[index] as SelectItem,
        parsed.stripped,
        parsed.significant,
      ) !== undefined;
    const isBareColumn = IDENT_RE.test(header) && !KEYWORD_LITERAL.test(header);
    return isAliased || isBareColumn ? undefined : header;
  });
}

export function extractSelectAliases(query: string): Map<string, string> {
  return extractSelectAliasInfo(query).roots;
}

export function extractSelectAliasHeads(query: string): Map<string, string> {
  return extractSelectAliasInfo(query).heads;
}

type SelectItem = {
  /** Raw slice from the original query (comments and spacing preserved). */
  raw: string;
  /** Start offset of `raw` in `query` and `stripped`. */
  start: number;
  /** Top-level SELECT tokens belonging to this item. */
  tokens: Own[];
};

type ParsedSelect = {
  stripped: string;
  significant: Token[];
  items: SelectItem[];
  pivots: boolean;
};

/**
 * Parses the outermost depth-0 SELECT list through `selectScopes` so bare
 * clause-keyword aliases (`AS from`, `AS where`, `AS group`, `AS order`,
 * `AS limit`, `AS having`, `AS pivot`, `AS select`, `AS as`), dotted fields
 * (`.from`), and column references (`SELECT from FROM …`) never cut the list
 * early or trigger a false `PIVOT BY` bailout (w31-routine/545).
 */
function parseTopLevelSelect(query: string): ParsedSelect | undefined {
  const stripped = stripBqlBlockComments(query);
  const rawTokens = tokenize(stripped);
  if (rawTokens === undefined) return undefined;
  const significant = rawTokens.filter((token) => token.kind !== "space");
  const topScope = selectScopes(significant).find((scope) => scope.top);
  if (topScope === undefined) return undefined;
  const selectToken = topScope.own[0]?.token;
  if (selectToken === undefined) return undefined;

  let depth = 0;
  for (const token of significant) {
    if (token === selectToken) break;
    if (token.text === "(") depth += 1;
    else if (token.text === ")") depth = Math.max(0, depth - 1);
  }
  if (depth !== 0) return undefined;

  const { own } = topScope;
  const items: SelectItem[] = [];
  let itemStart = selectToken.end;
  let itemTokens: Own[] = [];
  let end = query.length;
  for (let i = 1; i < own.length; i += 1) {
    const entry = own[i] as Own;
    if (
      entry.clause !== "select" ||
      (entry.rel === 0 && entry.token.text === ";")
    ) {
      end = entry.token.start;
      break;
    }
    if (entry.rel === 0 && entry.token.text === ",") {
      items.push({
        raw: query.slice(itemStart, entry.token.start),
        start: itemStart,
        tokens: itemTokens,
      });
      itemStart = entry.token.end;
      itemTokens = [];
      continue;
    }
    itemTokens.push(entry);
  }
  items.push({
    raw: query.slice(itemStart, end),
    start: itemStart,
    tokens: itemTokens,
  });

  const pivots = own.some((entry) => entry.clause === "pivot");
  return { stripped, significant, items, pivots };
}

/**
 * Splits a trailing depth-0 `AS <alias>` off a SELECT item using the parsed
 * tokens from `selectScopes` (`isKeywordToken` distinguishes `AS as` and
 * `as AS as` cleanly). The alias is one bare word or quoted string; anything
 * else stays with the engine.
 */
function splitAliasItem(
  item: SelectItem,
  stripped: string,
  significant: Token[],
): { head: string; alias: string } | undefined {
  const { tokens, start } = item;
  const n = tokens.length;
  if (n < 3) return undefined;
  const asEntry = tokens[n - 2] as Own;
  const aliasEntry = tokens[n - 1] as Own;
  if (asEntry.rel !== 0 || aliasEntry.rel !== 0) return undefined;
  if (
    asEntry.token.kind !== "word" ||
    lower(asEntry.token) !== "as" ||
    !isKeywordToken(significant, asEntry.token)
  ) {
    return undefined;
  }
  const aliasToken = aliasEntry.token;
  let alias: string;
  if (aliasToken.kind === "word") {
    alias = aliasToken.text;
  } else if (aliasToken.kind === "string") {
    alias = aliasToken.text.slice(1, -1);
  } else {
    return undefined;
  }
  if (alias === "") return undefined;
  return { head: stripped.slice(start, asEntry.token.start), alias };
}

function stripLeadingComments(text: string): string {
  let out = text;
  for (;;) {
    const trimmed = out.trim();
    if (!trimmed.startsWith("/*")) return trimmed;
    const end = trimmed.indexOf("*/", 2);
    if (end === -1) return "";
    out = trimmed.slice(end + 2);
  }
}

/**
 * First identifier of an item head past DISTINCT/ALL, parens, and `-` —
 * or "" when the head is a literal (a literal's content is not an
 * identifier: `'number' AS number` over zero rows must not inherit the
 * Decimal name rule). A string-literal head reports {@link STRING_LITERAL_ROOT}
 * so its type survives the alias; other literals report "".
 */
function sourceRoot(head: string): string {
  let text = stripLeadingComments(head);
  text = text.replace(/^(?:distinct|all)\b/i, "").trim();
  text = stripLeadingComments(text);
  while (text.startsWith("(") || text.startsWith("-")) {
    text = stripLeadingComments(text.slice(1));
  }
  if (/^(?:null|true|false)\b/i.test(text)) return "";
  const first = text[0] as string | undefined;
  // `"number"` is the column, as an identifier is (w6/m14).
  const quoted = /^"[^"]*"/u.exec(text)?.[0];
  const column = quoted === undefined ? undefined : quotedColumn(quoted);
  if (column !== undefined) return column;
  if (first === "'" || first === '"') return STRING_LITERAL_ROOT;
  IDENT.lastIndex = 0;
  const ident = IDENT.exec(text);
  return ident !== null && ident.index === 0 ? ident[0].toLowerCase() : "";
}
