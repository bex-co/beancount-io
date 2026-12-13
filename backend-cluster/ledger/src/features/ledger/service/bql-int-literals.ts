import { itemSpans, keyLists } from "@/foundation/rustledger/bql-key-lists";

/**
 * Routes integer literals around the engine's magnitude gaps (w23-routine/133).
 *
 * rustledger 0.24.0 mishandles numerals at three magnitudes: literals in
 * (2^53-1, i64::MAX] fail result serialization (`can't be represented as
 * a JavaScript number`) even though literals past i64::MAX string-render
 * fine through the decimal path; LIMIT at or past 2^32 silently keeps
 * only the low 32 bits; literals past Decimal::MAX misreport as syntax
 * errors (refused loudly by the integer-overflow guard instead). Two
 * rewrites, both magnitude-compared as digit strings (BQL integers are
 * plain `[0-9]+` — no underscores, no exponents):
 *
 * - A bare integer literal in the dead zone [2^53, i64::MAX] becomes
 *   `decimal('<digits>')`, joining the working decimal render path as a
 *   string. The sign stays in place (`5 - 9007…` keeps its binary
 *   minus), verified against the live engine for both signs. Smaller
 *   literals already render exactly and larger ones already stringify,
 *   so only this band moves. Quoted digits are strings, dotted digits
 *   are decimals, identifier-adjacent digits (`q1`, `1e5`) are names or
 *   exponents, and anything else is left for the engine.
 * - An `int()` call over a dead-zone argument — a digit string with an
 *   optional sign, or a bare numeral — becomes `decimal('<signed>')`,
 *   because `int()` parses i64 then fails the same render the literal
 *   rule rescues. A `+` sign is dropped (identity; the engine has no
 *   unary plus), a `-` rides inside the string, and a sign outside the
 *   call stays in place. Past-i64 `int()` arguments already fail loud
 *   at parse with an accurate message, so only this band moves.
 * - An unsigned `LIMIT <n>` with n >= 2^32 becomes `LIMIT 2147483647`
 *   (i32::MAX: lexable, untruncated, past any real row count), at any
 *   magnitude — stock answers all rows for every LIMIT, so capping
 *   restores parity where truncating or token-rejecting silently
 *   shortens the page. OFFSET does not exist in BQL, so there is no
 *   offset to preserve; signed and fractional LIMITs stay untouched
 *   for the engine to report.
 *
 * Bare ordinals inside GROUP BY / ORDER BY key lists are exempt — with or
 * without a direction (`ORDER BY 5 DESC` is still an ordinal sort key): a
 * huge ordinal is an out-of-range error on both sides today, and rewriting
 * it into a constant expression would turn that loud error into a silent
 * one-group answer. The ordinal-range guard downstream refuses the
 * magnitudes the engine reads unreliably, so every exempt shape stays loud.
 * Expression keys rewrite normally.
 *
 * Runs after the terminator (dead literals never hide behind a `;`) and
 * before the fold (whose generated queries carry no numerals). Like the
 * fold this one shifts offsets past the rewrite. String literals use
 * the family's no-escape rule; an unterminated literal returns the
 * query unchanged.
 */
const DEAD_ZONE_LO = "9007199254740992";
const DEAD_ZONE_HI = "9223372036854775807";
const U32 = "4294967296";
const LIMIT_CAP = "2147483647";

const LIMIT_WORD = /\blimit\b/iy;
const LIMIT_GAP = /\s*/y;
const DIGITS_AT = /\d+/y;
const INT_WORD = /\bint\b/iy;
const INT_GAP = /\s*/y;
const KEY_CLAUSE = /\b(?:group\s+by|order\s+by|pivot\s+by)\b/gi;
const KEY_LIST_END = /^(?:having|order\s+by|pivot\s+by|limit)\b/i;

export function routeIntegerLiterals(query: string): string {
  const blanked = blankStringsKeepOffsets(query);
  if (blanked === undefined) return query;
  let out = "";
  let quote: string | null = null;
  let i = 0;
  const exempt = exemptOrdinals(blanked);
  while (i < query.length) {
    const ch = query[i] as string;
    if (quote !== null) {
      if (ch === quote) quote = null;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    const limitDigits = matchLimitNumeral(query, i);
    if (limitDigits !== undefined) {
      out += query.slice(i, limitDigits.start);
      out += magnitudeAtLeast(limitDigits.digits, U32)
        ? LIMIT_CAP
        : limitDigits.digits;
      i = limitDigits.end;
      continue;
    }
    const intArg = matchIntCall(query, i);
    if (intArg !== undefined && inDeadZone(intArg.digits)) {
      out += `decimal('${intArg.sign}${intArg.digits}')`;
      i = intArg.end;
      continue;
    }
    const numeral = matchBareNumeral(query, i);
    if (
      numeral === undefined ||
      exempt?.[numeral.start] === 1 ||
      !inDeadZone(numeral.digits)
    ) {
      out += ch;
      i += 1;
      continue;
    }
    out += `decimal('${numeral.digits}')`;
    i = numeral.end;
  }
  return quote === null ? out : query;
}

/**
 * The start offsets of bare-ordinal keys inside GROUP/ORDER/PIVOT lists,
 * each marked 1, or `undefined` when the query has no key-list clauses.
 *
 * `blanked` has string-literal interiors replaced with spaces at matching
 * offsets, so quotes never confuse clause detection, paren nesting, or
 * top-level commas. `keyLists` scans the query once tracking parenthesis
 * depth, ending each list only at a clause keyword, `;`, or enclosing `)`
 * at that list's own depth and splitting items only on commas at that depth:
 * ordinals after function calls or parenthesized keys (`lower(account), 9…`)
 * stay exempt, while nested call arguments (`fn(account, 9…)`) do not.
 * Overlapping lists at one depth share every comma after the later start, so
 * stopping at a comma already read keeps the scan O(n) on 262 KB queries
 * (w31-routine/381, w31-routine/528).
 */
function exemptOrdinals(blanked: string): Uint8Array | undefined {
  const starts: number[] = [];
  for (const m of blanked.matchAll(KEY_CLAUSE)) {
    starts.push((m.index as number) + m[0].length);
  }
  if (starts.length === 0) return undefined;
  const exempt = new Uint8Array(blanked.length);
  const lists = keyLists(blanked, starts, KEY_LIST_END);
  const read = new Set<number>();
  for (const list of lists) {
    for (const { start, end, comma } of itemSpans(list)) {
      if (comma !== undefined) {
        if (read.has(comma)) break;
        read.add(comma);
      }
      const at = ordinalStart(blanked, start, end);
      if (at !== undefined) exempt[at] = 1;
    }
  }
  return exempt;
}

const isSpace = (ch: string | undefined): boolean =>
  ch !== undefined && /\s/.test(ch);
const isDigit = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= "0" && ch <= "9";

/**
 * The start offset of the item's numeral when `text.slice(start, end)` trims
 * to `/^\d+(?:\s+(?:asc|desc))?$/i`; else `undefined`. Reads no further than
 * the first character that rules an ordinal out, so a long expression or
 * nested list is rejected in O(1).
 */
function ordinalStart(
  text: string,
  start: number,
  end: number,
): number | undefined {
  let at = start;
  while (at < end && isSpace(text[at])) at += 1;
  const from = at;
  while (at < end && isDigit(text[at])) at += 1;
  if (at === from) return undefined;
  let rest = at;
  while (rest < end && isSpace(text[rest])) rest += 1;
  if (rest === end) return from;
  if (rest === at) return undefined;
  const order = /^(?:asc|desc)/i.exec(
    text.slice(rest, Math.min(end, rest + 4)),
  );
  if (order === null) return undefined;
  rest += order[0].length;
  while (rest < end && isSpace(text[rest])) rest += 1;
  return rest === end ? from : undefined;
}

/**
 * `query` with the interior of every single- or double-quoted string literal
 * replaced by spaces so offsets stay exact, using the no-escape rule.
 * Returns `undefined` when a literal is unterminated.
 */
function blankStringsKeepOffsets(query: string): string | undefined {
  let out = "";
  let copied = 0;
  for (let at = 0; at < query.length; at += 1) {
    const ch = query[at];
    if (ch !== "'" && ch !== '"') continue;
    const close = query.indexOf(ch, at + 1);
    if (close === -1) return undefined;
    out += query.slice(copied, at + 1);
    if (close > at + 1) out += " ".repeat(close - at - 1);
    copied = close;
    at = close;
  }
  return copied === 0 ? query : out + query.slice(copied);
}

/** If `LIMIT <digits>` starts at i, the digits span; else undefined. */
function matchLimitNumeral(
  query: string,
  i: number,
): { start: number; end: number; digits: string } | undefined {
  LIMIT_WORD.lastIndex = i;
  const word = LIMIT_WORD.exec(query);
  if (word === null) return undefined;
  LIMIT_GAP.lastIndex = i + word[0].length;
  const gap = LIMIT_GAP.exec(query) as RegExpExecArray;
  const digitsStart = i + word[0].length + gap[0].length;
  DIGITS_AT.lastIndex = digitsStart;
  const digits = DIGITS_AT.exec(query);
  if (digits === null) return undefined;
  const end = digitsStart + digits[0].length;
  const after = end < query.length ? (query[end] as string) : "";
  if (after !== "" && /[\w.]/.test(after)) return undefined;
  return { start: digitsStart, end, digits: digits[0] };
}

/**
 * If an `int()` call with a signed-or-bare digit argument starts at i,
 * its span plus the normalized sign (`-` or empty — `+` is identity);
 * else undefined. The argument must fill the call: anything past it
 * but `)` leaves the call for the engine.
 */
function matchIntCall(
  query: string,
  i: number,
): { end: number; digits: string; sign: string } | undefined {
  const prev = i > 0 ? (query[i - 1] as string) : "";
  if (prev !== "" && /[\w.$]/.test(prev)) return undefined;
  INT_WORD.lastIndex = i;
  const word = INT_WORD.exec(query);
  if (word === null) return undefined;
  let j = i + word[0].length;
  INT_GAP.lastIndex = j;
  j += (INT_GAP.exec(query) as RegExpExecArray)[0].length;
  if (query[j] !== "(") return undefined;
  j += 1;
  INT_GAP.lastIndex = j;
  j += (INT_GAP.exec(query) as RegExpExecArray)[0].length;
  const quote = query[j] === "'" || query[j] === '"' ? query[j] : "";
  if (quote !== "") j += 1;
  let sign = "";
  if (query[j] === "-" || query[j] === "+") {
    if (query[j] === "-") sign = "-";
    j += 1;
  }
  DIGITS_AT.lastIndex = j;
  const digits = DIGITS_AT.exec(query);
  if (digits === null) return undefined;
  j += digits[0].length;
  if (quote !== "") {
    if (query[j] !== quote) return undefined;
    j += 1;
  } else if (j < query.length && /[\w.$]/.test(query[j] as string)) {
    return undefined;
  }
  INT_GAP.lastIndex = j;
  j += (INT_GAP.exec(query) as RegExpExecArray)[0].length;
  if (query[j] !== ")") return undefined;
  return { end: j + 1, digits: digits[0], sign };
}

/** If a bare integer literal starts at i, its span; else undefined. */
function matchBareNumeral(
  query: string,
  i: number,
): { start: number; end: number; digits: string } | undefined {
  if (!/[0-9]/.test(query[i] as string)) return undefined;
  const prev = i > 0 ? (query[i - 1] as string) : "";
  if (prev !== "" && /[\w.$]/.test(prev)) return undefined;
  DIGITS_AT.lastIndex = i;
  const digits = (DIGITS_AT.exec(query) as RegExpExecArray)[0];
  const end = i + digits.length;
  const after = end < query.length ? (query[end] as string) : "";
  if (after !== "" && /[\w.$]/.test(after)) return undefined;
  return { start: i, end, digits };
}

/** Whether a digit string's magnitude is at least the bound's. */
function magnitudeAtLeast(digits: string, bound: string): boolean {
  const norm = digits.replace(/^0+(?=\d)/, "");
  if (norm.length !== bound.length) return norm.length > bound.length;
  return norm >= bound;
}

/** Whether a digit string's magnitude is inside the dead zone. */
function inDeadZone(digits: string): boolean {
  const norm = digits.replace(/^0+(?=\d)/, "");
  if (norm.length < DEAD_ZONE_LO.length || norm.length > DEAD_ZONE_HI.length) {
    return false;
  }
  if (norm.length === DEAD_ZONE_LO.length && norm < DEAD_ZONE_LO) return false;
  if (norm.length === DEAD_ZONE_HI.length && norm > DEAD_ZONE_HI) return false;
  return true;
}
