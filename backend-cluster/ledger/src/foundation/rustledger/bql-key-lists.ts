/**
 * The `GROUP BY` / `ORDER BY` / `PIVOT BY` key lists of a query, found in one
 * linear pass for the guards that read their items (`ordinal-range-guard.ts`,
 * `bql-int-literals.ts`, w31-routine/379, w31-routine/528, w31-routine/548).
 *
 * A list starts where its `GROUP BY` / `ORDER BY` / `PIVOT BY` clause ends and
 * runs to the first `)` or `;` at its own paren level, to a subsequent
 * `GROUP BY` / `ORDER BY` / `PIVOT BY` clause at that level, to a genuine
 * `HAVING` (for `GROUP BY` only) or `LIMIT <numeral>` clause after a completed
 * key item at that level, or to the end of the query; a `,` at that level ends
 * one item.
 *
 * Tracking the preceding token's syntactic role (`prefix` / `qual` / `value`)
 * per paren level ensures aliases and attributes named `limit` or `having`
 * (`GROUP BY limit, 9…`, `GROUP BY 1 + limit, 9…`, `GROUP BY entry.limit, 9…`,
 * `ORDER BY having DESC, 9…`, `PIVOT BY limit, 0`) never prematurely close a
 * key list, while genuine `HAVING` and `LIMIT` clauses after a completed item
 * still end the list cleanly. Because every subsequent key-list clause at the
 * same paren level closes any earlier open list at that level, lists at a given
 * level never overlap and every comma belongs to at most one list.
 */
type KeyClause = "group by" | "order by" | "pivot by";

type KeyList = {
  /** Which clause opened this key list. */
  clause: KeyClause;
  /** Where the list starts (immediately after the clause header). */
  from: number;
  /** Where it ends: its terminator, or the end of the query. */
  end: number;
  /** The commas at the list's level; its own are those from `first` to `last`. */
  commas: readonly number[];
  first: number;
  last: number;
};

type TokenRole = "prefix" | "qual" | "value";

type ClauseStart = {
  clause: KeyClause;
  clauseStart: number;
  from: number;
};

const CLAUSE = /\b(group\s+by|order\s+by|pivot\s+by)\b/gi;
const LIMIT_AFTER = /\s+[+-]?\d/y;

/** Punctuation that can never begin a `HAVING` predicate expression. */
const NON_HAVING_NEXT_PUNCT: ReadonlySet<string> = new Set([
  ",",
  ".",
  ")",
  "]",
  ";",
  "=",
  "!",
  "<",
  ">",
  "~",
  "*",
  "/",
  "%",
  "[",
]);

/** Binary/postfix words that can never begin a `HAVING` predicate expression. */
const NON_HAVING_NEXT_WORDS: ReadonlySet<string> = new Set([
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

/** Words that introduce an expression operand when not used as a column/alias name. */
const OPERAND_PREFIX_WORDS: ReadonlySet<string> = new Set([
  "and",
  "or",
  "not",
  "in",
  "is",
  "like",
  "between",
]);

function isSpace(ch: string | undefined): boolean {
  return (
    ch === " " ||
    ch === "\t" ||
    ch === "\n" ||
    ch === "\r" ||
    ch === "\f" ||
    ch === "\v" ||
    (ch !== undefined && ch > "\x7f" && /\s/.test(ch))
  );
}

function isWordStart(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95
  );
}

function isWordChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36
  );
}

/** Whether `LIMIT` ending at `wordEnd` is followed by whitespace and a (signed) numeral. */
function isLimitStart(text: string, wordEnd: number): boolean {
  LIMIT_AFTER.lastIndex = wordEnd;
  return LIMIT_AFTER.test(text);
}

/**
 * Whether `HAVING` ending at `wordEnd` is followed by whitespace and a token
 * that can start a BQL predicate (never `,`, `.`, `(`, `ASC`, `DESC`, or an
 * infix/postfix operator).
 */
function isHavingStart(text: string, wordEnd: number): boolean {
  let i = wordEnd;
  while (i < text.length && isSpace(text[i])) i += 1;
  if (i === wordEnd || i >= text.length) return false;
  const ch = text[i] as string;
  if (NON_HAVING_NEXT_PUNCT.has(ch)) return false;
  if (isWordStart(ch)) {
    let j = i + 1;
    while (j < text.length && isWordChar(text[j])) j += 1;
    const len = j - i;
    if (len >= 2 && len <= 7) {
      return !NON_HAVING_NEXT_WORDS.has(text.slice(i, j).toLowerCase());
    }
  }
  return true;
}

/** Every `GROUP BY` / `ORDER BY` / `PIVOT BY` header in `text`, in order. */
function findStarts(text: string): ClauseStart[] {
  const starts: ClauseStart[] = [];
  for (const match of text.matchAll(CLAUSE)) {
    const clauseStart = match.index as number;
    const from = clauseStart + match[0].length;
    if (text[clauseStart - 1] === "$" || text[from] === "$") continue;
    let prev = clauseStart - 1;
    while (prev >= 0 && isSpace(text[prev])) prev -= 1;
    if (prev >= 0 && (text[prev] === "." || text[prev] === "#")) continue;
    const first = (match[1] as string)[0]?.toLowerCase();
    const clause: KeyClause =
      first === "g" ? "group by" : first === "o" ? "order by" : "pivot by";
    starts.push({ clause, clauseStart, from });
  }
  return starts;
}

/** Every `GROUP BY` / `ORDER BY` / `PIVOT BY` key list in `text`, in start order. */
export function keyLists(text: string): KeyList[] {
  const starts = findStarts(text);
  if (starts.length === 0) return [];
  const lists: { -readonly [K in keyof KeyList]: KeyList[K] }[] = [];
  const commasAt = new Map<number, number[]>();
  const open = new Map<
    number,
    { index: number; clause: KeyClause; role: TokenRole; prevWord: string }
  >();
  const commasOf = (level: number): number[] => {
    let commas = commasAt.get(level);
    if (commas === undefined) {
      commas = [];
      commasAt.set(level, commas);
    }
    return commas;
  };
  const close = (level: number, at: number): void => {
    const active = open.get(level);
    if (active === undefined) return;
    const list = lists[active.index] as {
      -readonly [K in keyof KeyList]: KeyList[K];
    };
    list.end = at;
    list.last = commasOf(level).length;
    open.delete(level);
  };

  let level = 0;
  let next = 0;
  for (let at = 0; ; at += 1) {
    const pending = starts[next];
    if (pending !== undefined && pending.from === at) {
      close(level, pending.clauseStart);
      const commas = commasOf(level);
      const index = lists.length;
      lists.push({
        clause: pending.clause,
        from: at,
        end: text.length,
        commas,
        first: commas.length,
        last: commas.length,
      });
      open.set(level, {
        index,
        clause: pending.clause,
        role: "prefix",
        prevWord: "",
      });
      next += 1;
    }
    if (at >= text.length) break;
    const nextStart = starts[next];
    if (nextStart !== undefined && nextStart.clauseStart === at) {
      close(level, at);
    }
    const ch = text[at] as string;
    if (ch === "(") {
      level += 1;
      continue;
    }
    if (ch === ")") {
      close(level, at);
      level -= 1;
      const outer = open.get(level);
      if (outer !== undefined) {
        outer.role = "value";
        outer.prevWord = "";
      }
      continue;
    }
    const active = open.get(level);
    if (active === undefined) continue;
    if (ch === ";") {
      close(level, at);
    } else if (ch === ",") {
      commasOf(level).push(at);
      active.role = "prefix";
      active.prevWord = "";
    } else if (isSpace(ch)) {
      // Whitespace preserves the syntactic role of the preceding token.
    } else if (isWordChar(ch)) {
      let wordEnd = at + 1;
      while (wordEnd < text.length && isWordChar(text[wordEnd])) wordEnd += 1;
      const len = wordEnd - at;
      const word =
        len >= 2 && len <= 7 ? text.slice(at, wordEnd).toLowerCase() : "";
      if (
        active.role === "value" &&
        ((word === "limit" && isLimitStart(text, wordEnd)) ||
          (word === "having" &&
            active.clause === "group by" &&
            isHavingStart(text, wordEnd)))
      ) {
        close(level, at);
      } else {
        if (active.role === "qual") {
          active.role = "value";
        } else if (word !== "" && OPERAND_PREFIX_WORDS.has(word)) {
          active.role =
            active.role === "prefix" &&
            word !== "not" &&
            active.prevWord !== "not"
              ? "value"
              : "prefix";
        } else {
          active.role = "value";
        }
        active.prevWord = word;
      }
      at = wordEnd - 1;
    } else if (ch === "." || ch === "#") {
      active.role = "qual";
      active.prevWord = "";
    } else if (ch === "'" || ch === '"' || ch === "]") {
      active.role = "value";
      active.prevWord = "";
    } else {
      active.role = "prefix";
      active.prevWord = "";
    }
  }
  for (const waiting of [...open.keys()]) close(waiting, text.length);
  return lists;
}

/**
 * The span of each of a list's items, in order: the first, then the one
 * after each of its commas.
 */
export function* itemSpans(
  list: KeyList,
): Generator<{ start: number; end: number }> {
  const { commas, first, last } = list;
  yield {
    start: list.from,
    end: first < last ? (commas[first] as number) : list.end,
  };
  for (let index = first; index < last; index += 1) {
    const comma = commas[index] as number;
    yield {
      start: comma + 1,
      end: index + 1 < last ? (commas[index + 1] as number) : list.end,
    };
  }
}
