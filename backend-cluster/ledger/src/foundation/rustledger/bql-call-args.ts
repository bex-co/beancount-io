/**
 * Argument spans of every call to one BQL function, for the guards that judge
 * a function's arity or literal arguments (w23-routine/184, w23-routine/186).
 *
 * The scan blanks string-literal contents first (offsets kept), so a function
 * name or comma inside a literal never parses, and refuses a name preceded by
 * a word character or `.` (`revalue(`, `t.value(`). Spans index the original
 * query text; a call with an unclosed paren is skipped.
 */
export type ArgSpan = { start: number; end: number };

/** One call: where its name starts, and its argument spans. */
export type CallSpan = { start: number; args: ArgSpan[] };

export function callArgSpans(query: string, name: string): ArgSpan[][] {
  return callSpans(query, name).map((call) => call.args);
}

const SPACE = /\s/;

/**
 * `span` trimmed of surrounding whitespace and any outer pairs of `(` … `)`
 * peeled in lockstep from both ends (w31-routine/543).
 *
 * Callers must validate that the returned inner span is a single balanced
 * atomic form (such as one string literal or one balanced call span from
 * `callSpans`), which proves the peeled outer parentheses wrapped it as a
 * whole rather than belonging to separate subexpressions like `(a) + (b)`.
 */
export function unwrappedSpan(query: string, { start, end }: ArgSpan): ArgSpan {
  let lo = start;
  let hi = end;
  for (;;) {
    while (lo < hi && SPACE.test(query[lo] as string)) lo += 1;
    while (hi > lo && SPACE.test(query[hi - 1] as string)) hi -= 1;
    if (lo + 1 < hi && query[lo] === "(" && query[hi - 1] === ")") {
      lo += 1;
      hi -= 1;
      continue;
    }
    return { start: lo, end: hi };
  }
}

/**
 * The span of the single string literal inside `span` (quotes included) after
 * stripping surrounding whitespace and any balanced outer grouping parentheses,
 * or `undefined` when `span` is not one string literal (w31-routine/531,
 * w31-routine/543).
 *
 * Peeling matching `(` and `)` from both ends in lockstep is equivalent to
 * quote-aware balanced outer paren unwrapping because the remainder is
 * verified to be one single- or double-quoted literal with no earlier matching
 * closing quote: compound expressions such as `('A') + ('B')` leave
 * `'A') + ('B'` and are rejected, while literals containing parentheses such
 * as `('(')` leave `'('`, a single literal whose inner character is quoted.
 */
export function unwrappedStringLiteral(
  query: string,
  span: ArgSpan,
): ArgSpan | undefined {
  const { start, end } = unwrappedSpan(query, span);
  if (end - start < 2) return undefined;
  const quote = query[start];
  if ((quote !== "'" && quote !== '"') || query[end - 1] !== quote) {
    return undefined;
  }
  if (query.indexOf(quote, start + 1) !== end - 1) return undefined;
  return { start, end };
}

/** Every call to `name`, with the offset of its name (w31-routine/210's rewrite). */
export function callSpans(query: string, name: string): CallSpan[] {
  const blanked = query.replace(
    /'[^']*'|"[^"]*"/g,
    (m) => m[0] + " ".repeat(m.length - 2) + m[0],
  );
  const call = new RegExp(`(?<![\\w.$])${name}\\s*\\(`, "gi");
  const calls: CallSpan[] = [];
  let groups: Map<number, ArgSpan[]> | undefined;
  for (const match of blanked.matchAll(call)) {
    const start = match.index as number;
    groups ??= parenGroups(blanked);
    const args = groups.get(start + match[0].length - 1);
    if (args !== undefined) calls.push({ start, args: [...args] });
  }
  return calls;
}

/**
 * The top-level argument spans inside each `(` that closes, keyed by the
 * offset of the `(`, read in one pass: reading each call's parentheses from
 * its own `(` reads a nest once for each call in it (w31-routine/379). A `)` with no
 * open `(` before it is skipped, as a call's own scan never reaches it.
 */
function parenGroups(text: string): Map<number, ArgSpan[]> {
  const groups = new Map<number, ArgSpan[]>();
  const open: { at: number; start: number; spans: ArgSpan[] }[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") {
      open.push({ at: i, start: i + 1, spans: [] });
    } else if (ch === ")") {
      const group = open.pop();
      if (group === undefined) continue;
      group.spans.push({ start: group.start, end: i });
      groups.set(group.at, group.spans);
    } else if (ch === ",") {
      const group = open[open.length - 1];
      if (group === undefined) continue;
      group.spans.push({ start: group.start, end: i });
      group.start = i + 1;
    }
  }
  return groups;
}
