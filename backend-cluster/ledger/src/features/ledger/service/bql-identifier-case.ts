/**
 * Folds mixed-case BQL identifiers to the names the engine resolves
 * (w23-routine/176, w31-routine/487, w31-routine/527).
 *
 * Stock beanquery resolves every identifier case-insensitively; rustledger
 * resolves tables, functions, and GROUP/HAVING/PIVOT aliases that way, but
 * matches column names and dotted attributes (`entry.date`, `entry.payee`, …)
 * strictly lowercase and matches bare ORDER BY alias references against the
 * alias's declared spelling. Thus `SELECT PAYEE`, `SELECT Account AS Account`,
 * `WHERE Account = …`, and `upper(Payee)` die with `column '…' not found`,
 * `SELECT entry.DATE` silently evaluates to `NULL`, and `SELECT payee AS P
 * ORDER BY p` dies with `column 'p' not found`.
 *
 * Left untouched: keywords, function names (followed by `(`), string literals
 * (no escapes — the next matching quote ends the literal), block comments,
 * numeric tokens, and alias declarations (the word after `AS`), whose spelling
 * is preserved for the engine. Every other identifier folds to lowercase —
 * including alias-shadowed column references in SELECT, WHERE, GROUP BY,
 * HAVING, PIVOT BY, and compound expressions in ORDER BY (`sum(Number)`,
 * `-Number`, `Number + 1`) — except a standalone bare sort key in ORDER BY
 * (optionally parenthesized, e.g. `ORDER BY p`, `ORDER BY (p) DESC`), which
 * takes the matching `AS` alias's declared spelling from the same scope.
 *
 * Parenthesized blocks (`FROM (SELECT …)`, `OVER (ORDER BY …)`) get isolated
 * scopes so inner and outer aliases and ORDER BY clauses never bleed into one
 * another.
 *
 * Header caveat: a folded unaliased column prints lowercase (`SELECT PAYEE` →
 * `payee`); the engine names columns from the resolved name, and the only
 * alternative is the refusal this replaces.
 */
const IDENT = /[A-Za-z_][\w$]*/y;
const CLAUSE_END_ORDER = /^(?:select|from|where|group|having|pivot|limit)$/;
const ORDER_KEY_END = /^(?:asc|desc|limit|pivot)$/;

/**
 * Words the engine already matches case-insensitively: clause and operator
 * keywords, and the literals. They pass through untouched so the later
 * stages and the engine see the user's own spelling; functions are skipped
 * by their following `(`.
 */
export const KEYWORDS: ReadonlySet<string> = new Set(
  (
    "select from where group order by having limit as and or not in is " +
    "null true false distinct all asc desc pivot open close clear on " +
    "between flatten balances journal print"
  ).split(" "),
);

type WordToken = {
  kind: "word";
  start: number;
  end: number;
  text: string;
  lower: string;
  afterAs: boolean;
  scope: number;
};

type Token =
  | WordToken
  | { kind: "lparen" | "rparen" | "," | ";" | "other"; scope: number };

export function foldBqlIdentifierCase(query: string): string {
  const { tokens, parentScope } = scanTokens(query);
  const aliasesByScope = new Map<number, Map<string, string>>();
  for (const token of tokens) {
    if (token.kind !== "word" || !token.afterAs) continue;
    let map = aliasesByScope.get(token.scope);
    if (map === undefined) {
      map = new Map<string, string>();
      aliasesByScope.set(token.scope, map);
    }
    map.set(token.lower, token.text);
  }

  let out = "";
  let cursor = 0;
  const inOrderBy = new Set<number>();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] as Token;
    if (token.kind !== "word") continue;
    if (token.lower === "order") inOrderBy.add(token.scope);
    else if (CLAUSE_END_ORDER.test(token.lower)) inOrderBy.delete(token.scope);
    if (
      KEYWORDS.has(token.lower) ||
      tokens[i + 1]?.kind === "lparen" ||
      token.afterAs
    ) {
      continue;
    }
    const orderScope =
      aliasesByScope.size > 0 && inOrderBy.size > 0
        ? bareOrderByKeyScope(tokens, i, parentScope, inOrderBy)
        : undefined;
    const folded =
      orderScope !== undefined
        ? (aliasesByScope.get(orderScope)?.get(token.lower) ?? token.lower)
        : token.lower;
    if (folded === token.text) continue;
    out += query.slice(cursor, token.start) + folded;
    cursor = token.end;
  }
  return out + query.slice(cursor);
}

/**
 * If `tokens[index]` is a standalone sort key in an `ORDER BY` clause
 * (optionally wrapped in grouping parentheses like `(p)` or `((p))`), returns
 * the scope of that `ORDER BY` clause; otherwise `undefined`.
 */
function bareOrderByKeyScope(
  tokens: readonly Token[],
  index: number,
  parentScope: readonly number[],
  inOrderBy: ReadonlySet<number>,
): number | undefined {
  let scope = (tokens[index] as WordToken).scope;
  let left = index - 1;
  let right = index + 1;
  while (
    left >= 0 &&
    right < tokens.length &&
    tokens[left]?.kind === "lparen" &&
    tokens[right]?.kind === "rparen"
  ) {
    // A function call's `(` is preceded by a non-`by` word (`year(date)`,
    // `sum(number)`), never a grouping paren around a sort key.
    const beforeParen = left > 0 ? tokens[left - 1] : undefined;
    if (beforeParen?.kind === "word" && beforeParen.lower !== "by") break;
    scope = parentScope[scope] ?? 0;
    left -= 1;
    right += 1;
  }
  if (!inOrderBy.has(scope)) return undefined;
  const before = left >= 0 ? tokens[left] : undefined;
  if (
    before?.kind !== "," &&
    !(before?.kind === "word" && before.lower === "by")
  ) {
    return undefined;
  }
  const after = right < tokens.length ? tokens[right] : undefined;
  if (
    after !== undefined &&
    after.kind !== "," &&
    after.kind !== "rparen" &&
    after.kind !== ";" &&
    !(after.kind === "word" && ORDER_KEY_END.test(after.lower))
  ) {
    return undefined;
  }
  return scope;
}

/**
 * Unquoted tokens outside strings and block comments, with one unique scope
 * id per parenthesized block so subqueries and `OVER (…)` never mix state.
 */
function scanTokens(query: string): {
  tokens: Token[];
  parentScope: number[];
} {
  const tokens: Token[] = [];
  const parentScope = [0];
  const stack = [0];
  let previous = "";
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && query[i + 1] === "*") {
      const end = query.indexOf("*/", i + 2);
      i = end === -1 ? query.length : end + 2;
      continue;
    }
    const scope = stack[stack.length - 1] as number;
    if (ch === "'" || ch === '"') {
      const end = query.indexOf(ch, i + 1);
      i = end === -1 ? query.length : end + 1;
      tokens.push({ kind: "other", scope });
      previous = "";
      continue;
    }
    // A numeric token (`1E5`, `2026-01-01`, `.5`, `.5E2`) is never a word start.
    // A standalone `.` (dotted attribute access like `entry.DATE`) falls through
    // to punctuation so the attribute name after it still tokenizes as a word.
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(query[i + 1] ?? ""))) {
      while (i < query.length && /[\w.$]/.test(query[i] as string)) i += 1;
      tokens.push({ kind: "other", scope });
      previous = "";
      continue;
    }
    IDENT.lastIndex = i;
    const ident = IDENT.exec(query);
    if (ident !== null && ident.index === i) {
      const text = ident[0];
      const lower = text.toLowerCase();
      tokens.push({
        kind: "word",
        start: i,
        end: i + text.length,
        text,
        lower,
        afterAs: previous === "as",
        scope,
      });
      previous = lower;
      i += text.length;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen", scope });
      const child = parentScope.length;
      parentScope.push(scope);
      stack.push(child);
      previous = "";
      i += 1;
      continue;
    }
    if (ch === ")") {
      if (stack.length > 1) stack.pop();
      tokens.push({ kind: "rparen", scope: stack[stack.length - 1] as number });
      previous = "";
      i += 1;
      continue;
    }
    if (ch === "," || ch === ";") {
      tokens.push({ kind: ch, scope });
      previous = "";
      i += 1;
      continue;
    }
    tokens.push({ kind: "other", scope });
    previous = "";
    i += 1;
  }
  return { tokens, parentScope };
}
