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
const GROUP_BY = /\bgroup\s+by\b/gi;
const ORDER_BY = /\border\s+by\b/gi;
const PIVOT_BY = /\bpivot\s+by\b/gi;
const GROUP_END = /\b(?:having|order\s+by|pivot\s+by|limit)\b|\)|;/gi;
const ORDER_END = /\b(?:pivot\s+by|limit)\b|\)|;/gi;
const PIVOT_END = /\b(?:order\s+by|limit)\b|\)|;/gi;
const ORDINAL_KEY = /^\d+(?:\s+(?:asc|desc))?$/i;
/** A key's leading space, then an ordinal key, then its trailing space. */
const ORDINAL_KEY_AT = /(\s*)(\d+(?:\s+(?:asc|desc))?)\s*/iy;

export function routeIntegerLiterals(query: string): string {
  let out = "";
  let quote: string | null = null;
  let i = 0;
  const exempt = exemptOrdinals(query);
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
      exempt[numeral.start] === 1 ||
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
 * The offsets of the bare-ordinal keys inside GROUP/ORDER/PIVOT lists, which
 * are exempt, each marked 1.
 *
 * A list runs from its `BY` to the first end after it, so lists of one kind
 * that overlap (`GROUP BY 1, GROUP BY 2`) share their end, and every key of a
 * later one but its first is a key of the first one. Each is read once: the
 * first list of a run whole, each later one only for its first key, and the
 * end and whether a `BY` sits in a literal carried forward from the last.
 * Reading each list and the text before each `BY` again cost time that grew
 * with the square of the query's length on the request thread (w31-routine/381).
 */
function exemptOrdinals(query: string): Uint8Array {
  const exempt = new Uint8Array(query.length);
  const mark = (start: number, end: number) => exempt.fill(1, start, end);
  for (const [pattern, end] of [
    [GROUP_BY, GROUP_END],
    [ORDER_BY, ORDER_END],
    [PIVOT_BY, PIVOT_END],
  ] as const) {
    const literal = literalTracker(query);
    // Where the first end at or after the last list's start begins, or the
    // query's length when none does; and the end of the last list read.
    let endAt = -1;
    let listEnd = -1;
    for (const m of query.matchAll(pattern)) {
      if (literal(m.index as number)) continue;
      const base = (m.index as number) + m[0].length;
      if (base > endAt) {
        end.lastIndex = base;
        endAt = end.exec(query)?.index ?? query.length;
      }
      if (base < listEnd) {
        const key = firstOrdinalKey(query, base, endAt);
        if (key !== undefined) mark(key[0], key[1]);
        continue;
      }
      listEnd = endAt;
      let offset = base;
      for (const key of query.slice(base, endAt).split(",")) {
        const trimmed = key.trim();
        // A direction does not make an ordinal an expression: `ORDER BY 5
        // DESC` sorts by the fifth column, descending. The ordinal-range
        // guard judges these; rewriting one would hide it as a constant.
        if (ORDINAL_KEY.test(trimmed)) {
          const start = offset + key.indexOf(trimmed);
          mark(start, start + trimmed.length);
        }
        offset += key.length + 1;
      }
    }
  }
  return exempt;
}

/**
 * The span of the list's first key, from `base` to its first comma or to
 * `end`, when that key trims to an ordinal. Read only as far as an ordinal
 * key may reach, so a long key that is not one costs no more than its start.
 */
function firstOrdinalKey(
  query: string,
  base: number,
  end: number,
): [number, number] | undefined {
  ORDINAL_KEY_AT.lastIndex = base;
  const key = ORDINAL_KEY_AT.exec(query);
  if (key === null) return undefined;
  // A comma, the end, or nothing can follow; an end never starts with a
  // space, a digit or a direction's letter, so the key never runs past it.
  const after = base + key[0].length;
  if (after !== end && query[after] !== ",") return undefined;
  const start = base + (key[1] as string).length;
  return [start, start + (key[2] as string).length];
}

/**
 * Whether each offset, asked in increasing order, sits inside a string
 * literal. Quotes do not escape; the text is read once in all.
 */
function literalTracker(query: string): (at: number) => boolean {
  let read = 0;
  let quote: string | null = null;
  return (at) => {
    for (; read < at; read += 1) {
      const ch = query[read] as string;
      if (quote !== null) {
        if (ch === quote) quote = null;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
      }
    }
    return quote !== null;
  };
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
